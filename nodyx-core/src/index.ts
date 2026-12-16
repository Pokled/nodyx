import Fastify, { LogController, type FastifyRequest } from 'fastify'
import { buildLoggerOptions, journaliserAcces } from './config/logger'
import { getClientIp } from './utils/clientIp'
import { Server } from 'socket.io'
import fastifyStatic from '@fastify/static'
import { uploadsStaticOptions } from './config/uploadsStatic'
import fastifyMultipart from '@fastify/multipart'
import fastifyCors, { type FastifyCorsOptions } from '@fastify/cors'
import { corsRefused } from './utils/corsRefused'
import { getRandomFortune } from './fortunes'
import { db, redis } from './config/database'
import { getTrustProxy } from './config/trustedProxies'
import authRoutes          from './routes/auth'
import adminRoutes         from './routes/admin'
import appearanceRoutes    from './routes/appearance'
import settingsRoutes      from './routes/settings'
import communityRoutes     from './routes/communities'
import forumRoutes         from './routes/forums'
import instanceRoutes      from './routes/instance'
import userRoutes          from './routes/users'
import searchRoutes        from './routes/search'
import notificationRoutes  from './routes/notifications'
import chatRoutes          from './routes/chat'
import directoryRoutes    from './routes/directory'
import assetRoutes        from './routes/assets'
import gardenRoutes       from './routes/garden'
import whisperRoutes      from './routes/whispers'
import pollRoutes         from './routes/polls'
import dmRoutes           from './routes/dm'
import eventRoutes           from './routes/events'
import geoRoutes from './routes/geo'
import linksRoutes           from './routes/links'
import commandsRoutes        from './routes/commands'
import gamesRoutes           from './routes/games'
import { charterRoutes, charterAdminRoutes } from './routes/charter'
import thumbnailRoutes       from './routes/thumbnails'
import mentionsRoutes        from './routes/mentions'
import authenticatorRoutes   from './routes/authenticator'
import taskRoutes            from './routes/tasks'
import honeypotRoutes        from './routes/honeypot'
import totpRoutes            from './routes/totp'
import wikiRoutes            from './routes/wiki'
import creationsRoutes, { creationsAdminRoutes } from './routes/creations'
import socialRoutes          from './routes/social'
import memberRoutes          from './routes/members'
import { widgetStoreRoutes } from './routes/widgetStore'
import { extensionFrameRoutes } from './routes/extensionFrame'
import { extensionRoutes }      from './routes/extensions'
import { widgetDemoRoutes }  from './routes/widgetDemo'
import { adminBackupRoutes } from './routes/admin_backups'
import canvasRoutes          from './routes/canvas'
import twitchRoutes           from './routes/twitch'
import musicRoutes            from './routes/music'
import { streamerAdminPlugin, streamerEventsubPlugin } from './routes/streamer'
import { startChatOutboundWorker } from './services/streamer/twitchChatBridge'
import { startChatTimersScheduler } from './services/streamer/chatTimersService'
import { NODYX_VERSION } from './utils/version'
import { setIO }              from './socket/io'
import { registerSocketIO } from './socket/index'
import { registerOverlayNamespace } from './socket/overlay'
import { runMigrations }    from './scripts/migrate'
import { loadSettingsIntoEnv } from './config/settings'
import { initOctoGuard }    from './services/octoguard'
import { ensureEsyKeyExists } from './utils/esyKeyGen'
import { octoguardAdminPlugin, reportsPublicPlugin } from './routes/octoguard'
import { webhooksAdminPlugin } from './routes/webhooks'
import { bugReportsPublicPlugin, bugReportsAdminPlugin } from './routes/bugReports'
import { startScheduler }  from './scheduler'

// trustProxy : PAS `true` (ferait confiance à un X-Forwarded-For usurpé et
// laisserait l'attaquant dicter request.ip). On ne fait confiance qu'aux proxys
// légitimes (loopback + privé + Cloudflare), pour que request.ip soit la vraie
// adresse du visiteur, partout dans le code. cf src/config/trustedProxies.ts
// `logger: buildLoggerOptions()` et non `true` : le sérialiseur par défaut de
// Fastify écrit `socket.remoteAddress`, donc `127.0.0.1` derrière Cloudflare.
// Ces journaux sont la source prévue de la détection comportementale ; aveugles,
// ils n'auraient permis de bannir personne. cf src/config/logger.ts
// `disableRequestLogging` : Fastify journalise DEUX lignes par requete, dont
// aucune n'est exploitable seule (l'une a l'URL sans le statut, l'autre le
// statut sans l'URL). On emet une ligne unique et complete a la reponse, via le
// crochet plus bas. GoAccess et les scenarios CrowdSec deviennent utilisables,
// et le volume est divise par deux. cf src/config/logger.ts
// Via logController : l'option disableRequestLogging en tete de configuration
// est depreciee depuis fastify 5.12 (FSTDEP023) et disparait avec fastify 6.
const server = Fastify({
  logger: buildLoggerOptions(),
  trustProxy: getTrustProxy(),
  logController: new LogController({ disableRequestLogging: true }),
})

