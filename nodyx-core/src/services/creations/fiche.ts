/**
 * Une fiche création, vérifiée champ par champ (lot C1, SPECS/NODYX_CREATIONS_CDC.md § 3.1 et § 7).
 *
 * validateDraft : ce que le membre envoie, confronté aux réglages de l'instance. Renvoie les
 * valeurs propres à enregistrer, ou une FicheError (code stable + champ fautif). Rien n'est
 * corrigé en silence : un lien refusé est dit, pas jeté.
 *
 * Règles de sûreté :
 *  - liens : https seulement, sans identifiants dans l'adresse, sans raccourcisseur (on doit
 *    voir où l'on va), 500 caractères au plus ;
 *  - images : un fichier de la médiathèque de l'instance (/uploads/...), jamais un site tiers
 *    (aucune image extérieure ne trace les visiteurs) ;
 *  - libellés : texte simple, sans balise ni caractère de contrôle (cleanLabel).
 */

import { cleanLabel, type CreationsConfig } from './config'

export const STATUSES = ['idea', 'dev', 'demo', 'released'] as const
export type CreationStatus = typeof STATUSES[number]
export const TERMS = ['volunteer', 'revenue_share', 'paid'] as const
export type CreationTerms = typeof TERMS[number]

export const FICHE_LIMITS = {
  title: 80, pitch: 160, tool: 40, studio: 60, needOther: 80,
  screenshots: 8, links: 8, linkName: 40, url: 500, upload: 300,
  extraValues: 10, extraValue: 40,
} as const

/** Raccourcisseurs d'adresses : la destination est cachée, on les refuse (charte : « jamais de lien raccourci »). */
export const SHORTENERS = new Set([
  'bit.ly', 'bitly.com', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd', 'buff.ly', 'rebrand.ly',
  'cutt.ly', 'shorturl.at', 'rb.gy', 'tiny.cc', 'lnkd.in', 's.id', 't.ly', 'v.gd', 'bl.ink', 'shorte.st',
  'adf.ly', 'ouo.io', 'tr.im', 'clck.ru', 'qr.ae', 'urlz.fr', 'kutt.it', 'short.io', 'tiny.one',
])

export class FicheError extends Error {
  constructor(public code: string, public field: string) { super(`${code}: ${field}`) }
}

/** Une adresse https sûre, ou une FicheError. Vide = rien (champ facultatif). */
export function safeHttpsUrl(v: unknown, field: string): string {
  if (v === undefined || v === null || v === '') return ''
  if (typeof v !== 'string') throw new FicheError('CREATION_BAD_LINK', field)
  const s = v.trim()
  if (!s) return ''
  if (s.length > FICHE_LIMITS.url) throw new FicheError('CREATION_LINK_TOO_LONG', field)
  let u: URL
  try { u = new URL(s) } catch { throw new FicheError('CREATION_BAD_LINK', field) }
  if (u.protocol !== 'https:') throw new FicheError('CREATION_LINK_NOT_HTTPS', field)
  if (u.username || u.password) throw new FicheError('CREATION_BAD_LINK', field)
  const host = u.hostname.toLowerCase().replace(/^www\./, '')
  if (!host.includes('.') || host.endsWith('.')) throw new FicheError('CREATION_BAD_LINK', field)
  if (SHORTENERS.has(host)) throw new FicheError('CREATION_LINK_SHORTENER', field)
  return u.toString()
}

/** Le lien Steam s'affiche « Ajouter à ta liste de souhaits Steam » : il doit mener à Steam. */
export function steamUrl(v: unknown): string {
  const u = safeHttpsUrl(v, 'steam_url')
  if (!u) return ''
  const host = new URL(u).hostname.toLowerCase()
  if (host !== 'store.steampowered.com' && host !== 'steamcommunity.com') throw new FicheError('CREATION_NOT_STEAM', 'steam_url')
  return u
}

