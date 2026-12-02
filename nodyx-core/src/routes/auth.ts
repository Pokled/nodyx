import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import jwt from 'jsonwebtoken'
import crypto from 'crypto'
import bcrypt from 'bcrypt'
import fs from 'fs'
import { db, redis } from '../config/database'
import { validate } from '../middleware/validate'
import { rateLimit } from '../middleware/rateLimit'
import { requireAuth } from '../middleware/auth'
import * as UserModel from '../models/user'
import { toSelfUser } from '../utils/publicUser'
import { isSmtpConfigured, sendPasswordResetEmail, sendVerificationEmail, sendPasswordChangedEmail } from '../services/emailService'
import { resolveServerLocale } from '../i18n/serverStrings'
import { getUserTotp, verifyTotp, TOTP_PENDING_TTL } from './totp'
import { trackSession, SESSION_TTL, invalidateUserSessions, disconnectLiveSockets, openSession } from '../services/sessions'
import { closingOf, closeAccount, restoreAccount, consumeRestoreToken, closingResponse, bannedExtras, consumeEraseToken, peekEraseToken, isBanned } from '../services/accountClosure'
import { getClientIp, estPubliquementRoutable } from '../utils/clientIp'
import { countActiveMembers } from '../models/memberCount'
import { setBanMark } from '../services/octoguard/bans'
import { announceMember } from '../services/webhooks/announce'

// ── Discord security alerts ───────────────────────────────────────────────────

async function sendSecurityAlert(embed: object): Promise<void> {
  const url = process.env.SECURITY_DISCORD_WEBHOOK
  if (!url) return
  fetch(url, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ embeds: [embed] }),
  }).catch(() => {})
}

// Cache the community id for auto-join on register
let _defaultCommunityId: string | null = null
async function getDefaultCommunityId(): Promise<string | null> {
  if (_defaultCommunityId) return _defaultCommunityId
  const slug = process.env.NODYX_COMMUNITY_SLUG
  const { rows } = await db.query<{ id: string }>(
    slug
      ? `SELECT id FROM communities WHERE slug = $1 LIMIT 1`
      : `SELECT id FROM communities ORDER BY created_at ASC LIMIT 1`,
    slug ? [slug] : []
  )
  _defaultCommunityId = rows[0]?.id ?? null
  return _defaultCommunityId
}

const RESET_TTL_SEC = 60 * 60           // 1 hour
const BCRYPT_ROUNDS = 12

// ── Helpers ──────────────────────────────────────────────────────────────────

// Rate limit strict pour forgot-password : 3 req / 15 min / IP
async function forgotPasswordRateLimit(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const key   = `reset_rate:${getClientIp(request)}`
  const count = await redis.incr(key)
  if (count === 1) await redis.expire(key, 15 * 60)
  if (count > 3) {
    reply.header('Retry-After', String(15 * 60))
    return reply.code(429).send({
      error: 'Trop de tentatives. Réessaie dans 15 minutes.',
      code:  'RATE_LIMITED',
    })
  }
}

// Rate limit strict pour login : 5 tentatives / 15 min / IP
async function loginRateLimit(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const key   = `login_rate:${getClientIp(request)}`
  const count = await redis.incr(key)
  if (count === 1) await redis.expire(key, 15 * 60)
  if (count > 5) {
    const ttl = await redis.ttl(key)
    reply.header('Retry-After', String(ttl))
    return reply.code(429).send({
      error: 'Trop de tentatives de connexion. Réessaie dans 15 minutes.',
      code:  'RATE_LIMITED',
    })
  }
}

// Rate limit pour register : 5 comptes / heure / IP
async function registerRateLimit(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const key   = `register_rate:${getClientIp(request)}`
  const count = await redis.incr(key)
  if (count === 1) await redis.expire(key, 60 * 60)
  if (count > 5) {
    reply.header('Retry-After', String(60 * 60))
    return reply.code(429).send({
      error: 'Trop de créations de compte depuis cette IP. Réessaie dans une heure.',
      code:  'RATE_LIMITED',
    })
  }
}

// ── Index inversé sessions : user_sessions:<userId> → Set de tokens ──────────
// Évite le SCAN itératif sur toutes les clés session:* au moment d'un ban/reset.

// trackSession et SESSION_TTL vivent dans services/sessions.ts (02/12) ; réexportés ici
// pour les appelants existants (authenticator.ts).
export { trackSession }

// invalidateUserSessions et disconnectLiveSockets vivent dans services/sessions.ts
// (02/12, lot B : le service de fermeture de compte en a besoin) ; réexportés ici.
export { invalidateUserSessions }

/** Coupe toutes les sessions du membre SAUF celle qu'il utilise (changement de mot de
 *  passe : « déconnecter mes autres appareils »), connexions en direct comprises.
 *  Rend le nombre de sessions coupées. */
export async function revokeOtherSessions(userId: string, keepToken: string): Promise<number> {
  const indexKey = `user_sessions:${userId}`
  const others = (await redis.smembers(indexKey)).filter((t: string) => t !== keepToken)
  if (others.length > 0) {
    await redis.del(...others.map((t: string) => `session:${t}`))
    await redis.srem(indexKey, ...others)
  }
  await disconnectLiveSockets(userId, keepToken)
  return others.length
}

