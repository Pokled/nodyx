import type { AnatomyLine, FieldSchema } from './_types'

// « En ce moment » (lot L8, SPECS/NODYX_EDITEUR_ACCUEIL_CDC.md § 5.3 bis) : le vocal et le chat
// qui vivent. Libellés : clés i18n (« hpw. »).
export const K = 'hpw.now.'

export const NOW_SCHEMA: FieldSchema[] = [
	{ key: 'title', type: 'text', label: `${K}title`, example: `${K}title_ph`, default: '' },
	{ key: 'text', type: 'textarea', label: `${K}text`, example: `${K}text_ph`, default: '' },
	{ key: 'show_voice', type: 'boolean', label: `${K}show_voice`, default: true },
	{ key: 'show_chat', type: 'boolean', label: `${K}show_chat`, default: true },
]

export function nowAnatomy(): AnatomyLine[] {
	return [
		{ labelKey: `${K}anat_voice_l`, textKey: `${K}anat_voice` },
		{ labelKey: `${K}anat_chat_l`, textKey: `${K}anat_chat` },
		{ labelKey: `${K}anat_guest_l`, textKey: `${K}anat_guest` },
		{ labelKey: `${K}anat_empty_l`, textKey: `${K}anat_empty` },
	]
}

/** Ce que le bloc montre : tout, sauf ce que l'admin a éteint (une ancienne valeur illisible = allumé). */
export function nowFlags(config: Record<string, unknown>): { voice: boolean; chat: boolean } {
	return { voice: config.show_voice !== false, chat: config.show_chat !== false }
}

export function nowStarter(t: (k: string) => string): Record<string, unknown> {
	return { title: t(`${K}title_ph`), text: t(`${K}text_ph`), show_voice: true, show_chat: true }
}
