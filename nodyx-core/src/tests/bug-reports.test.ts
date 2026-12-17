import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// Rapports de bug envoyés par un jeu (contrat v1.1, dépôt wildlands-nodyx).
// La lecture du corps (fonctions pures), puis la porte elle-même via Fastify,
// base et Redis remplacés par des doubles.

const { q, store } = vi.hoisted(() => ({ q: vi.fn(), store: new Map<string, number>() }))
vi.mock('../config/database', () => ({
  db: { query: q },
  redis: {
    incr: vi.fn(async (k: string) => { const n = (store.get(k) ?? 0) + 1; store.set(k, n); return n }),
    expire: vi.fn(async () => 1),
    ttl: vi.fn(async () => 1800),
    exists: vi.fn(async () => 1),
  },
}))
vi.mock('../socket/io', () => ({ io: null }))
vi.mock('./../routes/admin', () => ({ logAction: vi.fn(async () => {}) }))

import Fastify from 'fastify'
import sharp from 'sharp'
import { parseBugReport, parseCode, logTail, sniffImage, newCode, codePrefix, likeEscape, LOG_MAX } from '../services/bugReports'
import { bugReportsPublicPlugin, maxPerDay, secondsToUtcMidnight } from '../routes/bugReports'
import { bugReportsEnabled } from '../services/bugReportsGate'

const ok = (extra: Record<string, unknown> = {}) => ({
  category: 'sound', frequency: 'sometimes', title: 'Plus de musique', description: 'La musique coupe après la pause.',
  steps: '', contact: '', log: '', game: { version: '0.4.2', scene: '', hero: '', mode: '', playtime_s: 0, wave: 0 },
  system: { os: 'Windows 11', cpu_cores: 12, ram_mb: 0, gpu: '' }, screenshot: { type: '', data: '' }, ...extra,
})

