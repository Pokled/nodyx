import { describe, it, expect } from 'vitest'
import { filtersFromUrl, apiQuery, pageHref, chipLabel } from './list'

const KEYS = ['jeu', '3d']
const sp = (s: string) => new URLSearchParams(s)

describe('filtres de la page des créations', () => {
	it('lus dans l’adresse', () => {
		expect(filtersFromUrl(sp('type=jeu&testable=1&seeking=1'), KEYS)).toEqual({ type: 'jeu', testable: true, seeking: true })
		expect(filtersFromUrl(sp(''), KEYS)).toEqual({ type: '', testable: false, seeking: false })
	})
	it('un type inconnu ou piégé est ignoré', () => {
		expect(filtersFromUrl(sp('type=film'), KEYS).type).toBe('')
		expect(filtersFromUrl(sp(`type=${encodeURIComponent("jeu' OR 1=1")}`), KEYS).type).toBe('')
		expect(filtersFromUrl(sp('testable=oui'), KEYS).testable).toBe(false)
	})
	it('la requête au cœur et l’adresse de la page', () => {
		const f = { type: 'jeu', testable: true, seeking: false }
		expect(apiQuery(f)).toBe('?type=jeu&testable=1')
		expect(apiQuery(f, '2026-11-29T10:00:00.123456Z_abc')).toBe('?type=jeu&testable=1&after=2026-11-29T10%3A00%3A00.123456Z_abc')
		expect(pageHref({ type: '', testable: false, seeking: false })).toBe('/creations')
		expect(pageHref({ type: '', testable: false, seeking: true })).toBe('/creations?seeking=1')
	})
	it('le nom court d’un type, sinon son nom', () => {
		expect(chipLabel({ name: 'Un jeu', short: 'Jeux' })).toBe('Jeux')
		expect(chipLabel({ name: 'Un jeu', short: '  ' })).toBe('Un jeu')
		expect(chipLabel({ name: 'Un jeu' })).toBe('Un jeu')
	})
})
