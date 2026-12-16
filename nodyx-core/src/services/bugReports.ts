/**
 * Rapports de bug envoyés par un jeu : la lecture du corps reçu.
 *
 * Contrat v1.1 (dépôt wildlands-nodyx, messages 2026-12-16-1 et 3) :
 *  - un texte vide compte comme absent, un nombre à 0 comme inconnu
 *    (JsonUtility de Unity écrit toujours tous les champs) ;
 *  - les champs inconnus sont ignorés, jamais refusés ;
 *  - ce que le JOUEUR écrit est refusé s'il dépasse (le jeu montre le champ) ;
 *    ce que le JEU remplit tout seul (config, scène…) est rogné, pour qu'un nom
 *    de carte graphique trop long ne fasse jamais perdre un rapport.
 * Fonctions pures : pas de base, pas de réseau. Testées dans tests/bug-reports.test.ts.
 */

export const CATEGORIES = ['crash', 'graphics', 'sound', 'performance', 'gameplay', 'text', 'other'] as const
export const FREQUENCIES = ['always', 'sometimes', 'once'] as const
export const STATUSES = ['new', 'seen', 'fixed', 'duplicate'] as const
export type BugCategory = typeof CATEGORIES[number]
export type BugFrequency = typeof FREQUENCIES[number]
export type BugStatus = typeof STATUSES[number]

export const LOG_MAX = 65_536
export const SHOT_MAX_BYTES = 2 * 1024 * 1024

export interface ParsedShot { type: 'image/jpeg' | 'image/png'; bytes: Buffer }
export interface ParsedBugReport {
  category: BugCategory
  frequency: BugFrequency
  title: string
  description: string
  steps: string | null
  contact: string | null
  game_version: string
  game: Record<string, string | number>
  system: Record<string, string | number>
  log: string | null
  screenshot: ParsedShot | null
}
export type ParseResult =
  | { ok: true; value: ParsedBugReport }
  | { ok: false; field: string; error: string }

// Les caractères de contrôle, sauf la tabulation et les retours à la ligne
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g
// eslint-disable-next-line no-control-regex
const CONTROL_ONE_LINE = /[\u0000-\u001F\u007F]/g

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
}

/** Un texte, ou null s'il est vide. Une ligne : les sauts de ligne deviennent des espaces. */
export function text(v: unknown, oneLine = false): string | null {
  if (typeof v !== 'string') return null
  const s = (oneLine ? v.replace(CONTROL_ONE_LINE, ' ').replace(/\s+/g, ' ') : v.replace(/\r\n?/g, '\n').replace(CONTROL, '')).trim()
  return s.length ? s : null
}

/** Ce que remplit le jeu : rogné à la limite au lieu d'être refusé. */
function gameText(v: unknown, max: number): string | null {
  const s = text(v, true)
  return s === null ? null : s.slice(0, max)
}

/** Un entier positif, ou null (0, négatif, pas un nombre : inconnu). */
export function posInt(v: unknown, max: number): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null
  const n = Math.floor(v)
  if (n <= 0) return null
  return Math.min(n, max)
}

// v1.1 : build, scene, hero, mode, playtime_s, wave.
// v1.2 (message PC 2026-12-16-6) : place, players, ping_ms, level, hp, contract,
// enemies, fps, fps_low, position, seed, uptime_s, mem_mb.
const GAME_TEXT: Array<[string, number]> = [
  ['build', 64], ['scene', 80], ['hero', 60], ['mode', 40],
  ['place', 80], ['hp', 32], ['contract', 16], ['position', 64],
]
const GAME_INT: Array<[string, number]> = [
  ['playtime_s', 10_000_000], ['wave', 100_000],
  ['players', 16], ['ping_ms', 100_000], ['level', 100_000], ['enemies', 1_000_000],
  ['fps', 10_000], ['fps_low', 10_000], ['uptime_s', 1_000_000_000], ['mem_mb', 16_777_216],
]
const SYSTEM_TEXT: Array<[string, number]> = [
  ['os', 128], ['cpu', 128], ['gpu', 128], ['gpu_vendor', 128], ['gpu_api', 128],
  ['resolution', 32], ['fullscreen', 32], ['quality', 32], ['language', 32],
]
const SYSTEM_INT: Array<[string, number]> = [['cpu_cores', 4096], ['ram_mb', 16_777_216], ['vram_mb', 16_777_216], ['refresh_hz', 1000]]

function pick(src: Record<string, unknown>, texts: Array<[string, number]>, ints: Array<[string, number]>): Record<string, string | number> {
  const out: Record<string, string | number> = {}
  for (const [k, max] of texts) { const v = gameText(src[k], max); if (v !== null) out[k] = v }
  for (const [k, max] of ints) { const v = posInt(src[k], max); if (v !== null) out[k] = v }
  return out
}

