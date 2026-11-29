import { describe, it, expect } from 'vitest'
import { keyFrom, moveItem, addChip, cannotEnable } from './settings'

describe('keyFrom : la clé d’un type tirée de son nom', () => {
	it('minuscules, sans accent, tirets, au format du cœur', () => {
		expect(keyFrom('Un jeu vidéo', [])).toBe('un-jeu-video')
		expect(keyFrom('Ta chaîne, tes lives !', [])).toBe('ta-chaine-tes-lives')
	})
	it('unique parmi les clés prises', () => {
		expect(keyFrom('Jeu', ['jeu'])).toBe('jeu-2')
		expect(keyFrom('Jeu', ['jeu', 'jeu-2'])).toBe('jeu-3')
	})
	it('un nom sans lettre latine retombe sur une clé neutre', () => {
		expect(keyFrom('音楽', [])).toBe('type')
		expect(keyFrom('', ['type'], 'champ')).toBe('champ')
	})
	it('jamais plus de 24 caractères, même avec le suffixe', () => {
		const k = keyFrom('Une très très longue catégorie de créations', ['une-tres-tres-longue'])
		expect(k.length).toBeLessThanOrEqual(24)
		expect(k).toMatch(/^[a-z0-9][a-z0-9-]{0,23}$/)
	})
})

describe('moveItem', () => {
	it('monte, descend, ne sort jamais des bornes', () => {
		expect(moveItem(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c'])
		expect(moveItem(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'c', 'b'])
		expect(moveItem(['a', 'b'], 0, -1)).toEqual(['a', 'b'])
		expect(moveItem(['a', 'b'], 1, 1)).toEqual(['a', 'b'])
	})
})

describe('addChip', () => {
	it('ajoute, sans doublon ni dépassement', () => {
		expect(addChip(['Godot'], '  Unity  ', 4)).toEqual(['Godot', 'Unity'])
		expect(addChip(['Godot'], 'godot', 4)).toEqual(['Godot'])
		expect(addChip(['a', 'b', 'c', 'd'], 'e', 4)).toEqual(['a', 'b', 'c', 'd'])
		expect(addChip([], '   ', 4)).toEqual([])
		expect(addChip([], 'x'.repeat(41), 4)).toEqual([])
	})
})

describe('cannotEnable : ce qui manque pour allumer le module', () => {
	it('un type allumé et la catégorie des sujets', () => {
		expect(cannotEnable({ types: [], thread_category: '' })).toEqual(['no_type', 'no_category'])
		expect(cannotEnable({ types: [{ enabled: false }], thread_category: 'x' })).toEqual(['no_type'])
		expect(cannotEnable({ types: [{ enabled: true }], thread_category: 'x' })).toEqual([])
	})
})

import { fieldPlace } from './settings'
describe('fieldPlace : le réglage refusé, dit en mots', () => {
	it('section et numéro de ligne à partir de 1', () => {
		expect(fieldPlace('types[1].key')).toEqual({ key: 'cre.a.place.types', n: 2 })
		expect(fieldPlace('tools.quick')).toEqual({ key: 'cre.a.place.quick', n: undefined })
		expect(fieldPlace('needs.families[0].items')).toEqual({ key: 'cre.a.place.families', n: 1 })
		expect(fieldPlace('fields[3].types')).toEqual({ key: 'cre.a.place.fields', n: 4 })
		expect(fieldPlace('thread_category')).toEqual({ key: 'cre.a.place.topics' })
		expect(fieldPlace('nimporte')).toBeNull()
	})
})
