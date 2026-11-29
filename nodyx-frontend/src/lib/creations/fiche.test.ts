import { describe, it, expect } from 'vitest'
import { siteOf, ago } from './fiche'

describe('siteOf : le site écrit à côté de chaque lien', () => {
	it.each([
		['https://remanence.itch.io/cartouche', 'remanence.itch.io'],
		['https://www.gog.com/game/c', 'gog.com'],
		['https://store.steampowered.com/app/1', 'store.steampowered.com'],
		['pas une adresse', ''],
	])('%s', (u, s) => expect(siteOf(u)).toBe(s))
})

describe('ago : depuis quand', () => {
	const NOW = new Date('2026-11-29T12:00:00Z')
	it('en français et en anglais', () => {
		expect(ago('2026-11-27T12:00:00Z', 'fr', NOW)).toBe('avant-hier')
		expect(ago('2026-11-20T12:00:00Z', 'fr', NOW)).toBe('il y a 9 jours')
		expect(ago('2026-11-29T09:00:00Z', 'fr', NOW)).toBe('il y a 3 heures')
		expect(ago('2026-11-20T12:00:00Z', 'en', NOW)).toBe('9 days ago')
	})
	it('une date illisible : rien', () => {
		expect(ago('nimporte', 'fr', NOW)).toBe('')
	})
})