describe('lecture du rapport', () => {
  it('un rapport tel que JsonUtility l’écrit : les vides et les zéros deviennent absents', () => {
    const r = parseBugReport(ok())
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.steps).toBeNull()
    expect(r.value.contact).toBeNull()
    expect(r.value.log).toBeNull()
    expect(r.value.screenshot).toBeNull()
    expect(r.value.game).toEqual({})
    expect(r.value.system).toEqual({ os: 'Windows 11', cpu_cores: 12 })
    expect(r.value.game_version).toBe('0.4.2')
  })

  it('la vague (contrat v1.1) est gardée, bornée à 100 000', () => {
    const r = parseBugReport(ok({ game: { version: '1', wave: 14 } }))
    expect(r.ok && r.value.game.wave).toBe(14)
    const big = parseBugReport(ok({ game: { version: '1', wave: 9_999_999 } }))
    expect(big.ok && big.value.game.wave).toBe(100_000)
  })

  it('contrat v1.2 : le bloc game réel envoyé par le jeu est gardé en entier', () => {
    const game = { version: 'Build 010', scene: 'Wildlands_FairyValley', hero: 'LE RÔDEUR', mode: 'solo', playtime_s: 4, wave: 1,
      place: 'FORÊT · NIVEAU 1', players: 1, ping_ms: 0, level: 1, hp: '90/90', contract: 'guild', enemies: 9, fps: 116,
      fps_low: 10, position: '0.0, 0.2, -3.5', seed: 22221859, uptime_s: 17, mem_mb: 1602 }
    const r = parseBugReport(ok({ game }))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const { version: _v, ping_ms: _p, ...expected } = game
    expect(r.value.game).toEqual(expected)
  })

  it('la graine peut être négative ; 0 reste inconnue', () => {
    const neg = parseBugReport(ok({ game: { version: '1', seed: -123456 } }))
    expect(neg.ok && neg.value.game.seed).toBe(-123456)
    const zero = parseBugReport(ok({ game: { version: '1', seed: 0 } }))
    expect(zero.ok && 'seed' in zero.value.game).toBe(false)
  })

  it('les champs inconnus sont ignorés, jamais refusés', () => {
    const r = parseBugReport(ok({ seed: 42, game: { version: '1', boss_hp: 3 } }))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.game).toEqual({})
  })

  it('ce que le joueur écrit est refusé au-delà de la limite, avec le nom du champ', () => {
    expect(parseBugReport(ok({ title: 'x'.repeat(121) }))).toMatchObject({ ok: false, field: 'title' })
    expect(parseBugReport(ok({ title: 'ab' }))).toMatchObject({ ok: false, field: 'title' })
    expect(parseBugReport(ok({ description: 'court' }))).toMatchObject({ ok: false, field: 'description' })
    expect(parseBugReport(ok({ contact: 'p'.repeat(61) }))).toMatchObject({ ok: false, field: 'contact' })
    expect(parseBugReport(ok({ category: 'bug' }))).toMatchObject({ ok: false, field: 'category' })
    expect(parseBugReport(ok({ frequency: '' }))).toMatchObject({ ok: false, field: 'frequency' })
    expect(parseBugReport(ok({ game: { version: '' } }))).toMatchObject({ ok: false, field: 'game.version' })
    expect(parseBugReport(null)).toMatchObject({ ok: false, field: 'category' })
  })

  it('ce que le jeu remplit est rogné, pas refusé', () => {
    const r = parseBugReport(ok({ system: { gpu: 'G'.repeat(300) } }))
    expect(r.ok && (r.value.system.gpu as string).length).toBe(128)
  })

  it('le titre tient sur une ligne, sans caractères de contrôle', () => {
    const r = parseBugReport(ok({ title: 'Le\nboss\u0007 plante' }))
    expect(r.ok && r.value.title).toBe('Le boss plante')
  })

  it('le journal garde ses DERNIÈRES lignes', () => {
    const log = 'debut\n' + 'x'.repeat(LOG_MAX) + '\nERREUR FINALE'
    const t = logTail(log)!
    expect(t.length).toBe(LOG_MAX)
    expect(t.endsWith('ERREUR FINALE')).toBe(true)
  })

  it('une capture : le type est lu dans les octets, pas cru sur parole', () => {
    const gif = Buffer.from('GIF89a........').toString('base64')
    expect(parseBugReport(ok({ screenshot: { type: 'image/png', data: gif } }))).toMatchObject({ ok: false, field: 'screenshot' })
    expect(parseBugReport(ok({ screenshot: { type: 'image/png', data: 'pas du base64 !' } }))).toMatchObject({ ok: false, field: 'screenshot' })
    expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg')
  })

  it('une capture de plus de 2 Mo est refusée sans être décodée', () => {
    const big = 'A'.repeat(3_000_000)
    expect(parseBugReport(ok({ screenshot: { type: 'image/jpeg', data: big } }))).toMatchObject({ ok: false, field: 'screenshot' })
  })

  it('le numéro : préfixe de l’instance, 4 signes sans 0, O, 1, I ni L', () => {
    expect(codePrefix('wl')).toBe('WL')
    expect(codePrefix('W1')).toBe('BUG')
    expect(codePrefix(undefined)).toBe('BUG')
    let i = 0
    const code = newCode('WL', (n) => (i++ * 7) % n)
    expect(code).toMatch(/^WL-[2-9A-HJKMNP-Z]{4}$/)
  })

  it('une recherche ne peut pas glisser ses propres jokers', () => {
    expect(likeEscape('100%_a\\b')).toBe('100\\%\\_a\\\\b')
  })
})

// ── La porte ────────────────────────────────────────────────────────────────

const KEY = 'cle-de-test-assez-longue'
async function app() {
  const a = Fastify()
  await a.register(bugReportsPublicPlugin, { prefix: '/api/v1/bug-reports' })
  return a
}
const post = (a: Awaited<ReturnType<typeof app>>, body: unknown, key: string | null = KEY, ip = '81.2.69.160') =>
  a.inject({ method: 'POST', url: '/api/v1/bug-reports', payload: body as object,
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip, ...(key ? { 'x-game-key': key } : {}) } })

