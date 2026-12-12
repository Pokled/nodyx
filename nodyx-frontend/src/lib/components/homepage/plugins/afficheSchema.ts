// La grande affiche (09/12, demandée pour Wildlands) : une image en grand, dans toute la largeur,
// et un panneau de texte qui mord sur son bas. Le panneau ne couvre jamais le haut de l'image :
// un logo ou un titre déjà dessiné dans l'image reste visible. Pensée pour un jeu, un film,
// un événement : tout ce qui se montre avant de s'expliquer.
//
// Textes : des clés i18n (FR et EN). Adresses : filtrées par safeImg / safeHref (pas de
// javascript:, pas de data:), comme la vitrine.

import type { AnatomyLine, CheckContext, FieldSchema, WidgetCheck } from './_types'
import { safeImg, safeHref } from '../widgets/vitrineUrls'

export const K = 'hpw.affiche.'

/** Le point de l'image qui reste visible quand elle est rognée */
export const FOCUS = ['haut', 'centre', 'bas'] as const
export type Focus = typeof FOCUS[number]
/** La hauteur de l'image. « bandeau » : une bannière basse, l'image entière, 340 px au plus (12/12, Wildlands) */
export const HAUTEURS = ['grande', 'moyenne', 'bandeau'] as const
export type Hauteur = typeof HAUTEURS[number]

export const AFFICHE_SCHEMA: FieldSchema[] = [
	{ key: 'img', type: 'media', label: `${K}img`, hint: `${K}img_hint`, required: true },
	// Facultative : sur téléphone, une image plus haute (logo centré) remplace la grande
	{ key: 'img_mobile', type: 'media', label: `${K}img_mobile`, hint: `${K}img_mobile_hint` },
	{ key: 'alt', type: 'text', label: `${K}alt`, hint: `${K}alt_hint`, example: `${K}alt_ph` },
	{ key: 'badge', type: 'text', label: `${K}badge`, hint: `${K}badge_hint`, example: `${K}badge_ph` },
	{ key: 'kicker', type: 'text', label: `${K}kicker`, example: `${K}kicker_ph` },
	{ key: 'title', type: 'text', label: `${K}title`, hint: `${K}title_hint`, example: `${K}title_ph` },
	{ key: 'text', type: 'textarea', label: `${K}text`, example: `${K}text_ph` },
	{ key: 'cta_text', type: 'text', label: `${K}cta_text`, example: `${K}cta_text_ph` },
	{ key: 'cta_url', type: 'link', label: `${K}cta_url` },
	{ key: 'cta2_text', type: 'text', label: `${K}cta2_text`, example: `${K}cta2_text_ph` },
	{ key: 'cta2_url', type: 'link', label: `${K}cta2_url` },
	{
		key: 'focus', type: 'select', label: `${K}focus`, hint: `${K}focus_hint`, default: 'centre',
		options: FOCUS.map(v => ({ value: v, label: `${K}focus_${v}` })),
	},
	{
		key: 'hauteur', type: 'select', label: `${K}hauteur`, default: 'grande',
		options: HAUTEURS.map(v => ({ value: v, label: `${K}hauteur_${v}` })),
	},
]

/** Ce que l'affiche montre, prêt à afficher : textes nettoyés, adresses filtrées, choix bornés. */
export interface Affiche {
	src: string; srcMobile: string; alt: string; badge: string; kicker: string; title: string; text: string
	cta: { text: string; href: string }; cta2: { text: string; href: string }
	focus: Focus; hauteur: Hauteur
}

const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

export function afficheOf(config: Record<string, unknown>): Affiche {
	return {
		src: safeImg(config.img),
		srcMobile: safeImg(config.img_mobile),
		alt: s(config.alt),
		badge: s(config.badge),
		kicker: s(config.kicker),
		title: s(config.title),
		text: s(config.text),
		cta: { text: s(config.cta_text), href: safeHref(s(config.cta_url)) },
		cta2: { text: s(config.cta2_text), href: safeHref(s(config.cta2_url)) },
		focus: FOCUS.find(f => f === config.focus) ?? 'centre',
		hauteur: HAUTEURS.find(h => h === config.hauteur) ?? 'grande',
	}
}

/** D'où vient ce qui s'affiche : tout est écrit et choisi par l'admin. */
export function afficheAnatomy(): AnatomyLine[] {
	return [
		{ labelKey: `${K}anat_img_l`, textKey: `${K}anat_img` },
		{ labelKey: `${K}anat_text_l`, textKey: `${K}anat_text` },
	]
}

/** Le contenu de départ : des textes d'exemple ; l'image, l'admin la choisit. */
export function afficheStarter(t: (k: string) => string): Record<string, unknown> {
	return {
		img: '', img_mobile: '', alt: '', badge: '', kicker: t(`${K}kicker_ph`), title: t(`${K}title_ph`), text: t(`${K}text_ph`),
		cta_text: t(`${K}cta_text_ph`), cta_url: '/auth/register', cta2_text: '', cta2_url: '',
		focus: 'centre', hauteur: 'grande',
	}
}

/** « Avant de publier » : sans image, l'affiche ne s'affiche pas ; sans description, l'image est muette. */
export function afficheChecks(config: Record<string, unknown>, _ctx: CheckContext): WidgetCheck[] {
	const a = afficheOf(config)
	const out: WidgetCheck[] = []
	if (!a.src) {
		out.push({ level: 'warning', titleKey: 'hpe.check.affiche_img', textKey: 'hpe.check.affiche_img_text', actionKey: 'hpe.check.affiche_img_action', field: 'img' })
	} else if (!a.alt) {
		out.push({ level: 'info', titleKey: 'hpe.check.affiche_alt', textKey: 'hpe.check.affiche_alt_text', actionKey: 'hpe.check.affiche_alt_action', field: 'alt' })
	}
	for (const [text, url] of [['cta_text', 'cta_url'], ['cta2_text', 'cta2_url']] as const) {
		const label = s(config[text])
		if (label && !s(config[url])) out.push({ level: 'warning', titleKey: 'hpe.check.button_nolink', textKey: 'hpe.check.button_nolink_text', vars: { label }, actionKey: 'hpe.check.link_action', field: url })
	}
	return out
}