// Duree de la requete, mesuree ici plutot que reconstruite : `reply.elapsedTime`
// n'existe pas dans toutes les versions.
server.addHook('onRequest', async (request) => {
  ;(request as unknown as { _debut: bigint })._debut = process.hrtime.bigint()
})
server.addHook('onResponse', async (request, reply) => {
  const debut = (request as unknown as { _debut?: bigint })._debut
  const ms = debut ? Number(process.hrtime.bigint() - debut) / 1e6 : 0
  journaliserAcces(request, reply, ms)
})

// ── CORS (pour les appels fetch client-side : upload, chat, mentions) ────────
const corsOrigin = process.env.FRONTEND_URL
  || (process.env.NODE_ENV === 'production' ? false : true)

// Signet PWA origin (signet.nodyx.org ou équivalent auto-hébergé)
const signetOrigin = process.env.SIGNET_URL || null

const CORS_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']

/** La politique historique : le frontend de l'instance, et Signet. */
function checkAppOrigin(origin: string | undefined, cb: (err: Error | null, ok: boolean) => void) {
  if (!origin) return cb(null, true) // SSR / curl
  const allowed = [
    typeof corsOrigin === 'string' ? corsOrigin : null,
    signetOrigin,
  ].filter(Boolean) as string[]
  if (typeof corsOrigin === 'boolean' && corsOrigin) return cb(null, true)
  if (allowed.some(o => origin === o)) return cb(null, true)
  cb(corsRefused(), false)
}

/**
 * CORS decide PAR REQUETE, parce que les routes d'extension ont un besoin que
 * le reste de l'API n'a pas.
 *
 * Une surface d'extension vit dans une iframe a ORIGINE OPAQUE : son en-tete
 * `Origin` vaut litteralement la chaine "null", et un script de module comme
 * tout import() est recupere en mode CORS. La politique historique refusait
 * cette valeur avec une erreur, donc 500, donc AUCUNE surface ne pouvait
 * charger son SDK. Constate en production le 2026-08-14.
 *
 * L'ouverture est bornee, et c'est la nuance qui fait tout :
 *   - elle ne vaut que pour `/api/v1/extensions/*` ;
 *   - elle est SANS IDENTIFIANTS, donc le navigateur n'envoie aucun cookie.
 *
 * Ces routes servent soit des fichiers publics, soit des donnees protegees par
 * le jeton d'extension passe en en-tete, qu'un tiers n'a pas. L'exposition est
 * celle d'un `Access-Control-Allow-Origin: *` sur un fichier statique.
 *
 * Accepter "null" partout ET avec identifiants serait en revanche dangereux :
 * n'importe quel site ouvrirait une frame en bac a sable et lirait des
 * reponses authentifiees. C'est pour ca que la decision est prise par requete
 * et pas une bonne fois pour toutes.
 * cf SPECS/NODYX_SDK_SECURITY.md §4.1
 */
server.register(fastifyCors, () => (req: FastifyRequest, cb: (err: Error | null, opts: FastifyCorsOptions) => void) => {
  if (req.url?.startsWith('/api/v1/extensions/')) {
    return cb(null, { origin: true, credentials: false, methods: CORS_METHODS })
  }
  cb(null, { origin: checkAppOrigin, credentials: true, methods: CORS_METHODS })
})

// ── Static files (uploads) ───────────────────────────────────
server.register(fastifyStatic, uploadsStaticOptions())

// Vignettes : /uploads/_w/<largeur>/… (plus précis que /uploads/*, il passe avant)
server.register(thumbnailRoutes)

// ── Multipart (file uploads) ─────────────────────────────────
server.register(fastifyMultipart, {
  limits: { fileSize: 50 * 1024 * 1024 }, // 50 MB max (WAV courts OK, conseiller mp3/ogg pour les longs)
})

// ── Root & health ────────────────────────────────────────────

server.get('/', async () => {
  return {
    name: 'Nodyx',
    version: NODYX_VERSION,
    message: getRandomFortune(),
    status: 'alive'
  }
})

server.get('/api/v1/health', async (request, reply) => {
  try {
    await db.query('SELECT 1')
    await redis.ping()
    return reply.send({ status: 'ok', database: 'connected', cache: 'connected' })
  } catch {
    return reply.code(503).send({ status: 'error', database: 'disconnected', cache: 'disconnected' })
  }
})