let inserted: unknown[][] = []
beforeEach(() => {
  vi.clearAllMocks(); store.clear(); inserted = []
  process.env.BUG_REPORTS_ENABLED = 'true'
  process.env.BUG_REPORTS_KEY = KEY
  process.env.BUG_REPORTS_PREFIX = 'WL'
  q.mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (sql.includes('INSERT INTO bug_reports')) { inserted.push(params); return { rows: [] } }
    return { rows: [] }
  })
})
afterEach(() => { delete process.env.BUG_REPORTS_ENABLED; delete process.env.BUG_REPORTS_KEY; delete process.env.BUG_REPORTS_PREFIX; delete process.env.BUG_REPORTS_MAX_PER_DAY })

describe('la porte du jeu', () => {
  it('fermée par défaut : 404, rien n’est lu ni compté', async () => {
    delete process.env.BUG_REPORTS_ENABLED
    const a = await app()
    const r = await post(a, ok())
    expect(r.statusCode).toBe(404)
    expect(store.size).toBe(0)
    expect(inserted).toHaveLength(0)
  })

  it('ouverte mais sans clé assez longue : reste fermée', async () => {
    process.env.BUG_REPORTS_KEY = 'courte'
    expect(bugReportsEnabled()).toBe(false)
    const r = await post(await app(), ok(), 'courte')
    expect(r.statusCode).toBe(404)
  })

  it('un bon rapport : 201 et un numéro WL-XXXX ; rien qui identifie le joueur en base', async () => {
    const r = await post(await app(), ok({ contact: 'Ptitlou' }))
    expect(r.statusCode).toBe(201)
    expect(r.json().id).toMatch(/^WL-[2-9A-HJKMNP-Z]{4}$/)
    expect(inserted).toHaveLength(1)
    expect(JSON.stringify(inserted[0])).not.toContain('81.2.69.160')
  })

  it('mauvaise clé : 401 BUG_REPORT_BAD_KEY', async () => {
    const r = await post(await app(), ok(), 'mauvaise-cle-de-seize')
    expect(r.statusCode).toBe(401)
    expect(r.json().code).toBe('BUG_REPORT_BAD_KEY')
    const r2 = await post(await app(), ok(), null)
    expect(r2.statusCode).toBe(401)
  })

  it('champ invalide : 400 avec le champ à corriger', async () => {
    const r = await post(await app(), ok({ title: 'x' }))
    expect(r.statusCode).toBe(400)
    expect(r.json()).toMatchObject({ code: 'BUG_REPORT_INVALID', field: 'title' })
  })

  it('un symbole haineux dans la description : refusé par le filtre d’OctoGuard', async () => {
    const r = await post(await app(), ok({ description: 'Bonjour 卐 le jeu plante' }))
    expect(r.statusCode).toBe(400)
    expect(r.json()).toMatchObject({ code: 'BUG_REPORT_INVALID', field: 'description' })
  })

  it('JSON illisible : 400 BUG_REPORT_INVALID, pas une erreur 500', async () => {
    const a = await app()
    const r = await a.inject({ method: 'POST', url: '/api/v1/bug-reports', payload: '{pas du json',
      headers: { 'content-type': 'application/json', 'x-game-key': KEY } })
    expect(r.statusCode).toBe(400)
    expect(r.json().code).toBe('BUG_REPORT_INVALID')
  })

  it('plus de 3 Mo : 413 BUG_REPORT_TOO_LARGE', async () => {
    const r = await post(await app(), ok({ log: 'x'.repeat(3_400_000) }))
    expect(r.statusCode).toBe(413)
    expect(r.json().code).toBe('BUG_REPORT_TOO_LARGE')
  })

  it('le 11e envoi de l’heure : 429 avec Retry-After', async () => {
    const a = await app()
    for (let i = 0; i < 10; i++) expect((await post(a, ok())).statusCode).toBe(201)
    const r = await post(a, ok())
    expect(r.statusCode).toBe(429)
    expect(r.json().code).toBe('BUG_REPORT_RATE_LIMITED')
    expect(r.headers['retry-after']).toBe('1800')
    // Une autre connexion n'est pas touchée
    expect((await post(a, ok(), KEY, '89.160.20.112')).statusCode).toBe(201)
  })

  it('plafond global du jour : au-delà, 429 BUG_REPORT_DAILY_LIMIT, quelle que soit l’adresse', async () => {
    process.env.BUG_REPORTS_MAX_PER_DAY = '3'
    const a = await app()
    const ips = ['81.2.69.160', '89.160.20.112', '2.125.160.216', '216.160.83.56']
    for (let i = 0; i < 3; i++) expect((await post(a, ok(), KEY, ips[i])).statusCode).toBe(201)
    const r = await post(a, ok(), KEY, ips[3])
    expect(r.statusCode).toBe(429)
    expect(r.json().code).toBe('BUG_REPORT_DAILY_LIMIT')
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(0)
    expect(Number(r.headers['retry-after'])).toBeLessThanOrEqual(86400)
    expect(inserted.length).toBe(3)
  })

  it('plafond global : un rapport refusé (mauvaise clé, invalide) ne le consomme pas', async () => {
    process.env.BUG_REPORTS_MAX_PER_DAY = '1'
    const a = await app()
    expect((await post(a, ok(), 'mauvaise-cle')).statusCode).toBe(401)
    expect((await post(a, ok({ title: '' }))).statusCode).toBe(400)
    expect((await post(a, ok())).statusCode).toBe(201)
    expect((await post(a, ok(), KEY, '89.160.20.112')).json().code).toBe('BUG_REPORT_DAILY_LIMIT')
  })

  it('maxPerDay : 200 par défaut, une valeur absurde ne lève pas le plafond', () => {
    expect(maxPerDay(undefined)).toBe(200)
    expect(maxPerDay('')).toBe(200)
    expect(maxPerDay('0')).toBe(200)
    expect(maxPerDay('-5')).toBe(200)
    expect(maxPerDay('abc')).toBe(200)
    expect(maxPerDay('50')).toBe(50)
  })

  it('secondsToUtcMidnight : le temps jusqu’à minuit UTC', () => {
    expect(secondsToUtcMidnight(new Date('2026-12-17T23:59:30Z'))).toBe(30)
    expect(secondsToUtcMidnight(new Date('2026-12-17T00:00:00Z'))).toBe(86400)
    expect(secondsToUtcMidnight(new Date('2026-12-17T12:00:00.500Z'))).toBe(43200)
  })

  it('la capture est ré-encodée en JPEG, sans ses métadonnées', async () => {
    const png = await sharp({ create: { width: 64, height: 32, channels: 3, background: '#7a3' } })
      .png().withMetadata({ exif: { IFD0: { Artist: 'Kevin', Copyright: 'secret' } } }).toBuffer()
    const r = await post(await app(), ok({ screenshot: { type: 'image/png', data: png.toString('base64') } }))
    expect(r.statusCode).toBe(201)
    const [shot, type] = [inserted[0][11] as Buffer, inserted[0][12]]
    expect(type).toBe('image/jpeg')
    expect(sniffImage(shot)).toBe('image/jpeg')
    const meta = await sharp(shot).metadata()
    expect(meta.exif).toBeUndefined()
    expect(meta.width).toBe(64)
  })

  it('un numéro déjà pris : on en tire un autre', async () => {
    let first = true
    q.mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('INSERT INTO bug_reports')) {
        if (first) { first = false; throw Object.assign(new Error('dup'), { code: '23505' }) }
        inserted.push(params)
      }
      return { rows: [] }
    })
    const r = await post(await app(), ok())
    expect(r.statusCode).toBe(201)
    expect(inserted).toHaveLength(1)
  })
})

