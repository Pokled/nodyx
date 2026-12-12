import { describe, it, expect } from 'vitest'
import { decisionDefilement, clePosition } from './mainScroll'

const u = (p: string) => ({ url: new URL('https://exemple.org' + p) })
const nav = (type: string, from: string | null, to: string | null) => ({ type, from: from ? u(from) : null, to: to ? u(to) : null })

describe('decisionDefilement', () => {
	it('une nouvelle page ouverte par un lien repart du haut (le bug du 12/12)', () => {
		expect(decisionDefilement(nav('link', '/wiki/le-barbare', '/wiki'))).toBe('top')
		expect(decisionDefilement(nav('goto', '/forum/a/b', '/notifications'))).toBe('top')
	})
	it('précédent / suivant retrouve la position quittée', () => {
		expect(decisionDefilement(nav('popstate', '/wiki', '/wiki/le-barbare'))).toBe('restore')
	})
	it('une ancre laisse le navigateur aller à la section', () => {
		expect(decisionDefilement(nav('link', '/wiki/a', '/wiki/b#voir-aussi'))).toBe('keep')
		expect(decisionDefilement(nav('link', '/wiki/a', '/wiki/a#voir-aussi'))).toBe('keep')
	})
	it('même page (onglet, filtre) : on ne bouge pas', () => {
		expect(decisionDefilement(nav('goto', '/admin/octoguard?tab=regles', '/admin/octoguard?tab=journal'))).toBe('keep')
	})
	it('changer de page dans une liste repart du haut', () => {
		expect(decisionDefilement(nav('link', '/forum/annonces', '/forum/annonces?page=2'))).toBe('top')
		expect(decisionDefilement(nav('link', '/forum/annonces?page=2', '/forum/annonces?page=3'))).toBe('top')
	})
	it('premier affichage et sortie du site : rien à faire', () => {
		expect(decisionDefilement(nav('enter', null, '/wiki'))).toBe('keep')
		expect(decisionDefilement(nav('leave', '/wiki', null))).toBe('keep')
	})
})

describe('clePosition', () => {
	it('ignore l\'ancre, garde les paramètres', () => {
		expect(clePosition(new URL('https://exemple.org/forum/a?page=2#r5'))).toBe('/forum/a?page=2')
	})
})
