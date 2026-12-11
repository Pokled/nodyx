import { safeRequest } from '../utils/ssrfGuard'

// ── Aperçu de lien (Open Graph) avec garde-fou SSRF ─────────────────────────
// On récupère côté serveur les métadonnées d'une URL (titre/description/image)
// pour afficher une carte d'aperçu dans le fil d'actu. Comme on visite une URL
// fournie par un membre, chaque saut passe par la garde commune (safeRequest) :
// http(s) seul, adresse vérifiée AU MOMENT de la connexion (aucune adresse
// interne, quelle que soit son écriture : [::1], [::ffff:127.0.0.1]…),
// redirections suivies à la main et revérifiées, temps et taille plafonnés.

export interface LinkPreview {
  url:         string
  title?:      string
  description?: string
  image?:      string
  site_name?:  string
}

const TIMEOUT_MS = 4000
const MAX_BYTES  = 512 * 1024
const MAX_HOPS   = 3

// ── Lecture de la page ──────────────────────────────────────────────────────
// Le texte d'une page tierce est hostile par principe (jusqu'à 512 Ko) : tout
// se lit en UN passage, sans regex à retour arrière sur le corps de la page.

// Lit les attributs d'une balise à partir de `i` (juste après « <meta »).
// Rend la position après le « > » ; -1 si la balise ne se ferme jamais
// (guillemet orphelin) : on arrête alors toute la lecture, ce qui garde le
// coût linéaire au lieu de rebalayer la fin de la page à chaque balise.
function readAttrs(html: string, i: number, attrs: Map<string, string>): number {
  const n = html.length
  const isSpace = (c: string) => c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f' || c === '/'
  while (i < n) {
    while (i < n && isSpace(html[i])) i++
    if (i >= n) return -1
    if (html[i] === '>') return i + 1
    let start = i
    while (i < n && !isSpace(html[i]) && html[i] !== '=' && html[i] !== '>') i++
    const name = html.slice(start, i).toLowerCase()
    while (i < n && isSpace(html[i]) && html[i] !== '/') i++
    if (html[i] !== '=') { if (name && !attrs.has(name)) attrs.set(name, ''); continue }
    i++
    while (i < n && isSpace(html[i]) && html[i] !== '/') i++
    let value: string
    const q = html[i]
    if (q === '"' || q === "'") {
      const end = html.indexOf(q, i + 1)
      if (end === -1) return -1
      value = html.slice(i + 1, end)
      i = end + 1
    } else {
      start = i
      // Sans guillemets, la valeur va jusqu'au prochain blanc : « / » en fait
      // partie (content=https://exemple.fr/image.png).
      while (i < n && html[i] !== '>' && !(isSpace(html[i]) && html[i] !== '/')) i++
      value = html.slice(start, i)
    }
    if (name && !attrs.has(name)) attrs.set(name, value)
  }
  return -1
}

// Toutes les balises <meta> de la page, attribut par attribut, dans l'ordre.
export function readMetaTags(html: string): Map<string, string>[] {
  const out: Map<string, string>[] = []
  const re = /<meta(?=[\s/>])/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html))) {
    const attrs = new Map<string, string>()
    const next = readAttrs(html, m.index + 5, attrs)
    out.push(attrs)
    if (next === -1) break
    re.lastIndex = next
  }
  return out
}

// Le premier <title>…</title> de la page, cherché sans retour arrière.
export function readTitle(html: string): string | undefined {
  const open = /<title(?=[\s>])/i.exec(html)
  if (!open) return undefined
  const gt = html.indexOf('>', open.index)
  if (gt === -1) return undefined
  const end = html.toLowerCase().indexOf('</title', gt)
  return end === -1 ? undefined : html.slice(gt + 1, end)
}

function meta(tags: Map<string, string>[], prop: string): string | undefined {
  for (const t of tags) {
    const key = (t.get('property') ?? t.get('name') ?? '').toLowerCase()
    if (key === prop && t.has('content')) return decode(t.get('content'))
  }
  return undefined
}

