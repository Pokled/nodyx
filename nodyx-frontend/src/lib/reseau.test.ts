// Les calculs d'affichage des pages du réseau (/discover, /communities).
import { describe, it, expect } from 'vitest'
import { hueFor, initialOf, hostOf, replyCount, cleanExcerpt, nodyxLocale } from './reseau'
import { drapeau } from './drapeaux'
import { LOCALES } from './i18n'
import twemoji from './icons/twemoji-bundled.json'

describe('replyCount', () => {
	it("ne compte pas le premier message : un sujet seul n'a aucune réponse", () => {
		expect(replyCount(1)).toBe(0)
		expect(replyCount(5)).toBe(4)
		expect(replyCount(0)).toBe(0)
		expect(replyCount(null)).toBe(0)
	})
})

describe('cleanExcerpt', () => {
	it('décode les entités et recolle les espaces entre les phrases', () => {
		expect(cleanExcerpt('Bonjour.Je suis nouveau. Trailer &amp; screenshots'))
			.toBe('Bonjour. Je suis nouveau. Trailer & screenshots')
	})
	it('remet un espace avant les flèches de sommaire', () => {
		expect(cleanExcerpt('Sommaire▸ Le jeu▸ Trailer')).toBe('Sommaire ▸ Le jeu ▸ Trailer')
	})
	it("ne touche pas aux nombres ni aux adresses", () => {
		expect(cleanExcerpt('Version 2.13.0 sur nodyx.org')).toBe('Version 2.13.0 sur nodyx.org')
	})
	it('reste du texte : une balise encodée ne redevient pas une balise exécutée', () => {
		// décodée en texte, puis affichée par Svelte en texte : rien n'est interprété
		expect(cleanExcerpt('&lt;script&gt;')).toBe('<script>')
	})
	it('vide → vide', () => {
		expect(cleanExcerpt(null)).toBe('')
	})
})

describe('nodyxLocale', () => {
	it('reconnaît les formes courantes', () => {
		expect(nodyxLocale('fr')).toBe('fr')
		expect(nodyxLocale('FR')).toBe('fr')
		expect(nodyxLocale('fr-FR')).toBe('fr')
		expect(nodyxLocale('pt-br')).toBe('pt-BR')
		expect(nodyxLocale('pt_BR')).toBe('pt-BR')
		expect(nodyxLocale('pt')).toBe('pt-PT')
		expect(nodyxLocale('zh')).toBe('zh-Hans')
	})
	it('une langue que Nodyx ne parle pas → null (« autres langues »)', () => {
		expect(nodyxLocale('it')).toBeNull()
		expect(nodyxLocale('')).toBeNull()
		expect(nodyxLocale(null)).toBeNull()
	})
})

describe('petits calculs', () => {
	it('teinte stable et parmi les 8 couleurs', () => {
		expect(hueFor('polygone')).toBe(hueFor('polygone'))
		expect([255, 195, 150, 110, 75, 30, 350, 300]).toContain(hueFor('vieuxlooters'))
	})
	it('initialOf et hôte', () => {
		expect(initialOf('  les vieux')).toBe('L')
		expect(initialOf('')).toBe('?')
		expect(hostOf('https://vieuxlooters.nodyx.org/')).toBe('vieuxlooters.nodyx.org')
		expect(hostOf('pas une adresse')).toBe('pas une adresse')
	})
})

describe('drapeaux', () => {
	const bundle = (twemoji as { icons: Record<string, { body: string }> }).icons
	it('chaque langue de Nodyx a un drapeau en image, identique au bundle Twemoji', () => {
		for (const l of LOCALES) {
			const svg = drapeau(l.code)
			expect(svg.startsWith('<svg')).toBe(true)
			expect(svg).toContain(bundle[l.flagIcon.replace(/^twemoji:/, '')].body)
		}
	})
})
