// Petits outils partagés par les pages du réseau (/discover, /communities).
// Rien ici ne parle au serveur : ce sont des calculs d'affichage, testés à part.

import { LOCALES, type Locale } from './i18n'

/** Une teinte stable par communauté (0-359), pour sa pastille de couleur. */
const TEINTES = [255, 195, 150, 110, 75, 30, 350, 300] // les 8 couleurs d'étiquette de la base de design
export function hueFor(slug: string): number {
	let h = 0
	for (const c of slug) h = (h * 31 + c.codePointAt(0)!) >>> 0
	return TEINTES[h % TEINTES.length]
}

/** Première lettre affichable d'un nom (pour une pastille sans logo). */
export function initialOf(nom: string): string {
	const c = [...(nom ?? '').trim()][0]
	return c ? c.toLocaleUpperCase() : '?'
}

/** « https://vieuxlooters.nodyx.org/ » → « vieuxlooters.nodyx.org ». */
export function hostOf(url: string): string {
	try { return new URL(url).hostname } catch { return url }
}

/**
 * Nombre de RÉPONSES d'un sujet. L'index du réseau compte tous les messages,
 * le premier compris : un sujet sans réponse y vaut 1.
 */
export function replyCount(nbMessages: number | null | undefined): number {
	return Math.max(0, (Number(nbMessages) || 0) - 1)
}

const ENTITES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" }

/**
 * Extrait lisible. Les instances envoient un texte tiré du HTML : des entités
 * restent (« &amp; ») et les paragraphes sont collés (« Bonjour.Je suis »).
 * Affiché comme TEXTE (jamais en HTML), donc décoder ici ne fait rien exécuter.
 */
export function cleanExcerpt(texte: string | null | undefined): string {
	if (!texte) return ''
	return texte
		.replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, (_, e: string) => ENTITES[e])
		.replace(/([.!?:])(?=\p{Lu})/gu, '$1 ')
		.replace(/(\S)▸/g, '$1 ▸')
		.replace(/\s+/g, ' ')
		.trim()
}

/**
 * Langue d'une communauté → l'une des langues de Nodyx, ou null.
 * « fr », « FR », « fr-FR » → fr ; « pt » → pt-PT (la première variante) ;
 * « pt-br » → pt-BR ; « zh » → zh-Hans ; « it » → null (« autres langues »).
 */
export function nodyxLocale(code: string | null | undefined): Locale | null {
	const c = (code ?? '').trim().toLowerCase()
	if (!c) return null
	const exacte = LOCALES.find((l) => l.code.toLowerCase() === c)
	if (exacte) return exacte.code
	const base = c.split(/[-_]/)[0]
	const variante = c.slice(base.length + 1)
	if (variante) {
		const v = LOCALES.find((l) => l.code.toLowerCase() === `${base}-${variante}`)
		if (v) return v.code
	}
	return LOCALES.find((l) => l.code.toLowerCase().split('-')[0] === base)?.code ?? null
}
