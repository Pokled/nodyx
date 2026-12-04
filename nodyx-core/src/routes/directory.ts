import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { randomBytes } from 'crypto';
import { db, redis } from '../config/database';
import { getClientIp, estPubliquementRoutable } from '../utils/clientIp'
import { isReservedSlug } from '../utils/reservedSlugs'
import { estTrompeur } from '../utils/nomsTrompeurs'
import { resolveSsrfSafe } from '../utils/ssrfGuard'
import { htmlVersTexte } from '../utils/texteBrut'

// Strict rate-limit for public search endpoint (30 req/min per IP)
async function searchRateLimit(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const key = `rate:search:${getClientIp(request)}`;
  const count = await redis.incr(key);
  if (count === 1) await redis.expire(key, 60);
  if (count > 30) {
    const ttl = await redis.ttl(key);
    reply.header('Retry-After', String(ttl));
    return reply.code(429).send({ error: 'Too many requests', code: 'RATE_LIMITED' });
  }
}

// Nouvelles inscriptions à l'annuaire par adresse et par jour. Une vraie
// installation en fait une ; 3 laissent de la marge pour les essais.
const REGISTER_PER_DAY = 3;

// Taille maximale de chaque liste de /search/inventory (sujets, événements).
const INVENTORY_MAX = 10_000;

const CF_BASE = 'https://api.cloudflare.com/client/v4';

