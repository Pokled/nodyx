import type { AnatomyLine, FieldSchema } from './_types'

// « À venir » (lot L3, maquette « Agenda ») : les prochains événements de l'agenda.
// Libellés : clés i18n (« hpw. »).
export const K = 'hpw.agenda.'
export const MAX_EVENTS = 6

export const AGENDA_SCHEMA: FieldSchema[] = [
	{ key: 'title', type: 'text', label: `${K}title`, example: `${K}title_ph`, default: '' },
	{ key: 'count', type: 'slider', label: `${K}count`, hint: `${K}count_hint`, min: 1, max: MAX_EVENTS, step: 1, default: 3 },
]

export function agendaAnatomy(): AnatomyLine[] {
	return [
		{ labelKey: `${K}anat_events_l`, textKey: `${K}anat_events` },
		{ labelKey: `${K}anat_time_l`, textKey: `${K}anat_time` },
		{ labelKey: `${K}anat_empty_l`, textKey: `${K}anat_empty` },
	]
}

/** Le nombre d'événements à montrer : entre 1 et 6, 3 par défaut. */
export function agendaCount(config: Record<string, unknown>): number {
	const n = Math.round(Number(config.count))
	return Number.isFinite(n) && n >= 1 ? Math.min(MAX_EVENTS, n) : 3
}

export function agendaStarter(t: (k: string) => string): Record<string, unknown> {
	return { title: t(`${K}title_ph`), count: 3 }
}