// ── Blocklist check ──────────────────────────────────────────
// Rejects IPs confirmed malicious by the distributed honeypot network.
// Checked before any route handler — no auth overhead for known bad actors.

server.addHook('onRequest', async (request, reply) => {
  // Skip: honeypot itself + health + directory blocklist feed
  const url = request.url
  if (
    url.startsWith('/api/v1/_hp') ||
    url === '/api/v1/health' ||
    url.startsWith('/api/directory/blocklist')
  ) return

  const ip = getClientIp(request)
  if (!ip || ip === '127.0.0.1' || ip === '::1' ||
      ip.startsWith('192.168.') || ip.startsWith('10.') ||
      ip.startsWith('::ffff:127.') || ip.startsWith('172.16.')) return

  try {
    const blocked = await redis.sismember('blocklist', ip)
    if (blocked) {
      return reply.code(403).send({ error: 'Access denied' })
    }
  } catch {
    // Redis unavailable — fail open (never block legit traffic)
  }
})

// ── Maintenance guard ─────────────────────────────────────────────────────────
// Returns 503 on user-facing writes while a backup/restore window is active.
// Skips reads, admin endpoints, and the maintenance status endpoint itself.
import { maintenanceGuard } from './middleware/maintenanceGuard'
server.addHook('onRequest', maintenanceGuard)

// ── Routes ───────────────────────────────────────────────────

server.register(authRoutes,      { prefix: '/api/v1/auth' })
server.register(adminRoutes,     { prefix: '/api/v1/admin' })
server.register(settingsRoutes,  { prefix: '/api/v1/admin/settings' })
server.register(appearanceRoutes, { prefix: '/api/v1/admin/appearance' })
server.register(octoguardAdminPlugin, { prefix: '/api/v1/admin/octoguard' })
server.register(webhooksAdminPlugin,  { prefix: '/api/v1/admin/webhooks' })
// Rapports de bug envoyés par un jeu : porte fermée sauf BUG_REPORTS_ENABLED=true (+ clé)
server.register(bugReportsPublicPlugin, { prefix: '/api/v1/bug-reports' })
server.register(bugReportsAdminPlugin,  { prefix: '/api/v1/admin/bug-reports' })
server.register(reportsPublicPlugin,  { prefix: '/api/v1/reports' })
server.register(communityRoutes, { prefix: '/api/v1/communities' })
server.register(forumRoutes,     { prefix: '/api/v1/forums' })
server.register(instanceRoutes,  { prefix: '/api/v1/instance' })
server.register(userRoutes,      { prefix: '/api/v1/users' })
server.register(searchRoutes,        { prefix: '/api/v1/search' })
server.register(notificationRoutes,  { prefix: '/api/v1/notifications' })
server.register(chatRoutes,          { prefix: '/api/v1/chat' })
server.register(directoryRoutes,     { prefix: '/api' })
server.register(assetRoutes,         { prefix: '/api/v1/assets' })
server.register(gardenRoutes,        { prefix: '/api/v1/garden' })
server.register(whisperRoutes,       { prefix: '/api/v1/whispers' })
server.register(pollRoutes,          { prefix: '/api/v1/polls' })
server.register(dmRoutes,            { prefix: '/api/v1/dm' })
server.register(eventRoutes,          { prefix: '/api/v1/events' })
server.register(geoRoutes,            { prefix: '/api/v1/geo' })
server.register(linksRoutes,          { prefix: '/api/v1/links' })
server.register(commandsRoutes,       { prefix: '/api/v1/commands' })
server.register(gamesRoutes,          { prefix: '/api/v1/games' })
server.register(charterRoutes,        { prefix: '/api/v1/charter' })
server.register(charterAdminRoutes,   { prefix: '/api/v1/admin/charter' })
server.register(mentionsRoutes,       { prefix: '/api/v1/mentions' })
server.register(authenticatorRoutes,  { prefix: '/api/auth' })
server.register(taskRoutes,           { prefix: '/api/v1/tasks' })
server.register(honeypotRoutes,       { prefix: '/api/v1' })
server.register(totpRoutes,           { prefix: '/api/v1/auth/totp' })
server.register(wikiRoutes,           { prefix: '/api/v1/wiki' })
server.register(creationsRoutes,      { prefix: '/api/v1/creations' })
server.register(creationsAdminRoutes, { prefix: '/api/v1/admin/creations' })
server.register(socialRoutes,         { prefix: '/api/v1/social' })
server.register(memberRoutes,         { prefix: '/api/v1/members' })
server.register(widgetStoreRoutes,    { prefix: '/api/v1' })
// SDK d'extensions (P0-A) : document de frame et assets versionnés.
// Additif : l'ancien chemin widget reste servi jusqu'à la fin de P0-C.
server.register(extensionFrameRoutes, { prefix: '/api/v1' })
server.register(extensionRoutes,      { prefix: '/api/v1' })
server.register(widgetDemoRoutes,     { prefix: '/api/v1' })
server.register(adminBackupRoutes,    { prefix: '/api/v1' })
server.register(canvasRoutes,         { prefix: '/api/v1/canvas' })
server.register(twitchRoutes,         { prefix: '/api/v1/twitch' })
server.register(musicRoutes,          { prefix: '/api/v1/music' })

