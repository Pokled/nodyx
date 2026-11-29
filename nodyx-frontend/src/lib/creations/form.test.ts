import { describe, it, expect } from 'vitest'
import { emptyState, stateFromFiche, toPayload, withHttps, guessLinkName, needsTerms, stepOfField, stepReady, fieldsFor, type PublicConfig } from './form'

const CONFIG: PublicConfig = {
	types: [
		{ key: 'jeu', name: 'Un jeu', icon: 'manette', needs_tool: true },
		{ key: 'outil', name: 'Un outil', icon: 'cle', needs_tool: false },
	],
	tools: { quick: ['Godot', 'Unity'], all: ['Bevy'], free: true },
	needs: { families: [{ name: 'Des avis', items: ['Retours'], terms: false }, { name: 'Des mains en plus', items: ['Musique'], terms: true }], other: true },
	fields: [{ id: 'genre', name: 'Genre', multi: true, options: ['RPG'], types: ['jeu'], allow_add: true }],
}

describe('withHttps : l’adresse telle qu’on la tape', () => {
	it.each([
		['remanence.itch.io/cartouche', 'https://remanence.itch.io/cartouche'],
		['  https://gog.com/x ', 'https://gog.com/x'],
		['//gog.com/x', 'https://gog.com/x'],
		['', ''],
	])('%s', (v, attendu) => expect(withHttps(v)).toBe(attendu))
	it('un autre protocole n’est jamais déguisé en https (le cœur le refusera avec un message clair)', () => {
		expect(withHttps('javascript:alert(1)')).toBe('javascript:alert(1)')
		expect(withHttps('http://site.example')).toBe('http://site.example')
	})
})

describe('guessLinkName : « le nom se remplit tout seul »', () => {
	it.each([
		['gog.com/game/cartouche', 'GOG'], ['https://www.gog.com/x', 'GOG'], ['store.epicgames.com/p/c', 'Epic Games'],
		['nappes.bandcamp.com', 'Bandcamp'], ['discord.gg/abc', 'Discord'], ['youtu.be/x', 'YouTube'], ['mon-site.fr', ''],
		['gog.com.evil.example', ''], ['pas une adresse', ''],
	])('%s → %s', (u, n) => expect(guessLinkName(u)).toBe(n))
})

describe('toPayload : ce qui part au cœur', () => {
	it('adresses complétées, liens vides retirés, outil retiré pour un type qui n’en demande pas', () => {
		const s = { ...emptyState(CONFIG), type_key: 'outil', title: ' Générateur ', tool: 'Godot', try_url: 'lea.itch.io/g', links: [{ name: '', url: '' }, { name: 'GOG', url: 'gog.com/x' }] }
		const p = toPayload(s, CONFIG)
		expect(p).toMatchObject({ title: 'Générateur', tool: '', try_url: 'https://lea.itch.io/g', links: [{ name: 'GOG', url: 'https://gog.com/x' }] })
	})
	it('les champs en plus d’un autre type ne partent pas', () => {
		const s = { ...emptyState(CONFIG), type_key: 'outil', title: 'G', extra: { genre: ['RPG'] } }
		expect(toPayload(s, CONFIG).extra).toEqual({})
		expect(toPayload({ ...s, type_key: 'jeu' }, CONFIG).extra).toEqual({ genre: ['RPG'] })
	})
	it('« autre chose » ne part que si l’admin le permet', () => {
		const s = { ...emptyState(CONFIG), title: 'G', need_other: 'Un traducteur' }
		expect(toPayload(s, CONFIG).need_other).toBe('Un traducteur')
		expect(toPayload(s, { ...CONFIG, needs: { ...CONFIG.needs, other: false } }).need_other).toBe('')
	})
})

describe('stateFromFiche : une fiche enregistrée revient dans le formulaire', () => {
	it('valeurs reprises, champs en plus remis en listes, valeurs abîmées neutralisées', () => {
		const s = stateFromFiche({ type_key: 'jeu', title: 'Cartouche', status: 'demo', terms: 'paid', extra: { genre: { name: 'Genre', values: ['RPG'] } }, links: [{ name: 'GOG', url: 'https://gog.com' }], screenshots: ['/uploads/a.png'] }, CONFIG)
		expect(s).toMatchObject({ title: 'Cartouche', status: 'demo', terms: 'paid', extra: { genre: ['RPG'] }, links: [{ name: 'GOG', url: 'https://gog.com' }] })
		expect(stateFromFiche({ status: 'nimporte', terms: 'x', extra: 'x', links: 'x' }, CONFIG)).toMatchObject({ status: 'idea', terms: '', extra: {}, links: [] })
	})
})

describe('règles du formulaire', () => {
	it('conditions obligatoires dès qu’on cherche des mains en plus', () => {
		expect(needsTerms(CONFIG, ['Retours'])).toBe(false)
		expect(needsTerms(CONFIG, ['Retours', 'Musique'])).toBe(true)
	})
	it('l’étape d’un champ refusé par le cœur', () => {
		expect(stepOfField('title')).toBe(1)
		expect(stepOfField('screenshots[2]')).toBe(2)
		expect(stepOfField('links[0].url')).toBe(3)
		expect(stepOfField('terms')).toBe(4)
		expect(stepOfField('extra.genre')).toBe(1)
	})
	it('l’étape 1 demande un type et un nom ; les autres sont libres', () => {
		expect(stepReady({ ...emptyState(CONFIG), title: '  ' }, 1)).toBe(false)
		expect(stepReady({ ...emptyState(CONFIG), title: 'C' }, 1)).toBe(true)
		expect(stepReady(emptyState(CONFIG), 3)).toBe(true)
	})
	it('les champs en plus suivent le type', () => {
		expect(fieldsFor(CONFIG, 'jeu').map(f => f.id)).toEqual(['genre'])
		expect(fieldsFor(CONFIG, 'outil')).toEqual([])
	})
	it('un formulaire neuf part du premier type allumé', () => {
		expect(emptyState(CONFIG).type_key).toBe('jeu')
		expect(emptyState({ ...CONFIG, types: [] }).type_key).toBe('')
	})
})
