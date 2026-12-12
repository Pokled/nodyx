import { describe, it, expect } from 'vitest'
import { doorLive, rdvDoors, DOORS } from './plugins/rendezVousSchema'
import { afficheOf } from './plugins/afficheSchema'
import { EMPTY_NOW, layoutUsesNow } from '$lib/homepage/now'

describe('Le rendez-vous', () => {
	it('montre les quatre portes, sauf celles que l’admin éteint', () => {
		expect(rdvDoors({})).toEqual([...DOORS])
		expect(rdvDoors({ show_chat: false, show_wiki: false })).toEqual(['voice', 'forum'])
	})

	it('le vocal compte qui parle, sans jamais afficher « 0 personne »', () => {
		expect(doorLive('voice', { ...EMPTY_NOW, voice_total: 3 }, {})).toMatchObject({ key: 'hpw.rdv.live_voice_n', vars: { n: '3' }, live: true })
		expect(doorLive('voice', { ...EMPTY_NOW, voice_total: 1 }, {}).key).toBe('hpw.rdv.live_voice_one')
		expect(doorLive('voice', EMPTY_NOW, {})).toMatchObject({ key: 'hpw.rdv.calm_voice', live: false })
	})

	it('le chat nomme le salon où l’on a écrit le plus récemment', () => {
		const now = { ...EMPTY_NOW, chat: [{ id: 'a', name: 'general', messages: 4, minutes_ago: 12 }, { id: 'b', name: 'taverne', messages: 1, minutes_ago: 3 }] }
		expect(doorLive('chat', now, {})).toMatchObject({ key: 'hpw.rdv.live_chat_min', vars: { salon: 'taverne', n: '3' }, live: true })
		expect(doorLive('chat', { ...EMPTY_NOW, chat: [{ id: 'a', name: 'general', messages: 2, minutes_ago: 0 }] }, {}).key).toBe('hpw.rdv.live_chat_now')
		expect(doorLive('chat', EMPTY_NOW, {}).key).toBe('hpw.rdv.calm_chat')
	})

	it('le forum compte ses sujets ; une valeur abîmée donne la phrase calme', () => {
		expect(doorLive('forum', EMPTY_NOW, { thread_count: 9 })).toMatchObject({ key: 'hpw.rdv.count_forum_n', vars: { n: '9' } })
		expect(doorLive('forum', EMPTY_NOW, { thread_count: 'beaucoup' }).key).toBe('hpw.rdv.calm_forum')
	})

	it('la page charge l’état « en ce moment » quand la grille contient le bloc', () => {
		expect(layoutUsesNow({ rows: [{ columns: [{ widget: 'meetup' }] }] })).toBe(true)
		expect(layoutUsesNow({ rows: [{ columns: [{ widget: 'vitrine' }] }] })).toBe(false)
	})
})

describe('L’affiche en bandeau', () => {
	it('accepte la hauteur « bandeau » et une image pour téléphone, filtrée comme l’autre', () => {
		const a = afficheOf({ img: '/a.webp', img_mobile: '/b.webp', hauteur: 'bandeau' })
		expect(a).toMatchObject({ src: '/a.webp', srcMobile: '/b.webp', hauteur: 'bandeau' })
		expect(afficheOf({ img: '/a.webp', img_mobile: 'javascript:alert(1)' }).srcMobile).toBe('')
		expect(afficheOf({ img: '/a.webp', hauteur: 'géante' }).hauteur).toBe('grande')
	})
})