// ── Streamer Hub (spec 015, Phase 1) ─────────────────────────────────────────
// Deux scopes : admin OAuth + viewer feed sous /streamer, webhook EventSub
// public sous /integrations. Le plugin EventSub a un content-type parser
// custom encapsulé (raw body pour HMAC) sans impact sur les autres handlers.
server.register(streamerAdminPlugin,    { prefix: '/api/v1/streamer' })
server.register(streamerEventsubPlugin, { prefix: '/api/v1/integrations' })

const start = async () => {
  // Validate critical environment variables at startup.
  const jwtSecret = process.env.JWT_SECRET ?? ''
  if (jwtSecret.length < 32) {
    console.error('FATAL: JWT_SECRET must be at least 32 characters. Refusing to start.')
    process.exit(1)
  }

  if (process.env.NODE_ENV === 'production' && !process.env.REDIS_PASSWORD) {
    console.warn('[Security] REDIS_PASSWORD not set — Redis est exposé sans authentification. Si Redis écoute sur 0.0.0.0, définissez REDIS_PASSWORD dans .env.')
  }

  await runMigrations()

  // ESY key (DM chiffrés) : générée ici si absente. Jusqu'au 23/09, seul un
  // `npm run generate-esy` manuel (jamais documenté, jamais appelé par un
  // installeur) créait ce fichier — résultat en prod : nodyx.org l'avait
  // (générée à la main), mais toute instance installée depuis tournait sans,
  // DM chiffrés cassés en silence (issue #752). Idempotente : ne touche
  // jamais une clé existante.
  {
    const esy = ensureEsyKeyExists()
    if (esy.created) {
      console.log(`[ESY] Clé instance.esy générée (première utilisation) — ${esy.path} (fingerprint ${esy.fingerprint})`)
    }
  }

  // Settings admin (spec 017) : injecte les réglages DB dans process.env APRÈS
  // les migrations (la table existe) et AVANT que quoi que ce soit les lise au
  // boot. Table vide = no-op, le .env reste seul maître.
  await loadSettingsIntoEnv()

  // OctoGuard : charge les règles auto-mod avant de servir le chat.
  // Désactivé par défaut (OCTOGUARD_ENABLED!=true), donc no-op sauf
  // si l'admin l'a explicitement activé via env.
  await initOctoGuard()

  try {
    await server.listen({
      port: Number(process.env.PORT) || 3000,
      host: process.env.HOST || '0.0.0.0'
    })
    console.log('🚀 Nodyx Core démarré sur http://localhost:3000')

    // Attach Socket.IO after listen() — fastify-socket.io is incompatible with Fastify v5
    const io = new Server(server.server, {
      cors: {
        origin: [
          (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, ''),
          ...(process.env.SIGNET_URL ? [process.env.SIGNET_URL.replace(/\/$/, '')] : []),
        ],
        credentials: true,
      },
      // Polling en premier : établit la session de manière fiable sur les instances
      // directes ET relay (qui strip le header Upgrade WebSocket).
      // Socket.IO sonde ensuite une upgrade WebSocket : sur les instances directes
      // elle réussit ; sur relay elle échoue gracieusement et reste sur polling.
      transports: ['polling', 'websocket'],
      // Keep ping interval under the relay server's request timeout (~11s).
      // Without this, long-polling connections are held open for 25s and the
      // relay proxy kills them before the server can respond, causing repeated
      // connection failures and blocking browser connection slots.
      pingInterval: 8000,
      pingTimeout:  4000,
    })
    setIO(io)
    // Fantômes des mentions (D53) : textes gardés effacés au bout de la durée choisie
    // par l'admin, faits effacés au bout de six mois. Au démarrage puis toutes les 6 h.
    const purgeMentionGhosts = () => { void import('./services/mentionGhosts').then(m => m.purgeGhosts()).catch(() => {}) }
    purgeMentionGhosts()
    setInterval(purgeMentionGhosts, 6 * 3600 * 1000).unref()
    registerSocketIO(io)
    registerOverlayNamespace(io)
    console.log('⚡ Socket.IO prêt')
    startScheduler(io)
    startChatOutboundWorker()
    console.log('📨 Streamer chat outbound worker prêt')
    startChatTimersScheduler()
  } catch (err) {
    server.log.error(err)
    process.exit(1)
  }
}

start()