// Entités nommées : les courantes de la typographie et des langues latines.
// Une entité inconnue reste telle quelle (mieux qu'un caractère inventé).
const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', shy: '',
  mdash: '—', ndash: '–', hellip: '…', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„',
  laquo: '«', raquo: '»', lsaquo: '‹', rsaquo: '›', middot: '·', bull: '•', deg: '°', prime: '′', Prime: '″',
  copy: '©', reg: '®', trade: '™', euro: '€', pound: '£', yen: '¥', cent: '¢', sect: '§', para: '¶',
  times: '×', divide: '÷', plusmn: '±', iexcl: '¡', iquest: '¿', ordf: 'ª', ordm: 'º', micro: 'µ',
  szlig: 'ß', aelig: 'æ', AElig: 'Æ', oelig: 'œ', OElig: 'Œ', oslash: 'ø', Oslash: 'Ø',
  eth: 'ð', ETH: 'Ð', thorn: 'þ', THORN: 'Þ', dagger: '†', Dagger: '‡', permil: '‰', thinsp: '\u2009',
  ensp: '\u2002', emsp: '\u2003', zwnj: '', zwj: '', lrm: '', rlm: '',
}
// Lettres accentuées : &eacute; &Agrave; &ccedil; &ntilde; &uuml; &aring;…
for (const [accent, mark, letters] of [
  ['grave', '\u0300', 'aeiouAEIOU'], ['acute', '\u0301', 'aeiouyAEIOUY'], ['circ', '\u0302', 'aeiouAEIOU'],
  ['tilde', '\u0303', 'anoANO'], ['uml', '\u0308', 'aeiouyAEIOUY'], ['ring', '\u030A', 'aA'], ['cedil', '\u0327', 'cC'],
] as const) {
  for (const l of letters) NAMED[l + accent] = (l + mark).normalize('NFC')
}

function codePoint(n: number): string {
  if (!Number.isFinite(n) || n === 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return '\ufffd'
  return String.fromCodePoint(n)
}

// Décode les entités en UN seul passage : « &amp;lt; » donne « &lt; », jamais « < ».
export function decodeEntities(s: string): string {
  return s.replace(/&(?:#[xX]([0-9a-fA-F]{1,6})|#([0-9]{1,7})|([a-zA-Z][a-zA-Z0-9]{1,31}));/g,
    (all, hex: string | undefined, dec: string | undefined, name: string | undefined) => {
      if (hex) return codePoint(parseInt(hex, 16))
      if (dec) return codePoint(parseInt(dec, 10))
      return Object.prototype.hasOwnProperty.call(NAMED, name!) ? NAMED[name!] : all
    })
}

function decode(s?: string): string | undefined {
  if (!s) return undefined
  return decodeEntities(s).trim() || undefined
}

// Le corps se lit dans l'encodage que la page annonce : d'abord l'en-tête
// Content-Type, sinon un <meta charset> dans les 1024 premiers octets, sinon
// UTF-8. Node connaît Shift_JIS, GBK, windows-1252… : aucune dépendance.
export function decodeBody(body: Buffer, contentType: string): string {
  const fromHeader = /charset\s*=\s*["']?([\w.:-]{1,40})/i.exec(contentType)?.[1]
  const head = body.subarray(0, 1024).toString('latin1')
  const fromMeta = /<meta[^>]{0,200}?charset\s*=\s*["']?\s*([\w.:-]{1,40})/i.exec(head)?.[1]
  for (const label of [fromHeader, fromMeta]) {
    if (!label) continue
    try { return new TextDecoder(label).decode(body) } catch { /* encodage inconnu : on essaie le suivant */ }
  }
  return new TextDecoder('utf-8').decode(body)
}

// Suit les redirections à la main : chaque saut repasse par la garde commune.
async function safeFetchHtml(startUrl: string): Promise<{ html: string; finalUrl: string } | null> {
  let current = startUrl
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    let res
    try {
      res = await safeRequest(current, {
        timeoutMs: TIMEOUT_MS,
        maxBytes:  MAX_BYTES,
        headers:   { 'User-Agent': 'NodyxBot/1.0 (+https://nodyx.org)', 'Accept': 'text/html' },
      })
    } catch { return null }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.location
      if (!loc) return null
      try { current = new URL(loc, current).href } catch { return null }
      continue
    }
    if (res.status < 200 || res.status >= 300) return null
    if (!String(res.headers['content-type'] ?? '').includes('text/html')) return null
    return { html: decodeBody(res.body, String(res.headers['content-type'] ?? '')), finalUrl: current }
  }
  return null
}

export async function fetchLinkPreview(rawUrl: string): Promise<LinkPreview | null> {
  const fetched = await safeFetchHtml(rawUrl)
  if (!fetched) return null
  const { html, finalUrl } = fetched

  const tags        = readMetaTags(html)
  const title       = meta(tags, 'og:title') ?? decode(readTitle(html))
  const description = meta(tags, 'og:description') ?? meta(tags, 'description')
  const site_name   = meta(tags, 'og:site_name') ?? new URL(finalUrl).hostname.replace(/^www\./, '')
  // L'adresse de l'image se décode AVANT d'être résolue : « ?w=1200&amp;h=630 »
  // doit partir en « ?w=1200&h=630 », sinon le serveur d'images reçoit « amp;h ».
  let   image       = meta(tags, 'og:image') ?? meta(tags, 'og:image:url')

  if (image) {
    try { image = new URL(image, finalUrl).href } catch { image = undefined }
    if (image && !/^https?:\/\//i.test(image)) image = undefined
  }

  if (!title && !description && !image) return null
  return {
    url:         rawUrl,
    title:       title?.slice(0, 300),
    description: description?.slice(0, 500),
    image,
    site_name:   site_name?.slice(0, 100),
  }
}