/** La graine d'une carte : un entier qui peut être négatif (Random de Unity) ; 0 = inconnue. */
export function seedInt(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v === 0) return null
  return v
}

/** La fin du journal : on garde les DERNIÈRES lignes, c'est là qu'est l'erreur. */
export function logTail(v: unknown): string | null {
  const s = text(v)
  if (s === null) return null
  return s.length > LOG_MAX ? s.slice(s.length - LOG_MAX) : s
}

/** Les premiers octets d'une image : on ne croit pas le type annoncé sur parole. */
export function sniffImage(b: Buffer): 'image/jpeg' | 'image/png' | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  return null
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

function shot(v: unknown): { ok: true; value: ParsedShot | null } | { ok: false; error: string } {
  const o = obj(v)
  const data = typeof o.data === 'string' ? o.data.replace(/\s+/g, '') : ''
  if (!data) return { ok: true, value: null }
  // 2 Mo d'image = environ 2,8 Mo de base64 : au-delà, inutile de décoder
  if (data.length > Math.ceil(SHOT_MAX_BYTES / 3) * 4 + 4) return { ok: false, error: 'Screenshot larger than 2 MB' }
  if (!BASE64.test(data)) return { ok: false, error: 'Screenshot is not valid base64' }
  const bytes = Buffer.from(data, 'base64')
  if (bytes.length > SHOT_MAX_BYTES) return { ok: false, error: 'Screenshot larger than 2 MB' }
  const type = sniffImage(bytes)
  if (!type) return { ok: false, error: 'Screenshot must be a JPEG or PNG image' }
  return { ok: true, value: { type, bytes } }
}

function bad(field: string, error: string): ParseResult { return { ok: false, field, error } }

export function parseBugReport(raw: unknown): ParseResult {
  const b = obj(raw)

  const category = typeof b.category === 'string' ? b.category : ''
  if (!(CATEGORIES as readonly string[]).includes(category)) return bad('category', `category must be one of: ${CATEGORIES.join(', ')}`)
  const frequency = typeof b.frequency === 'string' ? b.frequency : ''
  if (!(FREQUENCIES as readonly string[]).includes(frequency)) return bad('frequency', `frequency must be one of: ${FREQUENCIES.join(', ')}`)

  const title = text(b.title, true)
  if (!title || title.length < 3) return bad('title', 'title must be at least 3 characters')
  if (title.length > 120) return bad('title', 'title must be at most 120 characters')

  const description = text(b.description)
  if (!description || description.length < 10) return bad('description', 'description must be at least 10 characters')
  if (description.length > 4000) return bad('description', 'description must be at most 4000 characters')

  const steps = text(b.steps)
  if (steps && steps.length > 4000) return bad('steps', 'steps must be at most 4000 characters')
  const contact = text(b.contact, true)
  if (contact && contact.length > 60) return bad('contact', 'contact must be at most 60 characters')

  const g = obj(b.game)
  const version = text(g.version, true)
  if (!version) return bad('game.version', 'game.version is required')
  if (version.length > 32) return bad('game.version', 'game.version must be at most 32 characters')

  const s = shot(b.screenshot)
  if (!s.ok) return bad('screenshot', s.error)

  return {
    ok: true,
    value: {
      category: category as BugCategory,
      frequency: frequency as BugFrequency,
      title, description, steps, contact,
      game_version: version,
      game: (() => { const o = pick(g, GAME_TEXT, GAME_INT); const sd = seedInt(g.seed); if (sd !== null) o.seed = sd; return o })(),
      system: pick(obj(b.system), SYSTEM_TEXT, SYSTEM_INT),
      log: logTail(b.log),
      screenshot: s.value,
    },
  }
}

// Le numéro montré au joueur : un préfixe de l'instance et 4 signes sans
// ambiguïté (ni 0/O, ni 1/I/L). 31^4 = 923 521 numéros par préfixe.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'

export function codePrefix(env: string | undefined): string {
  const p = (env ?? '').trim().toUpperCase()
  return /^[A-Z]{2,5}$/.test(p) ? p : 'BUG'
}

/**
 * Un numéro de rapport tel que le jeu le renvoie (« wl-7k3f » accepté), ou null
 * s'il ne peut pas en être un. Sert à refuser tôt, sans requête en base.
 */
export function parseCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const c = raw.trim().toUpperCase()
  return /^[A-Z]{2,5}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/.test(c) ? c : null
}

export function newCode(prefix: string, random: (n: number) => number): string {
  let s = ''
  for (let i = 0; i < 4; i++) s += ALPHABET[random(ALPHABET.length)]
  return `${prefix}-${s}`
}

/** Une recherche LIKE sans jokers fournis par l'utilisateur. */
export function likeEscape(q: string): string {
  return q.replace(/[\\%_]/g, (c) => '\\' + c)
}
