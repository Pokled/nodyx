/**
 * Les réglages du module Créations (lot C1, SPECS/NODYX_CREATIONS_CDC.md § 4).
 *
 * Ce que les membres peuvent présenter, les outils proposés, ce qu'ils peuvent chercher et
 * les champs en plus : tout est un réglage de l'instance, rien n'est écrit en dur pour le jeu
 * vidéo. Les textes viennent de l'admin (c'est le contenu de SA communauté) ; les points de
 * départ traduits vivent côté frontend (lot C4), le cœur ne fait que valider.
 *
 * Deux portes :
 *  - validateConfig : pour la route admin. Refuse avec un code précis (rien n'est corrigé en
 *    silence : l'admin doit savoir pourquoi son réglage n'est pas pris).
 *  - normalizeConfig : pour la lecture. Ne lève jamais ; ce qui est abîmé est écarté. Une
 *    valeur posée à la main en base ne peut pas casser le formulaire des membres.
 */

export const CONFIG_KEY = 'creations_config'

/** Icônes permises (liste fermée : le frontend les dessine, jamais un SVG fourni par l'admin). */
export const TYPE_ICONS = ['manette', 'cube', 'note', 'cle', 'etincelle', 'camera', 'pinceau', 'livre', 'micro', 'film', 'code', 'globe'] as const
export type TypeIcon = typeof TYPE_ICONS[number]

export const LIMITS = {
  types: 12, typeName: 40, typeShort: 24,
  quickTools: 4, tools: 200, toolName: 40,
  families: 6, familyName: 40, familyItems: 20, needName: 40,
  fields: 8, fieldName: 40, fieldOptions: 30, optionName: 40,
  perMemberMin: 1, perMemberMax: 100, perMemberDefault: 20,
} as const

const KEY_RE = /^[a-z0-9][a-z0-9-]{0,23}$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** `short` : le nom court des filtres de la page des créations (« Jeux ») ; vide = le nom complet (« Un jeu »). */
export interface CreationType { key: string; name: string; short: string; icon: TypeIcon; needs_tool: boolean; enabled: boolean }
export interface NeedFamily { name: string; items: string[]; terms: boolean }
export interface ExtraField { id: string; name: string; multi: boolean; options: string[]; types: string[]; allow_add: boolean }
export interface CreationsConfig {
  types: CreationType[]
  tools: { quick: string[]; all: string[]; free: boolean }
  needs: { families: NeedFamily[]; other: boolean }
  fields: ExtraField[]
  /** La catégorie du forum où naissent les sujets liés (lot C2). Vide : pas encore choisie. */
  thread_category: string
  max_per_member: number
}

export const EMPTY_CONFIG: CreationsConfig = {
  types: [], tools: { quick: [], all: [], free: true }, needs: { families: [], other: false },
  fields: [], thread_category: '', max_per_member: LIMITS.perMemberDefault,
}

export class ConfigError extends Error {
  constructor(public code: string, public detail: string) { super(detail) }
}

// ── Petits outils ─────────────────────────────────────────────────────────────

/** Un libellé propre : texte, espaces resserrés, sans caractère de contrôle ni balise. */
export function cleanLabel(v: unknown, max: number): string {
  if (typeof v !== 'string') return ''
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim()
  return s.length > max ? '' : s
}
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const asObject = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
/** Liste de libellés sans doublon (comparés sans tenir compte de la casse). */
function labels(v: unknown, max: number, each: number): string[] {
  const seen = new Set<string>(); const out: string[] = []
  for (const x of asArray(v)) {
    const s = cleanLabel(x, each)
    if (!s || seen.has(s.toLowerCase())) continue
    seen.add(s.toLowerCase()); out.push(s)
    if (out.length >= max) break
  }
  return out
}

// ── Lecture tolérante ─────────────────────────────────────────────────────────

