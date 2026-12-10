import type { GridColumn } from '$lib/types/homepage'
import { autoSpanMd, autoSpanSm } from '$lib/types/homepage'

// Blocs faits pour les visiteurs : « Rejoins la communauté » n'a aucun sens pour quelqu'un
// qui est déjà membre et connecté. Pour lui, le bloc disparaît.
export const VISITOR_ONLY = new Set<string>(['join-card'])

// Les colonnes d'une rangée telles qu'un membre connecté les voit. Un bloc réservé aux
// visiteurs est retiré et sa largeur revient au bloc d'avant (ou au suivant s'il est le
// premier) : « sujets récents 8 + rejoindre 4 » devient « sujets récents 12 », sans trou.
// Une rangée qui ne contient que des blocs visiteurs devient vide.
export function columnsForMember(columns: GridColumn[]): GridColumn[] {
	const out: GridColumn[] = []
	let carry: GridColumn[] = []   // blocs retirés en tête de rangée, en attente d'un voisin
	for (const col of columns) {
		if (col.widget && VISITOR_ONLY.has(col.widget)) {
			if (out.length) out[out.length - 1] = widen(out[out.length - 1], col)
			else carry.push(col)
			continue
		}
		let kept = col
		for (const c of carry) kept = widen(kept, c)
		carry = []
		out.push(kept)
	}
	return out
}

function widen(col: GridColumn, gone: GridColumn): GridColumn {
	const span = Math.min(12, col.span + gone.span)
	return {
		...col,
		span,
		// Une largeur choisie à la main pour tablette ou téléphone s'agrandit aussi ;
		// sinon le calcul automatique part de la nouvelle largeur.
		span_md: col.span_md === undefined ? undefined : Math.min(12, col.span_md + (gone.span_md ?? autoSpanMd(gone.span))),
		span_sm: col.span_sm === undefined ? undefined : Math.min(12, col.span_sm + (gone.span_sm ?? autoSpanSm(gone.span))),
	}
}

// Un lien qui ne sert qu'aux visiteurs : créer un compte ou se connecter.
export function isGuestLink(href: string): boolean {
	let path: string
	try { path = new URL(href, 'https://x.invalid').pathname } catch { return false }
	return /^\/auth\/(register|login)\/?$/.test(path)
}

export interface Button { text: string; href: string; main: boolean }

// Les boutons d'un bloc (principal, puis secondaire) tels qu'on les montre. Un bouton sans
// texte ou sans lien n'apparaît pas. Pour un membre connecté, « Rejoindre » et « Se connecter »
// disparaissent ; si c'était le bouton principal, celui qui reste prend sa place.
export function shownButtons(main: { text: string; href: string }, second: { text: string; href: string }, member: boolean): Button[] {
	const all: Button[] = [{ ...main, main: true }, { ...second, main: false }].filter(b => b.text && b.href)
	if (!member) return all
	const kept = all.filter(b => !isGuestLink(b.href))
	if (kept.length && !kept.some(b => b.main)) kept[0] = { ...kept[0], main: true }
	return kept
}
