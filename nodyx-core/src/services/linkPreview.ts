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

function meta(html: string, prop: string): string | undefined {
  const a = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']*)["']`, 'i')
  const b = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${prop}["']`, 'i')
  return (html.match(a)?.[1] ?? html.match(b)?.[1])?.trim() || undefined
}

function decode(s?: string): string | undefined {
  if (!s) return s
  return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&#x27;/gi, "'")
          .replace(/&nbsp;/g, ' ').trim() || undefined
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
    return { html: res.body.toString('utf8'), finalUrl: current }
  }
  return null
}

export async function fetchLinkPreview(rawUrl: string): Promise<LinkPreview | null> {
  const fetched = await safeFetchHtml(rawUrl)
  if (!fetched) return null
  const { html, finalUrl } = fetched

  const title       = decode(meta(html, 'og:title') ?? html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1])
  const description = decode(meta(html, 'og:description') ?? meta(html, 'description'))
  const site_name   = decode(meta(html, 'og:site_name')) ?? new URL(finalUrl).hostname.replace(/^www\./, '')
  let   image       = meta(html, 'og:image') ?? meta(html, 'og:image:url')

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