export function normalizeConfig(raw: unknown): CreationsConfig {
  const r = asObject(raw)
  const keys = new Set<string>()
  const types: CreationType[] = []
  for (const t of asArray(r.types).map(asObject)) {
    const key = typeof t.key === 'string' ? t.key : ''
    const name = cleanLabel(t.name, LIMITS.typeName)
    if (!KEY_RE.test(key) || keys.has(key) || !name) continue
    keys.add(key)
    types.push({ key, name, short: cleanLabel(t.short, LIMITS.typeShort), icon: (TYPE_ICONS as readonly string[]).includes(t.icon as string) ? t.icon as TypeIcon : 'globe', needs_tool: t.needs_tool === true, enabled: t.enabled !== false })
    if (types.length >= LIMITS.types) break
  }
  const tools = asObject(r.tools)
  const needs = asObject(r.needs)
  const families: NeedFamily[] = []
  for (const f of asArray(needs.families).map(asObject)) {
    const name = cleanLabel(f.name, LIMITS.familyName)
    const items = labels(f.items, LIMITS.familyItems, LIMITS.needName)
    if (!name || !items.length) continue
    families.push({ name, items, terms: f.terms === true })
    if (families.length >= LIMITS.families) break
  }
  const ids = new Set<string>()
  const fields: ExtraField[] = []
  for (const f of asArray(r.fields).map(asObject)) {
    const id = typeof f.id === 'string' ? f.id : ''
    const name = cleanLabel(f.name, LIMITS.fieldName)
    const options = labels(f.options, LIMITS.fieldOptions, LIMITS.optionName)
    if (!KEY_RE.test(id) || ids.has(id) || !name) continue
    const forTypes = [...new Set(asArray(f.types).filter((k): k is string => typeof k === 'string' && keys.has(k)))]
    if (!forTypes.length || (!options.length && f.allow_add !== true)) continue
    ids.add(id)
    fields.push({ id, name, multi: f.multi === true, options, types: forTypes, allow_add: f.allow_add === true })
    if (fields.length >= LIMITS.fields) break
  }
  const per = Math.floor(Number(r.max_per_member))
  return {
    types,
    tools: { quick: labels(tools.quick, LIMITS.quickTools, LIMITS.toolName), all: labels(tools.all, LIMITS.tools, LIMITS.toolName), free: tools.free !== false },
    needs: { families, other: needs.other === true },
    fields,
    thread_category: typeof r.thread_category === 'string' && UUID_RE.test(r.thread_category) ? r.thread_category : '',
    max_per_member: Number.isFinite(per) && per >= LIMITS.perMemberMin ? Math.min(LIMITS.perMemberMax, per) : LIMITS.perMemberDefault,
  }
}

/** Lit la valeur enregistrée (texte JSON) ; abîmée ou absente : réglage vide. */
export function parseStoredConfig(value: string | null | undefined): CreationsConfig {
  if (!value) return { ...EMPTY_CONFIG }
  try { return normalizeConfig(JSON.parse(value)) } catch { return { ...EMPTY_CONFIG } }
}

// ── Validation stricte (route admin) ──────────────────────────────────────────

/**
 * Le réglage envoyé par l'admin, ou une ConfigError avec un code stable et le chemin fautif.
 * Règle : ce qui passe ici ressort IDENTIQUE de normalizeConfig (aucune perte silencieuse).
 */
