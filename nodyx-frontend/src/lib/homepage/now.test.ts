import { describe, it, expect } from 'vitest'
import { nowOf, layoutUsesNow, channelHref, loginHref, sinceKey, EMPTY_NOW } from './now'
import { safeInternalPath } from '$lib/safeRedirect'

describe('nowOf : la réponse de /instance/now, nettoyée', () => {
	it('garde salons, présents et salons actifs', () => {
		const now = nowOf({
			voice: [{ id: 'v1', name: 'Atelier', description: 'Micro ouvert', count: 6, people: [{ username: 'lea', avatar: '/uploads/l.webp' }, { username: 'kev', avatar: null }] }],
			voice_total: 6,
			chat: [{ id: 't1', name: 'entraide', messages: 12, minutes_ago: 3 }],
		})
		expect(now.voice[0]).toEqual({ id: 'v1', name: 'Atelier', description: 'Micro ouvert', count: 6, people: [{ username: 'lea', avatar: '/uploads/l.webp' }, { username: 'kev', avatar: null }] })
		expect(now.voice_total).toBe(6)
		expect(now.chat).toEqual([{ id: 't1', name: 'entraide', messages: 12, minutes_ago: 3 }])
	})

	it('une réponse abîmée ou absente donne « rien en ce moment »', () => {
		for (const raw of [null, undefined, 'oups', 42, [], { voice: 'x', chat: {} }]) expect(nowOf(raw)).toEqual(EMPTY_NOW)
	})

	it('écarte un salon vide, sans nom, et 4 visages au plus', () => {
		const now = nowOf({
			voice: [
				{ id: 'v1', name: 'Vide', count: 0, people: [] },
				{ id: '', name: 'Sans id', count: 2, people: [] },
				{ id: 'v3', name: 'Plein', count: 9, people: ['a', 'b', 'c', 'd', 'e'].map(username => ({ username })) },
			],
			voice_total: 9,
		})
		expect(now.voice.map(v => v.id)).toEqual(['v3'])
		expect(now.voice[0].people).toHaveLength(4)
	})

	it('le nombre affiché ne descend jamais sous les visages montrés', () => {
		const now = nowOf({ voice: [{ id: 'v1', name: 'A', count: 'deux', people: [{ username: 'lea' }, { username: 'kev' }] }] })
		expect(now.voice[0].count).toBe(2)
		expect(now.voice_total).toBe(2)
	})

	it('un salon texte sans message ou mal formé est écarté', () => {
		const now = nowOf({ chat: [{ id: 't1', name: 'a', messages: 0, minutes_ago: 1 }, { id: 't2', name: 'b', messages: 3, minutes_ago: -5 }, { name: 'c', messages: 2 }] })
		expect(now.chat).toEqual([{ id: 't2', name: 'b', messages: 3, minutes_ago: 0 }])
	})
})

describe('layoutUsesNow : la page ne charge cet état que si elle en a besoin', () => {
	it('le bloc « En ce moment »', () => {
		expect(layoutUsesNow({ rows: [{ columns: [{ widget: 'now', config: {} }] }] })).toBe(true)
	})
	it('le chiffre « en vocal »', () => {
		expect(layoutUsesNow({ rows: [{ columns: [{ widget: 'stats-bar', config: { items: [{ measure: 'voice' }] } }] }] })).toBe(true)
	})
	it('ni l’un ni l’autre : aucune requête', () => {
		expect(layoutUsesNow({ rows: [{ columns: [{ widget: 'stats-bar', config: { items: [{ measure: 'members' }] } }, { widget: 'nowhere', config: { title: 'now' } }] }] })).toBe(false)
		expect(layoutUsesNow(null)).toBe(false)
	})
})

describe('les liens', () => {
	it('le salon du chat', () => {
		expect(channelHref('8e5ba56c-78bd-4b09-bca2-1934a2c7c709')).toBe('/chat?channel=8e5ba56c-78bd-4b09-bca2-1934a2c7c709')
	})
	it('la connexion ramène dans le salon, et le filtre de retour l’accepte', () => {
		const href = loginHref('8e5ba56c-78bd-4b09-bca2-1934a2c7c709')
		const back = new URL(href, 'https://x.y').searchParams.get('redirectTo')
		expect(back).toBe('/chat?channel=8e5ba56c-78bd-4b09-bca2-1934a2c7c709')
		expect(safeInternalPath(back)).toBe(back)
	})
	it('un identifiant piégé reste dans l’adresse du chat', () => {
		expect(channelHref('x&y=//evil')).toBe('/chat?channel=x%26y%3D%2F%2Fevil')
	})
})

describe('sinceKey', () => {
	it('à l’instant, puis en minutes', () => {
		expect(sinceKey(0)).toEqual({ key: 'hpw.now.since_now' })
		expect(sinceKey(12)).toEqual({ key: 'hpw.now.since_min', vars: { n: '12' } })
	})
})