// ── Où en est mon rapport ? (tâche 63) ──────────────────────────────────────

const status = (a: Awaited<ReturnType<typeof app>>, code: string, key: string | null = KEY, ip = '81.2.69.160') =>
  a.inject({ method: 'GET', url: `/api/v1/bug-reports/${encodeURIComponent(code)}`,
    headers: { 'cf-connecting-ip': ip, ...(key ? { 'x-game-key': key } : {}) } })

type Row = { code: string; status: string; fixed_in: string | null; o_status: string | null; o_fixed_in: string | null; title?: string }
function rows(found: Row[]) {
  q.mockImplementation(async (sql: string, params: unknown[] = []) =>
    sql.includes('FROM bug_reports r') ? { rows: found.filter(f => f.code === params[0]) } : { rows: [] })
}

describe('le statut d’un rapport pour le joueur', () => {
  it('le numéro : minuscules acceptées, tout le reste refusé sans requête', () => {
    expect(parseCode(' wl-7k3f ')).toBe('WL-7K3F')
    expect(parseCode('WL-7K3O')).toBeNull()        // O n'existe pas dans l'alphabet
    expect(parseCode("WL-7K3F' OR 1=1")).toBeNull()
    expect(parseCode('7K3F')).toBeNull()
    expect(parseCode(42)).toBeNull()
  })

  it('fermée par défaut : 404', async () => {
    delete process.env.BUG_REPORTS_ENABLED
    const r = await status(await app(), 'WL-7K3F')
    expect(r.statusCode).toBe(404)
    expect(q).not.toHaveBeenCalled()
  })

  it('sans la clé du jeu : 401, la base n’est pas lue', async () => {
    const r = await status(await app(), 'WL-7K3F', 'mauvaise-cle-de-seize')
    expect(r.statusCode).toBe(401)
    expect(q).not.toHaveBeenCalled()
  })

  it('corrigé : l’état et le build du correctif, rien d’autre', async () => {
    rows([{ code: 'WL-7K3F', status: 'fixed', fixed_in: 'Build 011', o_status: null, o_fixed_in: null, title: 'secret' }])
    const r = await status(await app(), 'wl-7k3f')
    expect(r.statusCode).toBe(200)
    expect(r.json()).toEqual({ id: 'WL-7K3F', status: 'fixed', fixed_in: 'Build 011' })
    expect(r.headers['cache-control']).toBe('no-store')
  })

  it('vu : pas de build de correctif', async () => {
    rows([{ code: 'WL-7K3F', status: 'seen', fixed_in: null, o_status: null, o_fixed_in: null }])
    expect((await status(await app(), 'WL-7K3F')).json()).toEqual({ id: 'WL-7K3F', status: 'seen', fixed_in: null })
  })

  it('un doublon suit son rapport d’origine', async () => {
    rows([{ code: 'WL-AAAA', status: 'duplicate', fixed_in: null, o_status: 'fixed', o_fixed_in: 'Build 012' },
          { code: 'WL-BBBB', status: 'duplicate', fixed_in: null, o_status: 'seen', o_fixed_in: null }])
    expect((await status(await app(), 'WL-AAAA')).json()).toEqual({ id: 'WL-AAAA', status: 'duplicate', original_status: 'fixed', fixed_in: 'Build 012' })
    expect((await status(await app(), 'WL-BBBB')).json()).toEqual({ id: 'WL-BBBB', status: 'duplicate', original_status: 'seen', fixed_in: null })
  })

  it('inconnu, supprimé ou mal formé : 404 BUG_REPORT_NOT_FOUND', async () => {
    rows([])
    const r = await status(await app(), 'WL-7K3F')
    expect(r.statusCode).toBe(404)
    expect(r.json().code).toBe('BUG_REPORT_NOT_FOUND')
    const bad = await status(await app(), 'n-importe-quoi')
    expect(bad.statusCode).toBe(404)
  })

  it('la 61e demande de l’heure : 429 avec Retry-After, compteur séparé des envois', async () => {
    rows([{ code: 'WL-7K3F', status: 'new', fixed_in: null, o_status: null, o_fixed_in: null }])
    const a = await app()
    for (let i = 0; i < 60; i++) expect((await status(a, 'WL-7K3F', KEY, '89.160.20.112')).statusCode).toBe(200)
    const r = await status(a, 'WL-7K3F', KEY, '89.160.20.112')
    expect(r.statusCode).toBe(429)
    expect(r.headers['retry-after']).toBe('1800')
    expect([...store.keys()].some(k => k.startsWith('bugreports:ip:'))).toBe(false)
  })
})
