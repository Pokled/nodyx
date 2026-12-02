import { describe, it, expect } from 'vitest'
import { liveOnlineIds, liveOnlineCount, withOnlineCount } from './presence'

const withLiveOnline = <T extends { online_count?: unknown }>(i: T, ready: boolean, m: { userId: string }[]) => withOnlineCount(i, liveOnlineCount(ready, m))

const kev = { userId: 'k' }, drpixel = { userId: 'd' }, pokled = { userId: 'p' }

describe('le chiffre « en ligne »', () => {
	it('tant que la liste en direct n\'est pas arrivée, le chiffre du serveur reste', () => {
		const inst = { name: 'Labo', online_count: 2 }
		expect(withLiveOnline(inst, false, [])).toBe(inst)
		expect(liveOnlineIds(false, [kev])).toBeNull()
	})

	it('la liste en direct fait foi, celui qui regarde compris (scène du labo : 2 → 3)', () => {
		expect(withLiveOnline({ name: 'Labo', online_count: 2 }, true, [pokled, drpixel, kev]))
			.toEqual({ name: 'Labo', online_count: 3 })
	})

	it('une personne avec deux onglets compte une fois', () => {
		expect(withLiveOnline({ online_count: 9 }, true, [kev, kev, drpixel]).online_count).toBe(2)
	})

	it('liste arrivée mais vide : 0, pas le vieux chiffre du serveur', () => {
		expect(withLiveOnline({ online_count: 4 }, true, []).online_count).toBe(0)
	})

	it('ne touche pas l\'objet reçu', () => {
		const inst = { online_count: 2 }
		withLiveOnline(inst, true, [kev])
		expect(inst.online_count).toBe(2)
	})
})
