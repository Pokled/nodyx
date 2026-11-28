import { describe, it, expect } from 'vitest'
import fr from '$lib/locales/fr.json'
import en from '$lib/locales/en.json'
import { MEASURES, measureValue, daysUntil, legacyItems, type MeasureCtx } from './measures'

const NOW = new Date('2026-11-27T12:00:00Z')
const CTX: MeasureCtx = {
	member_count: 2, online_count: 0, thread_count: 23, post_count: 140,
	categories: [{ slug: 'fais-tester-ton-build', name: 'Fais tester ton build', thread_count: 23 }],
	tags: [{ slug: 'equipe', name: 'Équipe', thread_count: 9 }],
	next_event: { id: 'e1', title: 'Game jam', starts_at: '2026-12-03T09:00:00Z' },
}

describe('ce que le bloc Chiffres compte', () => {
	it('chaque mesure a son nom et sa page en français ET en anglais', () => {
		for (const m of MEASURES) for (const k of [m.nameKey, m.clickKey]) {
			expect((fr as Record<string, string>)[k], k).toBeTruthy()
			expect((en as Record<string, string>)[k], k).toBeTruthy()
		}
		expect((fr as Record<string, string>)['hpe.m_event_label']).toBeTruthy()
	})

	it('les compteurs de l’instance, et la page que le clic ouvre', () => {
		expect(measureValue({ measure: 'members' }, CTX)).toMatchObject({ n: 2, shown: '2', href: '/members' })
		expect(measureValue({ measure: 'threads' }, CTX)).toMatchObject({ n: 23, href: '/forum' })
		expect(measureValue({ measure: 'posts' }, CTX)).toMatchObject({ n: 140 })
	})

	it('un chiffre à zéro vaut 0 : le bloc ne l’affiche pas', () => {
		expect(measureValue({ measure: 'online' }, CTX).n).toBe(0)
		expect(measureValue({ measure: 'category', category: 'inconnue' }, CTX).n).toBe(0)
		expect(measureValue({ measure: 'event' }, { ...CTX, next_event: null }, NOW).n).toBe(0)
	})

	it('les sujets d’une catégorie ouvrent la catégorie, avec son nom en phrase par défaut', () => {
		expect(measureValue({ measure: 'category', category: 'fais-tester-ton-build' }, CTX)).toEqual({
			n: 23, shown: '23', href: '/forum/fais-tester-ton-build', defaultLabel: { text: 'Fais tester ton build' },
		})
		expect(measureValue({ measure: 'tag', tag: 'equipe' }, CTX)).toMatchObject({ n: 9, defaultLabel: { text: 'Équipe' } })
	})

	it('le prochain événement : en jours, et le clic ouvre l’événement', () => {
		expect(measureValue({ measure: 'event' }, CTX, NOW)).toMatchObject({ n: 6, shown: '6 j', href: '/calendar/e1' })
	})

	it('les personnes en vocal (lot L8) : le clic ouvre le chat, personne = le chiffre ne s’affiche pas', () => {
		expect(measureValue({ measure: 'voice' }, { ...CTX, voice_total: 7 }, NOW)).toEqual({ n: 7, shown: '7', href: '/chat', defaultLabel: { key: 'hpe.m_voice_label' } })
		expect(measureValue({ measure: 'voice' }, CTX, NOW).n).toBe(0)
	})

	it('jours avant une date : arrondi au jour supérieur, jamais négatif', () => {
		expect(daysUntil('2026-11-28T09:00:00Z', NOW)).toBe(1)
		expect(daysUntil('2026-11-27T13:00:00Z', NOW)).toBe(1)
		expect(daysUntil('2026-11-20T00:00:00Z', NOW)).toBe(0)
		expect(daysUntil('pas une date', NOW)).toBe(0)
	})

	it('une valeur douteuse (négative, texte, absente) compte pour 0', () => {
		expect(measureValue({ measure: 'members' }, { member_count: -3 }).n).toBe(0)
		expect(measureValue({ measure: 'members' }, { member_count: 'x' as never }).n).toBe(0)
		expect(measureValue({ measure: 'members' }, {}).n).toBe(0)
	})

	it('une ancienne barre de stats garde ses compteurs, dans son ordre', () => {
		expect(legacyItems({}).map(i => i.measure)).toEqual(['members', 'online', 'threads', 'posts'])
		expect(legacyItems({ stats: ['posts', 'members', 'zzz'] }).map(i => i.measure)).toEqual(['posts', 'members'])
	})
})

import { layoutUsesTags, measureExtras } from './measures'

describe('ce que la page charge pour les chiffres', () => {
	it('les tags ne sont demandés que si un chiffre en compte', () => {
		expect(layoutUsesTags({ rows: [{ columns: [{ widget: 'stats-bar', config: { items: [{ measure: 'tag', tag: 'equipe' }] } }] }] })).toBe(true)
		expect(layoutUsesTags({ rows: [{ columns: [{ widget: 'stats-bar', config: { items: [{ measure: 'members' }] } }] }] })).toBe(false)
		expect(layoutUsesTags(null)).toBe(false)
	})

	it('catégories et tags propres, prochain événement à venir (jamais un passé)', () => {
		const x = measureExtras({
			categories: [{ slug: 'a', name: 'A', thread_count: 3 }, { slug: '', name: 'sans adresse' }, { name: 'sans slug' }],
			tags: [{ slug: 't', name: 'T', thread_count: '4' }],
			events: [
				{ id: 'passe', title: 'Avant', starts_at: '2026-11-01T10:00:00Z' },
				{ id: 'loin', title: 'Loin', starts_at: '2027-01-10T10:00:00Z' },
				{ id: 'proche', title: 'Proche', starts_at: '2026-12-03T10:00:00Z' },
			],
		}, NOW)
		expect(x.categories).toEqual([{ slug: 'a', name: 'A', thread_count: 3 }])
		expect(x.tags).toEqual([{ slug: 't', name: 'T', thread_count: 4 }])
		expect(x.next_event).toEqual({ id: 'proche', title: 'Proche', starts_at: '2026-12-03T10:00:00Z' })
		expect(measureExtras({}, NOW)).toEqual({ categories: [], tags: [], next_event: null })
	})
})