async function cfRequest(method: string, path: string, body?: object) {
  const token = process.env.CF_TOKEN;
  const zoneId = process.env.CF_ZONE_ID;
  if (!token || !zoneId) throw new Error('Cloudflare credentials missing');

  const url = `${CF_BASE}/zones/${zoneId}${path}`;
  const res = await fetch(url, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json() as Promise<any>;
}

// isPrivateHostname/checkUrl (validation littérale du hostname, sans résolution
// DNS) ont été retirés le 12/09/2026 (F-055, audit de stabilité) : checkUrl
// n'avait AUCUN appelant depuis sa création (2026-03-17, vérifié par grep sur
// tout le dépôt), et isPrivateHostname jugeait la CHAÎNE du hostname, jamais
// l'adresse réellement résolue — un domaine qui pointe vers une IP privée au
// moment de la connexion (DNS rebinding) passait la validation. Remplacé par
// `resolveSsrfSafe` (utils/ssrfGuard.ts, partagé avec chat.ts), qui résout le
// DNS et rejette si l'adresse OBTENUE est privée.

async function createCloudflareSubdomain(slug: string, ip: string): Promise<string | null> {
  try {
    const data = await cfRequest('POST', '/dns_records', {
      type: 'A',
      name: `${slug}.nodyx.org`,
      content: ip,
      ttl: 1,
      proxied: true,
    });
    if (data.success) return data.result?.id ?? null;
    console.error('[Directory] CF error:', JSON.stringify(data.errors));
    return null;
  } catch (err) {
    console.error('[Directory] CF exception:', err);
    return null;
  }
}

async function deleteCloudflareRecord(recordId: string): Promise<void> {
  try {
    await cfRequest('DELETE', `/dns_records/${recordId}`);
  } catch (err) {
    console.error('[Directory] CF delete error:', err);
  }
}

export default async function directoryRoutes(app: FastifyInstance) {

  // ── Subdomain redirect ────────────────────────────────────────────────────
  // When a browser hits {slug}.nodyx.org, Caddy proxies the request here.
  // We look up the slug in directory_instances and redirect to the real URL.
  // This makes {slug}.nodyx.org a free vanity alias for any registered node.
  app.addHook('onRequest', async (req, reply) => {
    const host = req.headers.host ?? ''
    // Match any subdomain of nodyx.org that isn't the root instance
    const match = host.match(/^([a-z0-9][a-z0-9-]{1,61}[a-z0-9])\.nodyx\.org(:\d+)?$/i)
    if (!match) return  // not a subdomain — let the route handle it normally

    const slug = match[1].toLowerCase()
    // Ignore the main community slug — it serves this instance normally
    const mainSlug = process.env.NODYX_COMMUNITY_SLUG ?? 'nodyxnode'
    if (slug === mainSlug) return

    try {
      const { rows } = await db.query(
        `SELECT url FROM directory_instances WHERE slug = $1 AND status = 'active' LIMIT 1`,
        [slug]
      )
      if (rows[0]?.url) {
        // Valider l'URL : schéma HTTPS + hostname non-privé (prévention open redirect)
        let parsed: URL
        try { parsed = new URL(rows[0].url) } catch { return }
        if (parsed.protocol !== 'https:') return
        const hn = parsed.hostname
        // Rejeter IPs privées, localhost, et loopback (SSRF + phishing mitigation)
        if (
          hn === 'localhost' ||
          /^127\./.test(hn) ||
          /^10\./.test(hn) ||
          /^172\.(1[6-9]|2\d|3[01])\./.test(hn) ||
          /^192\.168\./.test(hn) ||
          /^::1$/.test(hn) ||
          /^0\.0\.0\.0/.test(hn)
        ) return
        // Preserve path + query so deep links work (e.g. community.nodyx.org/forum/thread/42)
        const target = rows[0].url.replace(/\/$/, '') + (req.url === '/' ? '' : req.url)
        return reply.redirect(target, 302)
      }
    } catch {
      // DB error — fall through to normal route handling
    }
  })

  // GET /api/directory — list active instances
  app.get('/directory', async (_req, reply) => {
    const result = await db.query(`
      SELECT id, slug, name, description, url, language, country, theme,
             members, online, version, status, last_seen, registered_at,
             logo_url, banner_url
      FROM directory_instances
      WHERE status = 'active'
        -- Archivage (migration 083) : la colonne et ses index existaient, mais
        -- la requete ne les lisait pas. Une instance archivee restait donc
        -- affichee, l'archivage n'avait aucun effet visible.
        AND archived_at IS NULL
        AND (
          last_seen > NOW() - INTERVAL '15 minutes'
          -- Une instance fraichement enregistree n'a pas encore pingue : on lui
          -- laisse le temps de demarrer, mais BORNE dans le temps. Avant, un
          -- simple "last_seen IS NULL" la rendait visible A VIE, meme si elle
          -- n'avait jamais ete allumee une seule seconde.
          OR (last_seen IS NULL AND registered_at > NOW() - INTERVAL '15 minutes')
        )
      ORDER BY members DESC, registered_at ASC
    `);
    return reply.send({ instances: result.rows });
  });

  // GET /api/directory/check/:slug
  // Le slug est-il libre ? L'installeur le demande AVANT de compiler l'instance
  // (04/10/2026). Avant, il ne le découvrait qu'en s'inscrivant, le frontend
  // déjà compilé pour `<slug>.nodyx.org` : en cas de conflit il changeait de
  // slug sans recompiler, et le frontend appelait le domaine d'une AUTRE
  // communauté. Ne révèle rien de plus que POST /register (409) : ni statut,
  // ni url, ni nom. Mêmes règles de format et de réservation que /register.
  app.get<{ Params: { slug: string }; Querystring: { name?: string } }>('/directory/check/:slug', { preHandler: [searchRateLimit] }, async (req, reply) => {
    const slug = String(req.params.slug ?? '');
    // Le nom aussi (facultatif) : l'installeur l'apprend ici, avant de compiler,
    // plutôt qu'au refus de l'inscription finale.
    if (estTrompeur(typeof req.query.name === 'string' ? req.query.name : '')) {
      return reply.send({ slug, available: false, reason: 'misleading_name' });
    }
    if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(slug)) {
      return reply.send({ slug, available: false, reason: 'invalid' });
    }
    // Un slug trompeur (nodyx-support…) répond « reserved » : l'installeur
    // connaît déjà cette raison et demande un autre nom.
    if (isReservedSlug(slug) || estTrompeur(slug)) {
      return reply.send({ slug, available: false, reason: 'reserved' });
    }
    const existing = await db.query('SELECT id FROM directory_instances WHERE slug = $1', [slug]);
    if (existing.rows.length > 0) {
      return reply.send({ slug, available: false, reason: 'taken' });
    }
    return reply.send({ slug, available: true });
  });

  // POST /api/directory/register
  app.post<{
    Body: {
      name: string; slug: string; url: string;
      description?: string; language?: string;
      country?: string; theme?: string; version?: string;
    }
  }>('/directory/register', async (req, reply) => {
    const { name, slug, url, description, language = 'fr', country, theme, version } = req.body;

    if (!name || !slug || !url) {
      return reply.status(400).send({ error: 'name, slug and url are required' });
    }

    if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(slug)) {
      return reply.status(400).send({ error: 'Invalid slug format (lowercase alphanumeric and hyphens, 3-63 chars)' });
    }

    // Un slug revendique `<slug>.nodyx.org`. Plusieurs sous-domaines portent
    // deja de l'infrastructure, et la validation ci-dessus est purement
    // formelle : sans ce controle, `olympus`, `relay` ou `tunnel` etaient
    // inscriptibles. Voir utils/reservedSlugs.ts pour ce que ca permettait.
    if (isReservedSlug(slug)) {
      return reply.status(400).send({
        error: 'This slug is reserved for Nodyx infrastructure',
        code: 'SLUG_RESERVED',
        hint: 'Choisis un autre nom : celui-ci désigne un service de la plateforme.',
      });
    }

    // Un nom qui se fait passer pour Nodyx ou son équipe (« Nodyx Support »,
    // nodyx-login…) tromperait les visiteurs de l'annuaire public.
    if (estTrompeur(slug) || estTrompeur(name)) {
      return reply.status(400).send({
        error: 'This name looks like an official Nodyx service',
        code: 'NAME_MISLEADING',
        hint: 'Choisis un autre nom : il ne doit contenir ni « nodyx » ni un mot comme admin, support ou login.',
      });
    }

    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:') {
        return reply.status(400).send({ error: 'URL must use HTTPS' });
      }
      // Résout le DNS avant de juger (anti rebinding, F-055) : un hostname
      // dont le nom semble innocent peut pointer vers une IP privée.
      if ((await resolveSsrfSafe(parsed.hostname)) === null) {
        return reply.status(400).send({ error: 'Private or reserved IP addresses are not allowed' });
      }
    } catch {
      return reply.status(400).send({ error: 'Invalid URL' });
    }

    const existing = await db.query(
      'SELECT id FROM directory_instances WHERE slug = $1', [slug]
    );
    if (existing.rows.length > 0) {
      return reply.status(409).send({ error: 'Slug already taken' });
    }

    // Au plus REGISTER_PER_DAY nouvelles communautés par adresse et par jour.
    // Compté juste avant l'écriture : une réinstallation (409) ou une erreur
    // de saisie ne consomme rien.
    const cleLimite = `rate:dir-register:${getClientIp(req)}`;
    const inscrites = await redis.incr(cleLimite);
    if (inscrites === 1) await redis.expire(cleLimite, 24 * 3600);
    if (inscrites > REGISTER_PER_DAY) {
      const ttl = await redis.ttl(cleLimite);
      reply.header('Retry-After', String(ttl > 0 ? ttl : 24 * 3600));
      return reply.status(429).send({
        error: 'Too many registrations from this address today',
        code: 'REGISTER_LIMIT',
        hint: 'Trop d\'inscriptions depuis cette adresse aujourd\'hui : réessaie demain.',
      });
    }

    const token = randomBytes(32).toString('hex');
    const subdomain = `${slug}.nodyx.org`;

    let result;
    try {
      result = await db.query(
        `INSERT INTO directory_instances
           (slug, name, description, url, language, country, theme, version, token, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending')
         RETURNING id, slug, name, url, status, registered_at`,
        [slug, name, description ?? '', url, language, country ?? '', theme ?? '', version ?? '', token]
      );
    } catch (err) {
      await redis.decr(cleLimite).catch(() => {}); // rien n'a été inscrit
      throw err;
    }

    const instance = result.rows[0];

    // Async: create DNS record + activate immediately
    // URL reachability is NOT checked at registration time — the instance may be
    // mid-install (cert still being issued, Caddy warming up). Activation is instant;
    // the ping heartbeat keeps the directory up to date once the node is live.
    setImmediate(async () => {
      const vpsIp = process.env.VPS_IP;
      const hasCf  = !!(process.env.CF_TOKEN && process.env.CF_ZONE_ID);

      // Activate without DNS record if CF credentials or VPS_IP are missing
      if (!vpsIp || !hasCf) {
        const reason = !vpsIp ? 'VPS_IP not set' : 'CF credentials missing';
        console.warn(`[Directory] ${slug} — skipping DNS creation (${reason}), activating directly.`);
        await db.query(
          `UPDATE directory_instances SET status='active' WHERE id=$1`,
          [instance.id]
        ).catch(() => {});
        return;
      }

      try {
        const recordId = await createCloudflareSubdomain(slug, vpsIp);

        await db.query(
          `UPDATE directory_instances
           SET status='active', ip=$1, cloudflare_record_id=$2
           WHERE id=$3`,
          [vpsIp, recordId, instance.id]
        );

        console.log(`[Directory] ${slug} activated. CF record: ${recordId}`);
      } catch (err) {
        console.error(`[Directory] Activation error for ${slug}:`, err);
      }
    });

    return reply.status(201).send({
      message: 'Instance registered. DNS subdomain will be created within 30 seconds.',
      token,
      subdomain,
      instance,
    });
  });

  // POST /api/directory/ping — heartbeat
  app.post<{ Body: { token: string; members?: number; online?: number; logo_url?: string | null; banner_url?: string | null; version?: string | null } }>(
    '/directory/ping',
    async (req, reply) => {
      const { token, members, online, logo_url, banner_url, version } = req.body;
      if (!token) return reply.status(400).send({ error: 'token required' });

      // Capture real IP — req.ip est fiable via la liste de proxys de confiance
      // (loopback + privé + Cloudflare, cf config/trustedProxies.ts) : un
      // X-Forwarded-For usurpé ne peut plus le détourner.
      const rawIp = getClientIp(req);
      const isPrivate = !rawIp || rawIp === '127.0.0.1' || rawIp === '::1'
        || rawIp.startsWith('192.168.') || rawIp.startsWith('10.')
        || rawIp.startsWith('172.16.') || rawIp.startsWith('::ffff:127.');
      const pingIp = isPrivate ? null : rawIp;

      const result = await db.query(
        `UPDATE directory_instances
         SET last_seen  = NOW(),
             members    = COALESCE($2, members),
             online     = COALESCE($3, online),
             logo_url   = COALESCE($4, logo_url),
             banner_url = COALESCE($5, banner_url),
             ip         = COALESCE($6, ip),
             -- La version n'était écrite qu'à l'enregistrement : une instance
             -- gardait à vie celle qu'elle avait le jour de son inscription.
             -- NULLIF pour qu'un ping sans version (ancienne instance) ou avec
             -- une chaîne vide n'efface jamais celle déjà connue.
             version    = COALESCE(NULLIF($7, ''), version)
         WHERE token = $1
         RETURNING slug, status`,
        [token, members ?? null, online ?? null, logo_url ?? null, banner_url ?? null, pingIp, version ?? null]
      );

      if (result.rows.length === 0) {
        return reply.status(404).send({ error: 'Unknown token' });
      }

      return reply.send({ ok: true, slug: result.rows[0].slug, status: result.rows[0].status });
    }
  );

  // DELETE /api/directory/:slug — unregister
  app.delete<{ Params: { slug: string }; Body: { token: string } }>(
    '/directory/:slug',
    async (req, reply) => {
      const { slug } = req.params;
      const { token } = req.body ?? {};
      if (!token) return reply.status(400).send({ error: 'token required' });

      const result = await db.query(
        'SELECT id, cloudflare_record_id FROM directory_instances WHERE slug=$1 AND token=$2',
        [slug, token]
      );

      if (result.rows.length === 0) {
        return reply.status(403).send({ error: 'Invalid slug or token' });
      }

      const { id, cloudflare_record_id } = result.rows[0];
      if (cloudflare_record_id) await deleteCloudflareRecord(cloudflare_record_id);
      await db.query('DELETE FROM directory_instances WHERE id=$1', [id]);

      return reply.send({ ok: true });
    }
  );

  // ── v0.7 Federation — Asset federation ───────────────────────────────────

  // POST /api/directory/assets
  // Called by remote instances to announce (or refresh) their public asset catalogue.
  // Auth: instance registration token in Authorization header.
  // Body: { assets: AssetAnnouncement[] }
  app.post<{
    Body: {
      assets: Array<{
        id: string          // remote UUID
        asset_type: string
        name: string
        description?: string
        tags?: string[]
        file_hash: string
        file_url: string
        thumbnail_url?: string
        file_size?: number
        mime_type?: string
        downloads?: number
      }>
    }
  }>('/directory/assets', async (req, reply) => {
    const authHeader = req.headers.authorization ?? '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : authHeader;
    if (!token) return reply.status(401).send({ error: 'Authorization token required' });

    // Validate token → fetch instance
    const { rows: instanceRows } = await db.query(
      `SELECT id, slug FROM directory_instances WHERE token = $1 AND status = 'active'`,
      [token]
    );
    if (instanceRows.length === 0) {
      return reply.status(403).send({ error: 'Invalid or inactive instance token' });
    }
    const { id: instanceId, slug: instanceSlug } = instanceRows[0];

    const assets = req.body?.assets;
    if (!Array.isArray(assets) || assets.length === 0) {
      return reply.status(400).send({ error: 'assets array required' });
    }

    let upserted = 0;
    let skipped  = 0;

    for (const a of assets.slice(0, 500)) { // cap at 500 per push
      if (!a.id || !a.asset_type || !a.name || !a.file_hash || !a.file_url) {
        skipped++;
        continue;
      }

      // Determine canonical instance (first to announce this hash globally)
      const { rows: canonRows } = await db.query(
        `SELECT canonical_instance_id FROM directory_assets WHERE file_hash = $1 LIMIT 1`,
        [a.file_hash]
      );
      const canonicalId = canonRows[0]?.canonical_instance_id ?? instanceId;

      await db.query(
        `INSERT INTO directory_assets
           (instance_id, instance_slug, remote_asset_id, asset_type, name, description,
            tags, file_hash, file_url, thumbnail_url, file_size, mime_type,
            downloads, canonical_instance_id, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,NOW())
         ON CONFLICT (instance_id, remote_asset_id) DO UPDATE SET
           name             = EXCLUDED.name,
           description      = EXCLUDED.description,
           tags             = EXCLUDED.tags,
           file_url         = EXCLUDED.file_url,
           thumbnail_url    = EXCLUDED.thumbnail_url,
           file_size        = EXCLUDED.file_size,
           mime_type        = EXCLUDED.mime_type,
           downloads        = EXCLUDED.downloads,
           updated_at       = NOW()`,
        [
          instanceId, instanceSlug, a.id, a.asset_type, a.name,
          a.description ?? null, a.tags ?? [], a.file_hash,
          a.file_url, a.thumbnail_url ?? null, a.file_size ?? null,
          a.mime_type ?? null, a.downloads ?? 0, canonicalId,
        ]
      );
      upserted++;
    }

    return reply.send({ ok: true, upserted, skipped });
  });

  // GET /api/directory/assets/search
  // Public endpoint — search federated assets across all instances.
  // Query params: q, type, instance_slug, limit (max 50), offset
  app.get<{
    Querystring: { q?: string; type?: string; instance_slug?: string; limit?: string; offset?: string }
  }>('/directory/assets/search', async (req, reply) => {
    const { q, type, instance_slug, limit: lStr, offset: oStr } = req.query;
    const limit  = Math.min(parseInt(lStr  ?? '24', 10), 50);
    const offset = Math.min(Math.max(parseInt(oStr  ?? '0',  10), 0), 10_000);

    const conditions: string[] = [];
    const params: unknown[]    = [];

    if (type) {
      params.push(type);
      conditions.push(`da.asset_type = $${params.length}`);
    }
    if (instance_slug) {
      params.push(instance_slug);
      conditions.push(`da.instance_slug = $${params.length}`);
    }
    if (q) {
      params.push(q);
      conditions.push(`da.search_vector @@ plainto_tsquery('french', $${params.length})`);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    // Whitelist ORDER BY — aucun fragment dynamique dans le SQL
    const qParamIdx = q ? params.indexOf(q) + 1 : null
    params.push(limit, offset);
    const limitClause = `LIMIT $${params.length - 1} OFFSET $${params.length}`;

    const { rows: assets } = qParamIdx !== null
      ? await db.query(
          `SELECT da.id, da.instance_id, da.instance_slug,
                  da.remote_asset_id, da.asset_type, da.name, da.description,
                  da.tags, da.file_hash, da.file_url, da.thumbnail_url,
                  da.file_size, da.mime_type, da.downloads,
                  da.canonical_instance_id, da.announced_at,
                  di.name AS instance_name, di.url AS instance_url
           FROM directory_assets da
           JOIN directory_instances di ON di.id = da.instance_id AND di.status = 'active'
           ${where}
           ORDER BY ts_rank(da.search_vector, plainto_tsquery('french', $${qParamIdx})) DESC, da.announced_at DESC
           ${limitClause}`,
          params
        )
      : await db.query(
          `SELECT da.id, da.instance_id, da.instance_slug,
                  da.remote_asset_id, da.asset_type, da.name, da.description,
                  da.tags, da.file_hash, da.file_url, da.thumbnail_url,
                  da.file_size, da.mime_type, da.downloads,
                  da.canonical_instance_id, da.announced_at,
                  di.name AS instance_name, di.url AS instance_url
           FROM directory_assets da
           JOIN directory_instances di ON di.id = da.instance_id AND di.status = 'active'
           ${where}
           ORDER BY da.announced_at DESC
           ${limitClause}`,
          params
        );

    // Total count (without limit)
    const countParams = params.slice(0, params.length - 2);
    const { rows: countRows } = await db.query(
      `SELECT COUNT(*) AS total
       FROM directory_assets da
       JOIN directory_instances di ON di.id = da.instance_id AND di.status = 'active'
       ${where}`,
      countParams
    );

    return reply.send({
      assets,
      total: parseInt(countRows[0]?.total ?? '0', 10),
      limit,
      offset,
    });
  });

  // ── Global Search (SPEC 010) ──────────────────────────────────────────────

  // POST /api/directory/search/inventory — ce qu'une instance partage ENCORE
  //
  // Avant le 04/12/2026, rien ne retirait un contenu du réseau : un sujet ou
  // un événement supprimé (ou retiré de la mise en avant) restait affiché dans
  // Découvrir pour toujours (spam déjà supprimé chez lui, sujets de test).
  // L'instance envoie la liste complète de ce qu'elle partage ; l'annuaire
  // retire de CETTE instance (jeton) tout ce qui n'y est plus. Ainsi la façon
  // dont le contenu a disparu (suppression, catégorie, compte fermé…) ne
  // compte pas.
  app.post<{ Body: { token?: string; threads?: unknown; events?: unknown } }>(
    '/directory/search/inventory',
    async (req, reply) => {
      const { token, threads, events } = req.body ?? {};
      if (!token) return reply.status(400).send({ error: 'token required', code: 'TOKEN_REQUIRED' });

      // Les deux listes sont obligatoires : une liste absente ne doit JAMAIS
      // être lue comme « plus rien », ce qui viderait l'instance du réseau.
      const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const valide = (l: unknown): l is string[] =>
        Array.isArray(l) && l.length <= INVENTORY_MAX && l.every((id) => typeof id === 'string' && UUID_RE.test(id));
      if (!valide(threads) || !valide(events)) {
        return reply.status(400).send({ error: 'threads and events must be lists of ids', code: 'INVENTORY_INVALID' });
      }

      const instance = await db.query(
        `SELECT slug FROM directory_instances WHERE token = $1 AND status = 'active' LIMIT 1`,
        [token]
      );
      if (!instance.rows[0]) return reply.status(403).send({ error: 'invalid token', code: 'TOKEN_INVALID' });
      const slug = instance.rows[0].slug;

      let retires = 0;
      for (const [type, ids] of [['thread', threads], ['event', events]] as const) {
        const { rowCount } = await db.query(
          `DELETE FROM network_index
            WHERE instance_slug = $1 AND content_type = $2
              AND NOT (content_id = ANY($3::uuid[]))`,
          [slug, type, ids]
        );
        retires += rowCount ?? 0;
      }
      return reply.send({ ok: true, removed: retires });
    }
  );

  // POST /api/directory/search/announce — instances push their public threads
  app.post<{ Body: { token: string; threads: any[] } }>(
    '/directory/search/announce',
    async (req, reply) => {
      const { token, threads } = req.body;
      if (!token) return reply.status(400).send({ error: 'token required' });

      const instance = await db.query(
        `SELECT slug, url FROM directory_instances WHERE token = $1 AND status = 'active' LIMIT 1`,
        [token]
      );
      if (!instance.rows[0]) return reply.status(403).send({ error: 'invalid token' });

      const { slug: instanceSlug, url: instanceUrl } = instance.rows[0];

      if (!Array.isArray(threads) || threads.length === 0) {
        return reply.send({ ok: true, indexed: 0 });
      }

      let indexed = 0;
      for (const t of threads) {
        if (!t.thread_id || !t.title) continue;
        // Du TEXTE (htmlVersTexte), comme /gossip/receive : avant, le titre et
        // l'extrait étaient rangés tels quels, HTML compris.
        const title    = htmlVersTexte(t.title, 200);
        if (!title) continue; // un titre fait uniquement de HTML
        const excerpt  = htmlVersTexte(t.excerpt, 300);
        const tags     = Array.isArray(t.tags) ? t.tags.slice(0, 20).map((tag: unknown) => htmlVersTexte(String(tag), 50)) : [];
        const replies  = parseInt(t.reply_count ?? '0', 10) || 0;

        await db.query(
          `INSERT INTO network_index
             (instance_slug, instance_url, content_type, content_id,
              thread_id, thread_slug, category_id, category_slug,
              title, excerpt, tags, reply_count, search_vector)
           VALUES ($1, $2, 'thread', $3::uuid,
                   $3::uuid, $4, $5::uuid, $6,
                   $7, $8, $9::text[], $10,
                   to_tsvector('simple', $7 || ' ' || $8 || ' ' || array_to_string($9::text[], ' ')))
           ON CONFLICT (instance_slug, content_type, content_id) DO UPDATE SET
             thread_slug   = EXCLUDED.thread_slug,
             category_id   = EXCLUDED.category_id,
             category_slug = EXCLUDED.category_slug,
             title         = EXCLUDED.title,
             excerpt       = EXCLUDED.excerpt,
             tags          = EXCLUDED.tags,
             reply_count   = EXCLUDED.reply_count,
             updated_at    = NOW(),
             search_vector = EXCLUDED.search_vector`,
          [instanceSlug, instanceUrl, t.thread_id, t.thread_slug ?? null,
           t.category_id ?? null, t.category_slug ?? null, title, excerpt, tags, replies]
        );
        indexed++;
      }

      return reply.send({ ok: true, indexed });
    }
  );

  // ── POST /api/directory/gossip/receive — Gossip Protocol (peer-to-peer) ──
  // Une instance reçoit des données (threads + events) d'un autre pair,
  // les stocke dans son network_index local.
  // Requiert un token d'instance valide (Authorization: Bearer <token>).
  app.post<{ Body: { instance_slug: string; instance_url: string; threads?: any[]; events?: any[] } }>(
    '/directory/gossip/receive',
    async (req, reply) => {
      // Vérification du token d'instance
      const authHeader = req.headers['authorization'] ?? '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
      if (!token) return reply.status(401).send({ error: 'Authorization required' });

      const { instance_slug, instance_url, threads = [], events = [] } = req.body;
      if (!instance_slug || !instance_url) {
        return reply.status(400).send({ error: 'instance_slug and instance_url required' });
      }

      // Validation du schéma HTTPS + rejet des IPs privées (anti-SSRF / directory poisoning)
      // Résout le DNS avant de juger (anti rebinding, F-055).
      try {
        const parsed = new URL(instance_url);
        if (parsed.protocol !== 'https:') throw new Error('https required');
        if ((await resolveSsrfSafe(parsed.hostname)) === null) throw new Error('private ip');
      } catch {
        return reply.status(400).send({ error: 'invalid instance_url' });
      }

      // Vérifier que le token correspond à l'instance enregistrée
      const { rows: [inst] } = await db.query(
        `SELECT id FROM directory_instances WHERE slug = $1 AND token = $2 AND status = 'active' LIMIT 1`,
        [instance_slug, token]
      );
      if (!inst) return reply.status(403).send({ error: 'Invalid token or unknown instance' });

      let indexed = 0;

      // ── Threads ──
      const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      for (const t of threads) {
        if (!t.thread_id || !t.title) continue;
        // Validate UUID format — PostgreSQL would throw otherwise, causing unhandled errors
        if (!UUID_RE.test(String(t.thread_id))) continue;
        if (t.category_id && !UUID_RE.test(String(t.category_id))) continue;
        // Texte brut uniquement : sans HTML, et sans « &amp; » à la place de « & ».
        const title   = htmlVersTexte(String(t.title), 200);
        if (!title) continue; // un titre fait uniquement de HTML
        const excerpt = htmlVersTexte(t.excerpt, 300);
        const tags    = Array.isArray(t.tags)
          ? t.tags.slice(0, 20).map((tag: unknown) => htmlVersTexte(String(tag), 50))
          : [];
        const replies = parseInt(t.reply_count ?? '0', 10) || 0;

        await db.query(
          `INSERT INTO network_index
             (instance_slug, instance_url, content_type, content_id,
              thread_id, thread_slug, category_id, category_slug,
              title, excerpt, tags, reply_count, search_vector)
           VALUES ($1, $2, 'thread', $3::uuid,
                   $3::uuid, $4, $5::uuid, $6,
                   $7, $8, $9::text[], $10,
                   to_tsvector('simple', $7 || ' ' || $8 || ' ' || array_to_string($9::text[], ' ')))
           ON CONFLICT (instance_slug, content_type, content_id) DO UPDATE SET
             thread_slug   = EXCLUDED.thread_slug,
             category_id   = EXCLUDED.category_id,
             category_slug = EXCLUDED.category_slug,
             title         = EXCLUDED.title,
             excerpt       = EXCLUDED.excerpt,
             tags          = EXCLUDED.tags,
             reply_count   = EXCLUDED.reply_count,
             updated_at    = NOW(),
             search_vector = EXCLUDED.search_vector`,
          [instance_slug, instance_url, t.thread_id, t.thread_slug ?? null,
           t.category_id ?? null, t.category_slug ?? null, title, excerpt, tags, replies]
        );
        indexed++;
      }

      // ── Events ──
      for (const e of events) {
        if (!e.event_id || !e.title || !e.starts_at) continue;
        if (!UUID_RE.test(String(e.event_id))) continue;
        const title   = htmlVersTexte(String(e.title), 200);
        if (!title) continue; // un titre fait uniquement de HTML
        const excerpt = htmlVersTexte(e.description, 300);
        const tags    = Array.isArray(e.tags) ? e.tags.slice(0, 20).map((tag: unknown) => htmlVersTexte(String(tag), 50)) : [];

        await db.query(
          `INSERT INTO network_index
             (instance_slug, instance_url, content_type, content_id,
              title, excerpt, tags, starts_at, ends_at, location, is_cancelled, search_vector)
           VALUES ($1, $2, 'event', $3::uuid,
                   $4, $5, $6::text[], $7::timestamptz, $8::timestamptz, $9, $10,
                   to_tsvector('simple', $4 || ' ' || $5 || ' ' || array_to_string($6::text[], ' ')))
           ON CONFLICT (instance_slug, content_type, content_id) DO UPDATE SET
             title        = EXCLUDED.title,
             excerpt      = EXCLUDED.excerpt,
             tags         = EXCLUDED.tags,
             starts_at    = EXCLUDED.starts_at,
             ends_at      = EXCLUDED.ends_at,
             location     = EXCLUDED.location,
             is_cancelled = EXCLUDED.is_cancelled,
             updated_at   = NOW(),
             search_vector = EXCLUDED.search_vector`,
          [instance_slug, instance_url, e.event_id,
           title, excerpt, tags,
           e.starts_at, e.ends_at ?? null, e.location ?? null, e.is_cancelled ?? false]
        );
        indexed++;
      }

      return reply.send({ ok: true, indexed });
    }
  );

  // ── Distributed blocklist ─────────────────────────────────────────────────

  // POST /api/directory/report-ip — instance signals a suspicious IP (honeypot hit)
  // Auth: instance registration token in body
  app.post<{ Body: { token: string; ip: string; reason?: string; path?: string } }>(
    '/directory/report-ip',
    async (req, reply) => {
      const { token, ip, reason = 'honeypot', path } = req.body ?? {}
      if (!token || !ip) return reply.status(400).send({ error: 'token and ip required' })

      // Basic IP format check (INET cast in PG will reject invalid ones too)
      if (ip.length > 45 || !/^[\d.a-f:]+$/i.test(ip)) {
        return reply.status(400).send({ error: 'invalid ip format' })
      }

      // Validate token against active instances
      const { rows: [inst] } = await db.query(
        `SELECT slug FROM directory_instances WHERE token = $1 AND status = 'active' LIMIT 1`,
        [token]
      )
      if (!inst) return reply.status(403).send({ error: 'invalid token' })

      // Une adresse privee, de bouclage ou reservee ne designe AUCUN visiteur
      // d'Internet : la signaler au reseau federe serait du bruit distribue a
      // toutes les instances. La table porte une contrainte CHECK depuis la
      // migration 113 ; sans ce garde-fou en amont, la violation remonterait en
      // erreur 500 chez l'instance qui signale.
      //
      // Le cas est REEL, pas theorique : toute instance tournant une version
      // anterieure au correctif d'identification (2026-08-17) enregistre
      // `127.0.0.1` pour ses visiteurs et signalerait donc du loopback. On lui
      // repond clairement plutot que de lui renvoyer une panne.
      if (!estPubliquementRoutable(ip)) {
        return reply.status(400).send({
          error: 'ip is not publicly routable',
          code: 'IP_NOT_ROUTABLE',
          hint: "Ton instance enregistre peut-être l'adresse du proxy au lieu de celle du visiteur.",
        })
      }

      await db.query(
        `INSERT INTO reported_ips (ip, reason, path, instance_slug)
         VALUES ($1::inet, $2, $3, $4)`,
        [ip, String(reason).slice(0, 100), String(path ?? '').slice(0, 500), inst.slug]
      )

      return reply.send({ ok: true })
    }
  )

  // GET /api/directory/blocklist — public feed of confirmed malicious IPs
  // Seuls comptent les signalements des instances « de confiance » (marquées à
  // la main dans Olympus) : l'inscription à l'annuaire est ouverte à tous, une
  // instance inconnue ne peut donc faire bloquer personne. Seuil (30 jours) :
  // 2 instances de confiance distinctes, ou 3 signalements de confiance.
  // host() et pas ::text : ::text écrit « 1.2.3.4/32 », que les instances ne
  // retrouvaient jamais en comparant avec l'adresse du visiteur (« 1.2.3.4 »).
  app.get('/directory/blocklist', async (_req, reply) => {
    const { rows } = await db.query(
      `SELECT host(r.ip) AS ip
       FROM reported_ips r
       JOIN directory_instances d
         ON d.slug = r.instance_slug AND d.trusted AND d.status = 'active'
       WHERE r.reported_at > NOW() - INTERVAL '30 days'
       GROUP BY r.ip
       HAVING COUNT(DISTINCT r.instance_slug) >= 2
           OR COUNT(*) >= 3`
    )
    return reply.send({ ips: rows.map(r => r.ip), count: rows.length })
  })

  // GET /api/directory/search?q=&type=&upcoming=&page=&limit= — cross-instance search
  // type: 'all' | 'thread' | 'event'  (défaut: 'all')
  // upcoming: 'true' — filtre événements futurs uniquement
  app.get('/directory/search', { preHandler: [searchRateLimit] }, async (req, reply) => {
    const {
      q, page = '1', limit: rawLimit = '20',
      type = 'all', upcoming,
    } = req.query as Record<string, string>;

    const VALID_TYPES = ['all', 'thread', 'event'] as const;
    if (!VALID_TYPES.includes(type as any)) {
      return reply.code(400).send({ error: 'type invalide — valeurs acceptées : all, thread, event' });
    }

    const limit    = Math.min(parseInt(rawLimit, 10) || 20, 50);
    const offset   = (Math.max(parseInt(page, 10) || 1, 1) - 1) * limit;
    const onlyType = type !== 'all' ? type : null;
    const onlyUpcoming = upcoming === 'true';

    let rows: any[];

    if (q?.trim()) {
      const params: unknown[] = [q.trim()];
      let sql = `SELECT ni.instance_slug, ni.instance_url, ni.content_type, ni.content_id,
                ni.thread_id, ni.thread_slug, ni.category_id, ni.category_slug,
                ni.title, ni.excerpt, ni.tags, ni.reply_count, ni.updated_at,
                ni.starts_at, ni.ends_at, ni.location, ni.is_cancelled,
                ts_rank(ni.search_vector, websearch_to_tsquery('simple', $1)) AS rank
         FROM network_index ni
         WHERE ni.search_vector @@ websearch_to_tsquery('simple', $1)`;
      if (onlyType) {
        params.push(onlyType);
        sql += ` AND ni.content_type = $${params.length}`;
      }
      if (onlyUpcoming) {
        sql += ` AND (ni.content_type != 'event' OR ni.starts_at >= NOW())`;
      }
      params.push(limit, offset);
      sql += ` ORDER BY rank DESC, ni.reply_count DESC, ni.updated_at DESC
         LIMIT $${params.length - 1} OFFSET $${params.length}`;
      const { rows: r } = await db.query(sql, params);
      rows = r;
    } else {
      // Sans query — deux requêtes distinctes selon le type (pas de fragment SQL dynamique)
      const isEventOnly = onlyType === 'event'
      const baseSelect = `SELECT ni.instance_slug, ni.instance_url, ni.content_type, ni.content_id,
                ni.thread_id, ni.thread_slug, ni.category_id, ni.category_slug,
                ni.title, ni.excerpt, ni.tags, ni.reply_count, ni.updated_at,
                ni.starts_at, ni.ends_at, ni.location, ni.is_cancelled,
                1.0 AS rank
         FROM network_index ni
         WHERE 1=1`
      const baseParams: unknown[] = []
      let baseWhere = ''
      if (onlyType) {
        baseParams.push(onlyType)
        baseWhere += ` AND ni.content_type = $${baseParams.length}`
      }
      if (onlyUpcoming) {
        baseWhere += ` AND (ni.content_type != 'event' OR ni.starts_at >= NOW())`
      }
      baseParams.push(limit, offset)
      const limitSuffix = ` LIMIT $${baseParams.length - 1} OFFSET $${baseParams.length}`

      const { rows: r } = isEventOnly
        ? await db.query(`${baseSelect}${baseWhere} ORDER BY ni.starts_at ASC${limitSuffix}`, baseParams)
        : await db.query(`${baseSelect}${baseWhere} ORDER BY ni.updated_at DESC${limitSuffix}`, baseParams)
      rows = r;
    }

    return reply.send({ results: rows, query: q ?? null, type: type ?? 'all' });
  });
}
