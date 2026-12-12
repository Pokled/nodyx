import { describe, it, expect } from 'vitest'
import { buildSommaire, wikiRedirect, categoryHref, orderCategories, PAGES_PAR_CASE, type SommairePage } from './sommaire'

const p = (slug: string, category: string | null, views = 0): SommairePage => ({ slug, title: slug, category, views })

describe('buildSommaire', () => {
	const pages = [p('loup', 'Bestiaire', 3), p('slime', 'Bestiaire', 9), p('mage', 'Héros', 5), p('roi', 'Boss', 1), p('seule', null)]

	it('sans réglage : une case par catégorie, les pages les plus lues en tête', () => {
		const s = buildSommaire(pages, ['Bestiaire', 'Héros', 'Boss'], null)
		expect(s.cases.map(c => c.title)).toEqual(['Bestiaire', 'Héros', 'Boss'])
		expect(s.cases[0].pages.map(x => x.slug)).toEqual(['slime', 'loup'])
		expect(s.cases[0].href).toBe(categoryHref('Bestiaire'))
		expect(s.rest.map(x => x.slug)).toEqual(['seule'])
	})

	it('chaque page est rangée dans une seule case, et aucune ne se perd', () => {
		const s = buildSommaire(pages, ['Bestiaire', 'Héros', 'Boss'], [{ category: 'Héros' }, { category: 'Bestiaire' }])
		const vues = [...s.cases.flatMap(c => c.pages), ...s.rest].map(x => x.slug).sort()
		expect(vues).toEqual(pages.map(x => x.slug).sort())
		// « Boss » n'a pas de case : sa page rejoint le reste
		expect(s.rest.map(x => x.slug)).toContain('roi')
	})

	it('suit l’ordre et les textes du réglage ; la page d’entrée passe en tête', () => {
		const s = buildSommaire(pages, [], [
			{ category: 'Bestiaire', title: 'Le bestiaire', text: 'Tous les monstres', img: '/wl/x.webp', entry: '/wiki/loup' },
		])
		expect(s.cases[0]).toMatchObject({ title: 'Le bestiaire', text: 'Tous les monstres', img: '/wl/x.webp', href: '/wiki/loup', total: 2 })
		expect(s.cases[0].pages[0].slug).toBe('loup')
	})

	it('refuse les adresses externes (image, entrée, liens)', () => {
		const s = buildSommaire(pages, [], [{
			category: 'Héros', img: 'https://ailleurs.example/x.png', entry: '//ailleurs.example',
			links: [{ title: 'Guide', href: '/forum/a/b' }, { title: 'Piège', href: 'javascript:alert(1)' }],
		}])
		expect(s.cases[0].img).toBe('')
		expect(s.cases[0].href).toBe(categoryHref('Héros'))
		expect(s.cases[0].links).toEqual([{ title: 'Guide', href: '/forum/a/b' }])
	})

	it('une case ne montre que les premières pages, mais compte tout', () => {
		const many = Array.from({ length: 10 }, (_, i) => p(`m${i}`, 'Bestiaire', i))
		const s = buildSommaire(many, ['Bestiaire'], null)
		expect(s.cases[0].pages).toHaveLength(PAGES_PAR_CASE)
		expect(s.cases[0].total).toBe(10)
	})

	it('une case vide (ni page, ni lien) disparaît ; une catégorie en double ne fait qu’une case', () => {
		const s = buildSommaire(pages, [], [{ category: 'Vide' }, { category: 'Héros' }, { category: 'Héros', title: 'Encore' }])
		expect(s.cases.map(c => c.title)).toEqual(['Héros'])
	})
})

describe('wikiRedirect', () => {
	it('mène l’ancienne adresse vers la nouvelle', () => {
		expect(wikiRedirect('ancien-1234', { 'ancien-1234': 'nouveau-5678' })).toBe('nouveau-5678')
	})
	it('ignore une adresse inconnue, une cible bizarre ou une boucle', () => {
		expect(wikiRedirect('autre', { ancien: 'nouveau' })).toBeNull()
		expect(wikiRedirect('a', { a: 'https://ailleurs' })).toBeNull()
		expect(wikiRedirect('a', { a: 'a' })).toBeNull()
		expect(wikiRedirect('constructor', {})).toBeNull()
	})
})

describe('orderCategories', () => {
	it('range les onglets comme les cases, les autres à la suite', () => {
		expect(orderCategories(['Bestiaire', 'Boss', 'Divers', 'Héros'], [{ category: 'Héros' }, { category: 'Bestiaire' }])).toEqual(['Héros', 'Bestiaire', 'Boss', 'Divers'])
		expect(orderCategories(['B', 'A'], null)).toEqual(['B', 'A'])
	})
})