const UPLOAD_RE = /^\/uploads\/[A-Za-z0-9][A-Za-z0-9_.\-/]*$/
/** Un fichier de la médiathèque (/uploads/...), ou une FicheError. Vide = rien. */
export function safeUpload(v: unknown, field: string): string {
  if (v === undefined || v === null || v === '') return ''
  if (typeof v !== 'string') throw new FicheError('CREATION_BAD_IMAGE', field)
  const s = v.trim()
  if (s.length > FICHE_LIMITS.upload || !UPLOAD_RE.test(s) || s.includes('..') || s.includes('//')) {
    throw new FicheError('CREATION_BAD_IMAGE', field)
  }
  return s
}

export interface DraftValues {
  type_key: string; type_label: string; title: string; pitch: string; status: CreationStatus
  tool: string; studio: string
  cover_url: string; screenshots: string[]; video_url: string
  try_url: string; steam_url: string; channel_url: string; links: { name: string; url: string }[]
  needs: string[]; need_other: string; terms: '' | CreationTerms
  extra: Record<string, { name: string; values: string[] }>
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})

/** Un texte facultatif borné : trop long = refusé (jamais tronqué en silence). */
function text(v: unknown, max: number, field: string, required = false): string {
  if (v === undefined || v === null) { if (required) throw new FicheError('CREATION_REQUIRED', field); return '' }
  if (typeof v !== 'string') throw new FicheError('CREATION_BAD_VALUE', field)
  const raw = v.replace(/\s+/g, ' ').trim()
  if (raw.length > max) throw new FicheError('CREATION_TOO_LONG', field)
  const s = cleanLabel(raw, max)
  if (required && !s) throw new FicheError('CREATION_REQUIRED', field)
  return s
}

/**
 * La fiche telle que le membre l'envoie, confrontée aux réglages. `type_key` et `title` sont
 * obligatoires dès le premier enregistrement (étape 1 du formulaire) ; tout le reste est
 * facultatif pour un brouillon (ce que la publication exige se vérifie au lot C2).
 */