export function validateConfig(raw: unknown): CreationsConfig {
  const r = asObject(raw)
  const fail = (code: string, where: string): never => { throw new ConfigError(code, where) }
  const list = (v: unknown, where: string, max: number): unknown[] => {
    if (v === undefined) return []
    if (!Array.isArray(v)) fail('CREATIONS_CONFIG_INVALID', where)
    if ((v as unknown[]).length > max) fail('CREATIONS_CONFIG_TOO_MANY', where)
    return v as unknown[]
  }
  const label = (v: unknown, max: number, where: string): string => {
    const s = cleanLabel(v, max)
    if (!s) fail(typeof v === 'string' && v.trim().length > max ? 'CREATIONS_CONFIG_TOO_LONG' : 'CREATIONS_CONFIG_EMPTY_LABEL', where)
    return s
  }
  const uniqueLabels = (v: unknown, max: number, each: number, where: string): string[] => {
    const out = list(v, where, max).map((x, i) => label(x, each, `${where}[${i}]`))
    if (new Set(out.map(s => s.toLowerCase())).size !== out.length) fail('CREATIONS_CONFIG_DUPLICATE', where)
    return out
  }

  const keys = new Set<string>()
  const types = list(r.types, 'types', LIMITS.types).map((x, i) => {
    const t = asObject(x)
    if (typeof t.key !== 'string' || !KEY_RE.test(t.key)) fail('CREATIONS_CONFIG_BAD_KEY', `types[${i}].key`)
    if (keys.has(t.key as string)) fail('CREATIONS_CONFIG_DUPLICATE', `types[${i}].key`)
    keys.add(t.key as string)
    if (!(TYPE_ICONS as readonly string[]).includes(t.icon as string)) fail('CREATIONS_CONFIG_BAD_ICON', `types[${i}].icon`)
    let short = ''
    if (t.short !== undefined && t.short !== '') {
      short = cleanLabel(t.short, LIMITS.typeShort)
      if (!short) fail(typeof t.short === 'string' && t.short.trim().length > LIMITS.typeShort ? 'CREATIONS_CONFIG_TOO_LONG' : 'CREATIONS_CONFIG_EMPTY_LABEL', `types[${i}].short`)
    }
    return { key: t.key as string, name: label(t.name, LIMITS.typeName, `types[${i}].name`), short, icon: t.icon as TypeIcon, needs_tool: t.needs_tool === true, enabled: t.enabled !== false }
  })
  const tools = asObject(r.tools)
  const needs = asObject(r.needs)
  const families = list(needs.families, 'needs.families', LIMITS.families).map((x, i) => {
    const f = asObject(x)
    const items = uniqueLabels(f.items, LIMITS.familyItems, LIMITS.needName, `needs.families[${i}].items`)
    if (!items.length) fail('CREATIONS_CONFIG_EMPTY_LIST', `needs.families[${i}].items`)
    return { name: label(f.name, LIMITS.familyName, `needs.families[${i}].name`), items, terms: f.terms === true }
  })
  const ids = new Set<string>()
  const fields = list(r.fields, 'fields', LIMITS.fields).map((x, i) => {
    const f = asObject(x)
    if (typeof f.id !== 'string' || !KEY_RE.test(f.id)) fail('CREATIONS_CONFIG_BAD_KEY', `fields[${i}].id`)
    if (ids.has(f.id as string)) fail('CREATIONS_CONFIG_DUPLICATE', `fields[${i}].id`)
    ids.add(f.id as string)
    const options = uniqueLabels(f.options, LIMITS.fieldOptions, LIMITS.optionName, `fields[${i}].options`)
    const forTypes = list(f.types, `fields[${i}].types`, LIMITS.types)
    if (!forTypes.length) fail('CREATIONS_CONFIG_EMPTY_LIST', `fields[${i}].types`)
    for (const k of forTypes) if (typeof k !== 'string' || !keys.has(k)) fail('CREATIONS_CONFIG_UNKNOWN_TYPE', `fields[${i}].types`)
    if (new Set(forTypes).size !== forTypes.length) fail('CREATIONS_CONFIG_DUPLICATE', `fields[${i}].types`)
    if (!options.length && f.allow_add !== true) fail('CREATIONS_CONFIG_EMPTY_LIST', `fields[${i}].options`)
    return { id: f.id as string, name: label(f.name, LIMITS.fieldName, `fields[${i}].name`), multi: f.multi === true, options, types: forTypes as string[], allow_add: f.allow_add === true }
  })
  let thread_category = ''
  if (r.thread_category !== undefined && r.thread_category !== '' && r.thread_category !== null) {
    if (typeof r.thread_category !== 'string' || !UUID_RE.test(r.thread_category)) fail('CREATIONS_CONFIG_BAD_CATEGORY', 'thread_category')
    thread_category = r.thread_category as string
  }
  let max_per_member: number = LIMITS.perMemberDefault
  if (r.max_per_member !== undefined) {
    const n = r.max_per_member
    if (typeof n !== 'number' || !Number.isInteger(n) || n < LIMITS.perMemberMin || n > LIMITS.perMemberMax) fail('CREATIONS_CONFIG_BAD_NUMBER', 'max_per_member')
    max_per_member = n as number
  }
  return {
    types,
    tools: { quick: uniqueLabels(tools.quick, LIMITS.quickTools, LIMITS.toolName, 'tools.quick'), all: uniqueLabels(tools.all, LIMITS.tools, LIMITS.toolName, 'tools.all'), free: tools.free !== false },
    needs: { families, other: needs.other === true },
    fields,
    thread_category,
    max_per_member,
  }
}

/** Ce que voit le formulaire d'un membre : les types allumés seulement, et les champs qui les concernent. */
export function publicConfig(c: CreationsConfig): Omit<CreationsConfig, 'thread_category' | 'max_per_member'> {
  const on = c.types.filter(t => t.enabled)
  const keys = new Set(on.map(t => t.key))
  return {
    types: on,
    tools: c.tools,
    needs: c.needs,
    fields: c.fields.map(f => ({ ...f, types: f.types.filter(k => keys.has(k)) })).filter(f => f.types.length),
  }
}
