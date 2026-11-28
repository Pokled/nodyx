import { describe, it, expect } from 'vitest'
import { upcomingEvents, eventParts } from './agenda'

const NOW = new Date('2026-11-28T12:00:00Z')

describe('le bloc « À venir »', () => {
	it('garde les événements à venir, du plus proche au plus lointain', () => {
		const l = upcomingEvents([
			{ id: 'b', title: ' Soirée tests ', starts_at: '2026-12-05T19:00:00Z', timezone: 'Europe/Paris', location: ' #teste-mon-build ' },
			{ id: 'passe', title: 'Avant', starts_at: '2026-11-01T10:00:00Z' },
			{ id: 'a', title: 'Game jam', starts_at: '2026-11-29T17:00:00Z', timezone: 'Europe/Paris' },
			{ id: 'casse', title: 'Sans date', starts_at: 'demain' },
			{ title: 'Sans id', starts_at: '2026-12-01T10:00:00Z' },
		], NOW)
		expect(l.map(e => e.id)).toEqual(['a', 'b'])
		expect(l[1]).toEqual({ id: 'b', title: 'Soirée tests', starts_at: '2026-12-05T19:00:00Z', is_all_day: false, timezone: 'Europe/Paris', location: '#teste-mon-build' })
		expect(upcomingEvents('pas une liste', NOW)).toEqual([])
	})

	it('une journée entière reste à venir jusqu’à la fin de ce jour', () => {
		expect(upcomingEvents([{ id: 'j', title: 'Jour', starts_at: '2026-11-28T00:00:00Z', is_all_day: true }], NOW).length).toBe(1)
		expect(upcomingEvents([{ id: 'h', title: 'Ce matin', starts_at: '2026-11-28T08:00:00Z' }], NOW).length).toBe(0)
	})

	it('la pastille et la ligne grise, dans le fuseau demandé', () => {
		// 23 h UTC le 29 = minuit le 30 à Paris : le jour affiché suit le fuseau
		const ev = { starts_at: '2026-11-29T23:00:00Z', is_all_day: false }
		expect(eventParts(ev, 'Europe/Paris', 'fr')).toEqual({ day: '30', month: 'nov.', weekday: 'Lundi', time: '00:00' })
		expect(eventParts(ev, 'UTC', 'fr')).toMatchObject({ day: '29', weekday: 'Dimanche', time: '23:00' })
		expect(eventParts(ev, 'UTC', 'en')).toMatchObject({ month: 'Nov', weekday: 'Sunday' })
	})

	it('une journée entière n’a pas d’heure', () => {
		expect(eventParts({ starts_at: '2026-12-24T00:00:00Z', is_all_day: true }, 'UTC', 'fr')).toEqual({ day: '24', month: 'déc.', weekday: 'Jeudi', time: null })
	})
})

import fr from '$lib/locales/fr.json'
import en from '$lib/locales/en.json'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { K, AGENDA_SCHEMA, agendaAnatomy, agendaCount, agendaStarter } from '$lib/components/homepage/plugins/agendaSchema'

describe('le bloc « À venir » : réglages', () => {
	it('chaque texte est une clé traduite en FR et EN', () => {
		const keys = [`${K}label`, `${K}desc`, `${K}empty`, `${K}open_calendar`, `${K}when_time`,
			...AGENDA_SCHEMA.flatMap(f => [f.label, f.hint, f.example].filter((x): x is string => !!x)),
			...agendaAnatomy().flatMap(l => [l.labelKey, l.textKey])]
		for (const k of keys) {
			expect((fr as Record<string, string>)[k], k).toBeTruthy()
			expect((en as Record<string, string>)[k], k).toBeTruthy()
		}
	})

	it('entre 1 et 6 événements, 3 par défaut', () => {
		expect(agendaCount({})).toBe(3)
		expect(agendaCount({ count: 5 })).toBe(5)
		expect(agendaCount({ count: 40 })).toBe(6)
		expect(agendaCount({ count: 0 })).toBe(3)
		expect(agendaCount({ count: 'x' })).toBe(3)
	})

	it('arrive rempli (R11), et son identifiant est réservé côté cœur', () => {
		expect(agendaStarter(k => (fr as Record<string, string>)[k] ?? k).title).toBe('À venir')
		expect(readFileSync(resolve(__dirname, '../../../../nodyx-core/src/extensions/reserved.ts'), 'utf-8')).toContain("'agenda',")
	})
})