/** Ce qu'un pseudo ne peut pas contenir : de quoi écrire du HTML, des
 *  caractères de contrôle ou de mise en forme invisibles (usurpation). */
export const USERNAME_FORBIDDEN = /[<>"'`&\\/\p{Cc}\p{Cf}]/u

const RegisterBody = z.object({
  // trim() AVANT min/max : une espace de tête ou de fin donnait un pseudo
  // « nerti » (avec espace) dont la page profil renvoie 404. Incident 2026-09.
  username: z.string().trim().min(3).max(50),
  email:    z.string().email(),
  password: z.string().min(8).max(100),
  // Anti-bot couche 1 : honeypot field. Doit être vide (humain ne le voit
  // pas, bot qui scrape les inputs et fill aveuglément se trahit).
  // Optional pour ne pas casser les anciens clients qui ne l'envoient pas.
  website:  z.string().max(200).optional(),
  // Anti-bot couche 2 : timestamp d'affichage du form (ms epoch). Si le
  // submit arrive en < 2 secondes, c'est un bot (un humain met >10s pour
  // remplir 3 champs).
  form_t:   z.coerce.number().int().positive().optional(),
})

const ANTI_BOT_REJECT = {
  code: 'AUTOMATED_SIGNUP_DETECTED',
  // On reste générique côté message pour ne pas donner d'info à l'attaquant
  // sur quelle couche a détecté quoi (sinon il itère pour bypass).
  error: 'Inscription refusée. Si tu es un humain, attends un peu et réessaie.',
}

const LoginBody = z.object({
  email:    z.string().email(),
  password: z.string().min(1),
})

function signToken(userId: string, username: string): string {
  return jwt.sign(
    { userId, username },
    process.env.JWT_SECRET!,
    { expiresIn: '7d', algorithm: 'HS256' }
  )
}

export default async function authRoutes(app: FastifyInstance) {
  // POST /api/v1/auth/register
  app.post('/register', {
    preHandler: [rateLimit, registerRateLimit, validate({ body: RegisterBody })],
  }, async (request, reply) => {
    const body = request.body as z.infer<typeof RegisterBody>
    const { username, email, password, website, form_t } = body
    const clientIpEarly = getClientIp(request)
    const userAgent = String(request.headers['user-agent'] ?? '').slice(0, 500)

    // Helper : log dans stdout + INSERT en DB pour monitoring Olympus
    const recordBotAttempt = (reason: string, metadata: Record<string, unknown> = {}) => {
      app.log.warn({ username, email, reason, ...metadata }, '[register] bot detected')
      db.query(
        `INSERT INTO bot_signup_attempts (reason, username, email, ip, user_agent, metadata)
         VALUES ($1, $2, $3, $4::inet, $5, $6)`,
        [reason, username ?? null, email ?? null, clientIpEarly, userAgent, JSON.stringify(metadata)]
      ).catch(err => app.log.error(err, '[register] failed to log bot attempt'))
    }

    // ── Anti-bot layered defense ───────────────────────────────────────
    // Couche 1 : honeypot — si rempli, c'est forcément un bot
    if (website && website.length > 0) {
      recordBotAttempt('honeypot_filled', { honeypot_value: website.slice(0, 100) })
      return reply.code(403).send(ANTI_BOT_REJECT)
    }
    // Couche 2 : time-to-fill — < 2s = bot. Si form_t absent, on accepte
    // (compatible avec les anciens clients). Tolère un décalage horloge
    // client/serveur ±5s.
    if (form_t) {
      const elapsedMs = Date.now() - form_t
      if (elapsedMs < 2000 && elapsedMs > -5000) {
        recordBotAttempt('too_fast', { elapsedMs })
        return reply.code(403).send(ANTI_BOT_REJECT)
      }
    }
    // Note : pas de rejet sur la FORME du username. Une heuristique de type
    // /^[a-z]{10}$/ recalait des pseudos parfaitement humains (alexandria,
    // strawberry, lapersonne...) pour ~0 bot que le honeypot ne prend pas déjà.
    // Le honeypot (couche 1) + le timing (couche 2) portent la défense.

    // Sécurité (12/11/2026) : un pseudo s'affiche partout, parfois DANS du HTML
    // (textes traduits rendus en {@html}). Il acceptait n'importe quel caractère :
    // `<img src=x onerror=…>` tenait en 50 caractères. On refuse ce qui sert à
    // écrire du code ou à se cacher (caractères de contrôle, invisibles). Les
    // accents, espaces, - . @ _ des pseudos existants restent permis.
    if (USERNAME_FORBIDDEN.test(username)) {
      return reply.code(400).send({ error: 'Username contains forbidden characters', code: 'USERNAME_INVALID_CHARS' })
    }

    const clientIp = clientIpEarly

    const maxMembers = process.env.NODYX_MAX_MEMBERS ? parseInt(process.env.NODYX_MAX_MEMBERS, 10) : null

    const [existingEmail, existingUsername, ipBan, emailBan, memberCount] = await Promise.all([
      UserModel.findByEmail(email),
      UserModel.findByUsername(username),
      db.query(`SELECT 1 FROM ip_bans WHERE ip = $1::inet LIMIT 1`, [clientIp]),
      db.query(
        `SELECT 1 FROM email_bans
         WHERE $1 = email OR split_part($1, '@', 2) = email
         LIMIT 1`,
        [email]
      ),
      // La limite plafonne le même chiffre que celui affiché partout (models/memberCount.ts).
      maxMembers ? countActiveMembers() : Promise.resolve(null),
    ])

    if (existingEmail) {
      return reply.code(409).send({ error: 'Email already in use', code: 'EMAIL_TAKEN' })
    }
    if (existingUsername) {
      return reply.code(409).send({ error: 'Username already taken', code: 'USERNAME_TAKEN' })
    }
    if (ipBan.rows.length > 0) {
      return reply.code(403).send({ error: 'Registration not allowed', code: 'FORBIDDEN' })
    }
    if (emailBan.rows.length > 0) {
      return reply.code(403).send({ error: 'Registration not allowed', code: 'FORBIDDEN' })
    }
    if (maxMembers !== null && memberCount && memberCount.total >= maxMembers) {
      return reply.code(403).send({ error: 'This instance has reached its member limit', code: 'INSTANCE_FULL' })
    }

    const user  = await UserModel.create({ username, email, password })
    // Une vague d'inscriptions peut annoncer un raid (bouclier anti-raid, lot 6)
    void import('../services/octoguard/shield').then((m) => m.recordSignup()).catch(() => {})
    // Store registration IP
    await db.query(`UPDATE users SET registration_ip = $1::inet WHERE id = $2`, [clientIp, user.id]).catch(() => {})

    // Locale déduite d'Accept-Language à l'inscription (pas encore de préférence
    // explicite) : sert aux emails/push, retraduisibles nulle part une fois envoyés.
    const signupLocale = resolveServerLocale(
      request.headers['accept-language'],
      process.env.NODYX_COMMUNITY_LANGUAGE
    )
    await db.query(`UPDATE users SET locale = $1 WHERE id = $2`, [signupLocale, user.id]).catch(() => {})

    // Alerte Discord nouvelle inscription
    sendSecurityAlert({
      title:  '👤 Nouvelle inscription',
      color:  0x57f287,
      fields: [
        { name: 'Pseudo',  value: `**${username}**`,   inline: true  },
        { name: 'Email',   value: email,                inline: true  },
        { name: 'IP',      value: `\`${clientIp}\``,   inline: false },
      ],
      timestamp: new Date().toISOString(),
      footer:    { text: 'nodyx-security-monitor' },
    })

    // Auto-join the instance community as 'member'
    const communityId = await getDefaultCommunityId()
    if (communityId) {
      await db.query(
        `INSERT INTO community_members (community_id, user_id, role)
         VALUES ($1, $2, 'member')
         ON CONFLICT DO NOTHING`,
        [communityId, user.id]
      )
      // Webhooks : une nouvelle arrivée (famille éteinte par défaut, par discrétion)
      announceMember(user.username)
    }

    // OctoGuard welcome (Module 2). Fire-and-forget : ne bloque jamais
    // l'inscription, toute erreur est loggée silencieusement.
    // Charte des membres active : l'accueil attend la signature (lot 7d-2, CDC §E4j).
    if (process.env.OCTOGUARD_ENABLED === 'true') {
      void (async () => {
        try {
          const { deferWelcomeIfCharter } = await import('../services/charter')
          if (await deferWelcomeIfCharter(user.id)) return
          // Import dynamique pour éviter de charger octoguard quand désactivé
          const { runWelcomeFor } = await import('../services/octoguard')
          await runWelcomeFor(user.id, username)
        } catch (err) {
          console.warn('[auth] OctoGuard welcome failed:', err)
        }
      })()
    }

    // Email verification — only when SMTP is configured
    if (isSmtpConfigured()) {
      const verificationToken = crypto.randomBytes(32).toString('hex')
      // L'e-mail promet 24 h : l'échéance est enregistrée et vérifiée (avant : jamais)
      await db.query(
        `UPDATE users SET email_verified = false, email_verification_token = $1,
                email_verification_expires_at = NOW() + INTERVAL '24 hours'
          WHERE id = $2`,
        [verificationToken, user.id]
      )
      const frontendUrl = process.env.FRONTEND_URL ?? 'http://localhost:5173'
      const verifyUrl = `${frontendUrl}/auth/verify-email/${verificationToken}`
      sendVerificationEmail({ to: email, username, verifyUrl, locale: signupLocale }).catch(() => {})
      return reply.code(201).send({ pending_verification: true })
    }

    const token = signToken(user.id, user.username)
    await redis.set(`session:${token}`, user.id, 'EX', SESSION_TTL)
    await trackSession(user.id, token)
    return reply.code(201).send({ token, user })
  })

  // POST /api/v1/auth/login
  app.post('/login', {
    preHandler: [rateLimit, loginRateLimit, validate({ body: LoginBody })],
  }, async (request, reply) => {
    const { email, password } = request.body as z.infer<typeof LoginBody>

    const [user, ipBanRes] = await Promise.all([
      UserModel.findByEmail(email),
      db.query(`SELECT 1 FROM ip_bans WHERE ip = $1::inet LIMIT 1`, [getClientIp(request)]),
    ])

    if (ipBanRes.rows.length > 0) {
      return reply.code(403).send({ error: 'Access denied', code: 'FORBIDDEN' })
    }

    // Toujours exécuter bcrypt pour éviter les timing attacks par énumération d'emails
    const DUMMY_HASH = '$2b$12$invalidhashusedtopreventimaginarytimingattacksXXXXXXXXXX'
    const valid = await UserModel.verifyPassword(password, user?.password ?? DUMMY_HASH)

    // Rehash silencieux bcrypt → argon2id au premier login réussi
    if (user && valid && (user.password.startsWith('$2b$') || user.password.startsWith('$2a$'))) {
      UserModel.hashPassword(password)
        .then(newHash => db.query('UPDATE users SET password = $1 WHERE id = $2', [newHash, user.id]))
        .catch(() => {})
    }

    // Bots techniques (is_system=true) ne peuvent jamais se connecter,
    // même avec le bon password. Défense en profondeur pour OctoGuard.
    if (user && (user as { is_system?: boolean }).is_system === true) {
      return reply.code(403).send({ error: 'Access denied', code: 'FORBIDDEN' })
    }

    if (!user || !valid) {
      const realIp = getClientIp(request)  // fiable via trustProxy (loopback+privé+Cloudflare)
      const logLine = `${new Date().toISOString()} INVALID_CREDENTIALS ip=${realIp}\n`
      fs.appendFile('/var/log/nodyx-auth.log', logLine, () => {})

      // Alerte brute force : compteur par email ciblé, alerte au 3ème échec
      if (user) {
        const bfKey   = `bf:${user.id}`
        const bfCount = await redis.incr(bfKey)
        if (bfCount === 1) await redis.expire(bfKey, 900) // fenêtre 15 min
        if (bfCount === 3) {
          sendSecurityAlert({
            title:  '⚠️ Brute force détecté',
            color:  0xff9900,
            fields: [
              { name: 'Compte ciblé', value: `**${user.username}** (${email})`, inline: false },
              { name: 'IP',           value: `\`${realIp}\``,                   inline: true  },
              { name: 'Tentatives',   value: `${bfCount} en 15 min`,           inline: true  },
            ],
            timestamp: new Date().toISOString(),
            footer:    { text: 'nodyx-security-monitor' },
          })
        }
      }

      return reply.code(401).send({ error: 'Invalid credentials', code: 'INVALID_CREDENTIALS' })
    }

    // Block login if email not verified
    if (user.email_verified === false) {
      return reply.code(403).send({ error: 'Confirme ton adresse email avant de te connecter.', code: 'EMAIL_NOT_VERIFIED' })
    }

    // Block banned users — check Redis first (fast), then DB as fallback for pre-existing bans
    const redisBanned = await redis.exists(`banned:${user.id}`)
    if (redisBanned) {
      return reply.code(403).send({ error: 'You are banned from this community', code: 'BANNED', ...(await bannedExtras(user.id)) })
    }
    const loginCommunityId = await getDefaultCommunityId()
    if (loginCommunityId) {
      const { rows: banRows } = await db.query<{ expires_at: string | null }>(
        `SELECT expires_at FROM community_bans WHERE community_id = $1 AND user_id = $2 LIMIT 1`,
        [loginCommunityId, user.id]
      )
      if (banRows.length > 0) {
        // Marque Redis pour les vérifications suivantes. Une exclusion
        // temporaire garde son échéance : avant (lot 4a, 08/11/2026), la marque
        // était posée pour toujours et l'exclusion devenait définitive.
        await setBanMark(user.id, banRows[0].expires_at)
        return reply.code(403).send({ error: 'You are banned from this community', code: 'BANNED', ...(await bannedExtras(user.id)) })
      }
    }

    // Cible utile pour le bannissement d'IP : registration_ip vaut 127.0.0.1
    // pour tout le monde (inscription via proxy SSR). On ne persiste qu'une
    // adresse réellement publique. Posé ICI, avant les branches 2FA qui
    // renvoient tôt (signet/TOTP) : un compte protégé par 2FA ne repasse
    // jamais par la fin de cette fonction, donc last_seen_ip ne serait sinon
    // jamais peuplé pour lui — exactement les comptes admin les plus probables
    // à activer 2FA, et donc les plus probables à devoir bannir une IP depuis.
    const loginIp = getClientIp(request)  // fiable via trustProxy
    if (estPubliquementRoutable(loginIp)) {
      db.query(`UPDATE users SET last_seen_ip = $1 WHERE id = $2`, [loginIp, user.id]).catch(() => {})
    }

    // ── 2FA Signet — prioritaire sur TOTP ────────────────────────────────────
    // Si l'user a au moins un appareil Signet enregistré, on délègue le 2ème
    // facteur à Signet (plus fort qu'un TOTP code) — même flow que le login
    // passwordless mais déclenché automatiquement après vérification password.
    const { rows: signetDevices } = await db.query<{ id: string }>(
      `SELECT id FROM authenticator_devices WHERE user_id = $1 LIMIT 1`,
      [user.id]
    )
    if (signetDevices.length > 0) {
      return reply.send({ requires_signet: true, username: user.username })
    }

    // ── 2FA TOTP — si activé, on émet un token pending au lieu du vrai token ──
    const { totp_enabled } = await getUserTotp(user.id)
    if (totp_enabled) {
      const token       = signToken(user.id, user.username)
      const pendingId   = crypto.randomUUID()
      await redis.set(
        `totp_pending:${pendingId}`,
        JSON.stringify({ userId: user.id, token }),
        'EX', TOTP_PENDING_TTL
      )
      return reply.send({ requires_totp: true, totp_pending: pendingId })
    }

    // Compte fermé (lot B) : pas de session ; on propose de le garder (jeton de retour)
    const closing = await closingOf(user.id)
    if (closing) return reply.code(409).send(await closingResponse(user.id, closing))

    const token = signToken(user.id, user.username)
    await redis.set(`session:${token}`, user.id, 'EX', SESSION_TTL)
    await trackSession(user.id, token)

    // Détection connexion depuis une nouvelle IP
    const knownIpKey = `known_ip:${user.id}`
    const knownIp    = await redis.get(knownIpKey)
    await redis.set(knownIpKey, loginIp, 'EX', 60 * 60 * 24 * 30) // 30 jours

    if (knownIp && knownIp !== loginIp) {
      sendSecurityAlert({
        title:  '🌍 Connexion depuis une nouvelle IP',
        color:  0xffa500,
        fields: [
          { name: 'Compte',      value: `**${user.username}**`, inline: false },
          { name: 'IP connue',   value: `\`${knownIp}\``,       inline: true  },
          { name: 'Nouvelle IP', value: `\`${loginIp}\``,       inline: true  },
        ],
        timestamp: new Date().toISOString(),
        footer:    { text: 'nodyx-security-monitor' },
      })
    }

    // Ensure user is in community_members — only if not banned
    const communityId = await getDefaultCommunityId()
    if (communityId) {
      const { rows: stillBanned } = await db.query(
        `SELECT 1 FROM community_bans WHERE community_id = $1 AND user_id = $2 LIMIT 1`,
        [communityId, user.id]
      )
      if (stillBanned.length === 0) {
        await db.query(
          `INSERT INTO community_members (community_id, user_id, role)
           VALUES ($1, $2, 'member')
           ON CONFLICT DO NOTHING`,
          [communityId, user.id]
        )
      }
    }

    // Whitelist: even though the user just authenticated, we never echo email
    // or other PII back. Email stays backend-only by default.
    const publicUser = toSelfUser(user)

    // Alerte connexion admin/owner
    const realIpLogin = getClientIp(request)  // fiable via trustProxy
    db.query(
      `SELECT role FROM community_members
       WHERE user_id = $1 AND role IN ('admin', 'owner') LIMIT 1`,
      [user.id]
    ).then(({ rows }) => {
      if (rows.length > 0) {
        sendSecurityAlert({
          title:  '🔑 Connexion admin',
          color:  0x5865f2,
          fields: [
            { name: 'Compte', value: `**${user.username}** (${rows[0].role})`, inline: true },
            { name: 'IP',     value: `\`${realIpLogin}\``,                     inline: true },
          ],
          timestamp: new Date().toISOString(),
          footer:    { text: 'nodyx-security-monitor' },
        })
      }
    }).catch(() => {})

    return reply.send({ token, user: publicUser })
  })

  // POST /api/v1/auth/logout
  app.post('/logout', {
    preHandler: [requireAuth],
  }, async (request, reply) => {
    const token  = request.headers.authorization!.slice(7)
    const userId = (request as any).user.userId
    await Promise.all([
      redis.del(`session:${token}`),
      redis.srem(`user_sessions:${userId}`, token),
    ])
    return reply.send({ message: 'Logged out' })
  })

  // ── Mot de passe oublié ───────────────────────────────────────────────────

  // POST /api/v1/auth/forgot-password
  // Anti-énumération : réponse identique qu'un compte existe ou non.
  app.post('/forgot-password', {
    preHandler: [forgotPasswordRateLimit, validate({ body: z.object({ email: z.string().email() }) })],
  }, async (request, reply) => {
    const { email } = request.body as { email: string }

    const user = await UserModel.findByEmail(email)

    if (user) {
      // Invalider les tokens existants non utilisés (one active reset at a time)
      await db.query(
        `DELETE FROM password_resets WHERE user_id = $1 AND used_at IS NULL`,
        [user.id]
      )

      // Générer un token 256 bits — seul le hash SHA-256 est stocké
      const rawToken  = crypto.randomBytes(32).toString('hex')
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex')
      const expiresAt = new Date(Date.now() + RESET_TTL_SEC * 1000)

      await db.query(
        `INSERT INTO password_resets (user_id, token_hash, expires_at, ip_address, user_agent)
         VALUES ($1, $2, $3, $4, $5)`,
        [user.id, tokenHash, expiresAt, getClientIp(request), request.headers['user-agent'] ?? null]
      )

      const resetUrl = `${process.env.FRONTEND_URL}/reset-password/${rawToken}`

      if (isSmtpConfigured()) {
        try {
          const locale = resolveServerLocale(user.locale, process.env.NODYX_COMMUNITY_LANGUAGE)
          await sendPasswordResetEmail({ to: user.email, username: user.username, resetUrl, locale })
        } catch (err) {
          request.log.error({ err }, 'Failed to send password reset email')
          // Ne pas exposer l'erreur SMTP à l'utilisateur
        }
      }
      // Si SMTP non configuré : token créé, l'admin peut le générer via /admin/members
    }

    // Toujours la même réponse (anti-énumération)
    return reply.send({
      message: 'Si cet email est enregistré, tu recevras un lien de réinitialisation.',
    })
  })

  // GET /api/v1/auth/verify-reset/:token
  // Vérifie qu'un token est valide avant d'afficher le formulaire.
  app.get('/verify-reset/:token', async (request, reply) => {
    const { token } = request.params as { token: string }
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex')

    const { rows } = await db.query<{ username: string }>(
      `SELECT u.username
       FROM password_resets pr
       JOIN users u ON u.id = pr.user_id
       WHERE pr.token_hash = $1
         AND pr.used_at IS NULL
         AND pr.expires_at > NOW()`,
      [tokenHash]
    )

    if (!rows[0]) {
      return reply.code(404).send({ error: 'Lien invalide ou expiré.', code: 'INVALID_TOKEN' })
    }

    return reply.send({ username: rows[0].username })
  })

  // POST /api/v1/auth/reset-password/:token
  // Change le mot de passe et invalide toutes les sessions actives.
  app.post('/reset-password/:token', {
    preHandler: [rateLimit, validate({ body: z.object({ password: z.string().min(8).max(100) }) })],
  }, async (request, reply) => {
    const { token }    = request.params as { token: string }
    const { password } = request.body as { password: string }
    const tokenHash    = crypto.createHash('sha256').update(token).digest('hex')

    // Marquer le token comme utilisé de façon atomique (UPDATE … RETURNING)
    const { rows } = await db.query<{ user_id: string }>(
      `UPDATE password_resets
       SET used_at = NOW()
       WHERE token_hash = $1
         AND used_at IS NULL
         AND expires_at > NOW()
       RETURNING user_id`,
      [tokenHash]
    )

    if (!rows[0]) {
      return reply.code(400).send({ error: 'Lien invalide ou expiré.', code: 'INVALID_TOKEN' })
    }

    const userId        = rows[0].user_id
    const hashedPassword = await bcrypt.hash(password, BCRYPT_ROUNDS)

    await db.query(
      `UPDATE users SET password = $1, updated_at = NOW() WHERE id = $2`,
      [hashedPassword, userId]
    )

    // Invalider toutes les sessions actives de l'utilisateur, connexions en direct comprises
    await invalidateUserSessions(userId)
    await disconnectLiveSockets(userId, null)

    return reply.send({ message: 'Mot de passe réinitialisé. Tu peux te connecter.' })
  })

  // ── Changer son mot de passe, connecté (CDC compte, lot A) ─────────────────
  // POST /api/v1/auth/change-password
  // Mot de passe actuel obligatoire (un ordinateur resté ouvert ne suffit pas), code 2FA
  // s'il est activé (D6). « Déconnecter mes autres appareils » coché par défaut côté page :
  // la session en cours reste ouverte. E-mail d'alerte si l'instance a un SMTP. Sans SMTP,
  // c'était le SEUL moyen de changer de mot de passe qui manquait (constat du 02/12).
  app.post('/change-password', {
    preHandler: [rateLimit, requireAuth, validate({ body: z.object({
      current_password: z.string().min(1).max(100),
      new_password:     z.string().min(8).max(100),
      totp_code:        z.string().max(10).optional(),
      logout_others:    z.boolean().optional(),
    }) })],
  }, async (request, reply) => {
    const { current_password, new_password, totp_code, logout_others = true } = request.body as {
      current_password: string; new_password: string; totp_code?: string; logout_others?: boolean
    }
    const userId = request.user!.userId

    // Limite propre à ce formulaire : 5 essais / 15 min / membre (deviner le mot de passe
    // actuel depuis une session volée ne doit pas être gratuit).
    const rateKey = `pwchange_rate:${userId}`
    const tries = await redis.incr(rateKey)
    if (tries === 1) await redis.expire(rateKey, 15 * 60)
    if (tries > 5) {
      reply.header('Retry-After', String(15 * 60))
      return reply.code(429).send({ error: 'Trop d\'essais. Réessaie dans 15 minutes.', code: 'RATE_LIMITED' })
    }

    const { rows: [user] } = await db.query<{ password: string; email: string; username: string; locale: string | null; is_system: boolean }>(
      `SELECT password, email, username, locale, is_system FROM users WHERE id = $1`, [userId]
    )
    if (!user || user.is_system) return reply.code(403).send({ error: 'Access denied', code: 'FORBIDDEN' })

    if (!(await UserModel.verifyPassword(current_password, user.password))) {
      return reply.code(400).send({ error: 'Mot de passe actuel incorrect.', code: 'WRONG_CURRENT_PASSWORD' })
    }

    const { totp_enabled, totp_secret } = await getUserTotp(userId)
    if (totp_enabled && totp_secret) {
      if (!totp_code) return reply.code(400).send({ error: 'Code 2FA requis.', code: 'TOTP_REQUIRED' })
      if (!(await verifyTotp(totp_code.trim(), totp_secret))) {
        return reply.code(400).send({ error: 'Code 2FA incorrect.', code: 'INVALID_TOTP' })
      }
    }

    if (await UserModel.verifyPassword(new_password, user.password)) {
      return reply.code(400).send({ error: 'Le nouveau mot de passe est identique à l\'actuel.', code: 'SAME_PASSWORD' })
    }

    const hash = await UserModel.hashPassword(new_password)
    await db.query(`UPDATE users SET password = $1, updated_at = NOW() WHERE id = $2`, [hash, userId])
    // Un lien « mot de passe oublié » encore valide ne doit plus pouvoir écraser le nouveau.
    await db.query(`UPDATE password_resets SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL`, [userId])
    await redis.del(rateKey)

    const token = request.headers.authorization!.slice(7)
    const signedOut = logout_others ? await revokeOtherSessions(userId, token) : 0

    const locale = resolveServerLocale(user.locale, process.env.NODYX_COMMUNITY_LANGUAGE)
    sendPasswordChangedEmail({ to: user.email, username: user.username, locale }).catch(() => {})

    return reply.send({ ok: true, signed_out: signedOut })
  })

  // ── Fermer son compte (CDC compte, lot B) ─────────────────────────────────
  // POST /api/v1/auth/close-account
  // Mot de passe, et code 2FA s'il est activé (D6). La propriétaire ne peut pas partir tant
  // que le transfert de propriété n'existe pas (B5). Jour 0 : fermé, 7 jours pour revenir.
  app.post('/close-account', {
    preHandler: [rateLimit, requireAuth, validate({ body: z.object({
      password:  z.string().min(1).max(100),
      totp_code: z.string().max(10).optional(),
    }) })],
  }, async (request, reply) => {
    const { password, totp_code } = request.body as { password: string; totp_code?: string }
    const userId = request.user!.userId

    const rateKey = `close_rate:${userId}`
    const tries = await redis.incr(rateKey)
    if (tries === 1) await redis.expire(rateKey, 15 * 60)
    if (tries > 5) {
      reply.header('Retry-After', String(15 * 60))
      return reply.code(429).send({ error: 'Trop d\'essais. Réessaie dans 15 minutes.', code: 'RATE_LIMITED' })
    }

    const { rows: [user] } = await db.query<{ password: string; is_system: boolean }>(
      `SELECT password, is_system FROM users WHERE id = $1`, [userId]
    )
    if (!user || user.is_system) return reply.code(403).send({ error: 'Access denied', code: 'FORBIDDEN' })

    const { rows: owned } = await db.query(`SELECT 1 FROM communities WHERE owner_id = $1 LIMIT 1`, [userId])
    if (owned.length > 0) {
      return reply.code(409).send({ error: 'La propriétaire doit d\'abord confier la communauté.', code: 'OWNER_MUST_TRANSFER' })
    }

    if (!(await UserModel.verifyPassword(password, user.password))) {
      return reply.code(400).send({ error: 'Mot de passe incorrect.', code: 'WRONG_CURRENT_PASSWORD' })
    }
    const { totp_enabled, totp_secret } = await getUserTotp(userId)
    if (totp_enabled && totp_secret) {
      if (!totp_code) return reply.code(400).send({ error: 'Code 2FA requis.', code: 'TOTP_REQUIRED' })
      if (!(await verifyTotp(totp_code.trim(), totp_secret))) {
        return reply.code(400).send({ error: 'Code 2FA incorrect.', code: 'INVALID_TOTP' })
      }
    }

    await redis.del(rateKey)
    const closing = await closeAccount(userId)
    return reply.send({ ok: true, scheduled_for: closing.scheduled_for })
  })

  // ── Garder son compte (retour dans les 7 jours) ────────────────────────────
  // POST /api/v1/auth/restore-account
  // Le jeton de retour n'est remis qu'à une porte de connexion, identité prouvée (mot de
  // passe, et 2FA ou Signet). Un seul usage. Le compte retrouve sa place, une session s'ouvre.
  app.post('/restore-account', {
    preHandler: [rateLimit, validate({ body: z.object({ restore_token: z.string().max(100) }) })],
  }, async (request, reply) => {
    const { restore_token } = request.body as { restore_token: string }
    const userId = await consumeRestoreToken(restore_token)
    if (!userId) return reply.code(400).send({ error: 'Lien expiré. Reconnecte-toi.', code: 'INVALID_TOKEN' })
    if (!(await restoreAccount(userId))) return reply.code(400).send({ error: 'Ce compte n\'est plus en fermeture.', code: 'NOT_CLOSING' })

    // D8 : un membre banni annule l'effacement mais reste banni : pas de session
    if (await isBanned(userId)) return reply.send({ ok: true, banned: true })

    const { rows: [u] } = await db.query<{ username: string }>(`SELECT username FROM users WHERE id = $1`, [userId])
    const token = signToken(userId, u.username)
    await openSession(userId, token)
    return reply.send({ ok: true, token })
  })

  // ── Membre banni : demander l'effacement (D8) ─────────────────────────────
  // POST /api/v1/auth/close-banned
  // Le jeton est remis par la connexion, mot de passe vérifié, à un compte banni (il n'a plus
  // de session). Code 2FA exigé s'il est activé. Mêmes 7 jours que pour tout le monde.
  app.post('/close-banned', {
    preHandler: [rateLimit, validate({ body: z.object({
      erase_token: z.string().max(100),
      totp_code:   z.string().max(10).optional(),
    }) })],
  }, async (request, reply) => {
    const { erase_token, totp_code } = request.body as { erase_token: string; totp_code?: string }
    const userId = await peekEraseToken(erase_token)
    if (!userId) return reply.code(400).send({ error: 'Lien expiré. Reconnecte-toi.', code: 'INVALID_TOKEN' })
    if (!(await isBanned(userId))) return reply.code(400).send({ error: 'Ce compte n\'est pas banni.', code: 'NOT_BANNED' })

    const { totp_enabled, totp_secret } = await getUserTotp(userId)
    if (totp_enabled && totp_secret) {
      if (!totp_code) return reply.code(400).send({ error: 'Code 2FA requis.', code: 'TOTP_REQUIRED' })
      if (!(await verifyTotp(totp_code.trim(), totp_secret))) {
        return reply.code(400).send({ error: 'Code 2FA incorrect.', code: 'INVALID_TOTP' })
      }
    }
    // Un seul usage : deux envois simultanés, un seul ferme
    if ((await consumeEraseToken(erase_token)) !== userId) {
      return reply.code(400).send({ error: 'Lien expiré. Reconnecte-toi.', code: 'INVALID_TOKEN' })
    }
    const closing = await closeAccount(userId)
    return reply.send({ ok: true, scheduled_for: closing.scheduled_for })
  })

  // ── Vérification email ────────────────────────────────────────────────────

  // GET /api/v1/auth/verify-email/:token
  app.get('/verify-email/:token', async (request, reply) => {
    const { token } = request.params as { token: string }

    // Ce lien ouvre une session : il ne vaut que 24 h, comme l'e-mail le promet.
    // Sans échéance enregistrée, il est refusé (fermé par défaut).
    const { rows } = await db.query<{ id: string; username: string; email: string }>(
      `UPDATE users
       SET email_verified = true, email_verification_token = NULL, email_verification_expires_at = NULL
       WHERE email_verification_token = $1
         AND email_verified = false
         AND email_verification_expires_at > NOW()
       RETURNING id, username, email`,
      [token]
    )

    if (!rows[0]) {
      // Expiré ou inconnu ? Le dire permet de proposer un nouveau lien. Le jeton fait 256 bits :
      // distinguer les deux cas n'aide pas à en deviner un.
      const { rows: [old] } = await db.query<{ id: string }>(
        `SELECT id FROM users WHERE email_verification_token = $1 AND email_verified = false`, [token]
      )
      if (old) return reply.code(400).send({ error: 'Verification link expired', code: 'TOKEN_EXPIRED' })
      return reply.code(400).send({ error: 'Lien invalide ou déjà utilisé.', code: 'INVALID_TOKEN' })
    }

    const { id, username } = rows[0]
    const jwtToken = signToken(id, username)
    await redis.set(`session:${jwtToken}`, id, 'EX', SESSION_TTL)
    await trackSession(id, jwtToken)

    return reply.send({ token: jwtToken })
  })

  // POST /api/v1/auth/resend-verification
  app.post('/resend-verification', {
    preHandler: [rateLimit, validate({ body: z.object({ email: z.string().email() }) })],
  }, async (request, reply) => {
    const { email } = request.body as { email: string }

    // Rate limit : 1 renvoi / 5 min / email ET 3 / 5 min / IP
    const rateLimitKey = `resend_verify:${email.toLowerCase()}`
    const rateLimitIp  = `resend_verify_ip:${getClientIp(request)}`
    const [countEmail, countIp] = await Promise.all([
      redis.incr(rateLimitKey),
      redis.incr(rateLimitIp),
    ])
    if (countEmail === 1) await redis.expire(rateLimitKey, 5 * 60)
    if (countIp === 1)    await redis.expire(rateLimitIp, 5 * 60)
    if (countEmail > 1 || countIp > 3) {
      return reply.code(429).send({ error: 'Un email a déjà été envoyé récemment. Attends 5 minutes.', code: 'RATE_LIMITED' })
    }

    const user = await UserModel.findByEmail(email)

    // Réponse identique qu'un compte existe ou non (anti-énumération)
    if (!user || user.email_verified) {
      return reply.send({ message: 'Si ce compte existe et n\'est pas vérifié, un email a été envoyé.' })
    }

    const verificationToken = crypto.randomBytes(32).toString('hex')
    await db.query(
      `UPDATE users SET email_verification_token = $1, email_verification_expires_at = NOW() + INTERVAL '24 hours'
        WHERE id = $2`,
      [verificationToken, user.id]
    )

    const frontendUrl = process.env.FRONTEND_URL ?? 'http://localhost:5173'
    const verifyUrl = `${frontendUrl}/auth/verify-email/${verificationToken}`
    const locale = resolveServerLocale(user.locale, process.env.NODYX_COMMUNITY_LANGUAGE)
    sendVerificationEmail({ to: user.email, username: user.username, verifyUrl, locale }).catch(() => {})

    return reply.send({ message: 'Si ce compte existe et n\'est pas vérifié, un email a été envoyé.' })
  })
}