export function validateDraft(raw: unknown, config: CreationsConfig): DraftValues {
  const r = obj(raw)
  const typeKey = typeof r.type_key === 'string' ? r.type_key : ''
  if (!typeKey) throw new FicheError('CREATION_REQUIRED', 'type_key')
  const type = config.types.find(t => t.key === typeKey && t.enabled)
  if (!type) throw new FicheError('CREATION_UNKNOWN_TYPE', 'type_key')

  const status = r.status === undefined ? 'idea' : r.status
  if (!(STATUSES as readonly unknown[]).includes(status)) throw new FicheError('CREATION_BAD_VALUE', 'status')

  // L'outil n'a de sens que pour un type qui le demande ; hors liste, seulement si l'admin le permet
  let tool = text(r.tool, FICHE_LIMITS.tool, 'tool')
  if (!type.needs_tool) tool = ''
  else if (tool && !config.tools.free) {
    const known = [...config.tools.quick, ...config.tools.all].find(t => t.toLowerCase() === tool.toLowerCase())
    if (!known) throw new FicheError('CREATION_UNKNOWN_TOOL', 'tool')
    tool = known
  }

  const shots = r.screenshots === undefined ? [] : r.screenshots
  if (!Array.isArray(shots)) throw new FicheError('CREATION_BAD_VALUE', 'screenshots')
  if (shots.length > FICHE_LIMITS.screenshots) throw new FicheError('CREATION_TOO_MANY', 'screenshots')
  const screenshots = shots.map((s, i) => safeUpload(s, `screenshots[${i}]`)).filter(Boolean)

  const rawLinks = r.links === undefined ? [] : r.links
  if (!Array.isArray(rawLinks)) throw new FicheError('CREATION_BAD_VALUE', 'links')
  if (rawLinks.length > FICHE_LIMITS.links) throw new FicheError('CREATION_TOO_MANY', 'links')
  const links = rawLinks.map((l, i) => {
    const o = obj(l)
    const url = safeHttpsUrl(o.url, `links[${i}].url`)
    if (!url) throw new FicheError('CREATION_REQUIRED', `links[${i}].url`)
    return { name: text(o.name, FICHE_LIMITS.linkName, `links[${i}].name`, true), url }
  })

  // Besoins : un libellé d'une famille du réglage. Les conditions sont obligatoires dès qu'un
  // besoin d'une famille « avec conditions » est coché (charte : personne ne doit découvrir
  // après coup qu'il travaillait gratuitement).
  const rawNeeds = r.needs === undefined ? [] : r.needs
  if (!Array.isArray(rawNeeds)) throw new FicheError('CREATION_BAD_VALUE', 'needs')
  const needs: string[] = []
  let needsTerms = false
  for (const n of rawNeeds) {
    const fam = config.needs.families.find(f => f.items.includes(n as string))
    if (typeof n !== 'string' || !fam) throw new FicheError('CREATION_UNKNOWN_NEED', 'needs')
    if (!needs.includes(n)) needs.push(n)
    if (fam.terms) needsTerms = true
  }
  const need_other = config.needs.other ? text(r.need_other, FICHE_LIMITS.needOther, 'need_other') : ''
  const terms = r.terms === undefined || r.terms === '' ? '' : r.terms
  if (terms !== '' && !(TERMS as readonly unknown[]).includes(terms)) throw new FicheError('CREATION_BAD_VALUE', 'terms')
  if (needsTerms && !terms) throw new FicheError('CREATION_TERMS_REQUIRED', 'terms')

  // Champs en plus : seulement ceux qui concernent ce type ; une valeur hors liste seulement si
  // l'admin permet d'en ajouter ; un seul choix si le champ n'est pas à choix multiples.
  const extraIn = obj(r.extra)
  const extra: DraftValues['extra'] = {}
  for (const f of config.fields) {
    if (!f.types.includes(type.key) || extraIn[f.id] === undefined) continue
    const vals = extraIn[f.id]
    if (!Array.isArray(vals)) throw new FicheError('CREATION_BAD_VALUE', `extra.${f.id}`)
    const out: string[] = []
    for (const v of vals) {
      const s = text(v, FICHE_LIMITS.extraValue, `extra.${f.id}`)
      if (!s) continue
      const known = f.options.find(o => o.toLowerCase() === s.toLowerCase())
      if (!known && !f.allow_add) throw new FicheError('CREATION_UNKNOWN_VALUE', `extra.${f.id}`)
      const val = known ?? s
      if (!out.some(o => o.toLowerCase() === val.toLowerCase())) out.push(val)
    }
    if (out.length > (f.multi ? FICHE_LIMITS.extraValues : 1)) throw new FicheError('CREATION_TOO_MANY', `extra.${f.id}`)
    if (out.length) extra[f.id] = { name: f.name, values: out }
  }

  return {
    type_key: type.key, type_label: type.name,
    title: text(r.title, FICHE_LIMITS.title, 'title', true),
    pitch: text(r.pitch, FICHE_LIMITS.pitch, 'pitch'),
    status: status as CreationStatus, tool,
    studio: text(r.studio, FICHE_LIMITS.studio, 'studio'),
    cover_url: safeUpload(r.cover_url, 'cover_url'),
    screenshots,
    video_url: safeHttpsUrl(r.video_url, 'video_url'),
    try_url: safeHttpsUrl(r.try_url, 'try_url'),
    steam_url: steamUrl(r.steam_url),
    channel_url: safeHttpsUrl(r.channel_url, 'channel_url'),
    links, needs, need_other, terms: terms as DraftValues['terms'], extra,
  }
}

/**
 * Une fiche enregistrée, remise sous la forme d'une saisie : pour la revérifier contre les
 * réglages ACTUELS au moment de publier (un type éteint, un besoin retiré depuis le brouillon).
 */
export function inputFromRow(row: Record<string, unknown>): Record<string, unknown> {
  const extra: Record<string, string[]> = {}
  for (const [k, v] of Object.entries(obj(row.extra))) {
    const values = obj(v).values
    if (Array.isArray(values)) extra[k] = values.filter((x): x is string => typeof x === 'string')
  }
  const pick = ['type_key', 'title', 'pitch', 'status', 'tool', 'studio', 'cover_url', 'screenshots', 'video_url', 'try_url', 'steam_url', 'channel_url', 'links', 'needs', 'need_other', 'terms']
  return { ...Object.fromEntries(pick.map(k => [k, row[k]])), extra }
}
