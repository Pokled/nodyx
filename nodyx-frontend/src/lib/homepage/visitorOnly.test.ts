import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { compile } from 'svelte/compiler'
import { columnsForMember, isGuestLink, shownButtons } from './visitorOnly'
import type { GridColumn } from '$lib/types/homepage'

const col = (id: string, span: number, widget: string | null, extra: Partial<GridColumn> = {}): GridColumn =>
	({ id, span, widget, config: {}, ...extra }) as GridColumn

describe('columnsForMember : un membre connecté ne voit pas « Rejoins la communauté »', () => {
	it('sujets récents 8 + rejoindre 4 : les sujets prennent toute la largeur', () => {
		const out = columnsForMember([col('a', 8, 'recent-threads'), col('b', 4, 'join-card')])
		expect(out.map(c => [c.id, c.span])).toEqual([['a', 12]])
	})

	it('rejoindre en premier : la place revient au bloc suivant', () => {
		const out = columnsForMember([col('b', 4, 'join-card'), col('a', 8, 'recent-threads')])
		expect(out.map(c => [c.id, c.span])).toEqual([['a', 12]])
	})

	it('une rangée sans bloc visiteur ne change pas', () => {
		const row = [col('a', 6, 'vitrine'), col('b', 6, 'agenda')]
		expect(columnsForMember(row)).toEqual(row)
	})

	it('une rangée faite seulement du bloc visiteur devient vide', () => {
		expect(columnsForMember([col('b', 12, 'join-card')])).toEqual([])
	})

	it('une largeur tablette choisie à la main grandit aussi, sans dépasser 12', () => {
		const out = columnsForMember([col('a', 8, 'recent-threads', { span_md: 8 }), col('b', 4, 'join-card', { span_md: 4 })])
		expect(out[0].span_md).toBe(12)
		expect(out[0].span_sm).toBeUndefined()
	})
})

const lire = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

describe('câblage', () => {
	it('la grille de l’accueil filtre les colonnes pour un membre connecté, jamais dans l’éditeur', () => {
		const g = lire('../components/homepage/GridRenderer.svelte')
		expect(g).toContain('{#each columnsFor(row) as col, colIdx (col.id)}')
		expect(g).toMatch(/if \(editMode \|\| blockChrome \|\| !user\) return row\.columns/)
	})

	it('les dates relatives ne s’écrivent plus « -9 h » (style court, pas « narrow »)', () => {
		for (const f of ['RecentThreads', 'ArticleSlideshow']) {
			const w = lire(`../components/homepage/widgets/${f}.svelte`)
			expect(w).not.toMatch(/style: 'narrow'/)
			expect(w).toMatch(/style: 'short'/)
		}
		expect(new Intl.RelativeTimeFormat('fr', { numeric: 'auto', style: 'short' }).format(-9, 'hour')).toMatch(/^il y a\s9\sh$/u)
	})

	it('les fichiers touchés compilent (un commentaire mal placé avait cassé une ligne)', () => {
		for (const f of ['../components/homepage/GridRenderer.svelte', '../components/homepage/widgets/RecentThreads.svelte', '../components/homepage/widgets/ArticleSlideshow.svelte']) {
			expect(() => compile(lire(f), { filename: f })).not.toThrow()
		}
	})
})

describe('boutons « Rejoindre » et « Se connecter » cachés aux membres connectés', () => {
	const join = { text: 'Rejoindre la compagnie', href: '/auth/register' }
	const forum = { text: 'Visiter le forum', href: '/forum' }

	it('reconnaît les liens réservés aux visiteurs, et seulement eux', () => {
		for (const h of ['/auth/register', '/auth/login', '/auth/register?ref=accueil', 'https://wildlands.nodyx.org/auth/login/'])
			expect(isGuestLink(h)).toBe(true)
		for (const h of ['/forum', '/auth/forgot-password', '/about', '#rejoindre', ''])
			expect(isGuestLink(h)).toBe(false)
	})

	it('visiteur : les deux boutons, rôles inchangés', () => {
		expect(shownButtons(join, forum, false)).toEqual([{ ...join, main: true }, { ...forum, main: false }])
	})

	it('membre : « Rejoindre » disparaît et « Visiter le forum » devient le bouton principal', () => {
		expect(shownButtons(join, forum, true)).toEqual([{ ...forum, main: true }])
	})

	it('membre : un bloc sans bouton d’inscription ne change pas', () => {
		const news = { text: 'Les nouveautés', href: '/forum/annonces' }
		expect(shownButtons(news, forum, true)).toEqual([{ ...news, main: true }, { ...forum, main: false }])
	})

	it('un bouton sans texte ou sans lien n’apparaît pas', () => {
		expect(shownButtons({ text: '', href: '/forum' }, forum, false)).toEqual([{ ...forum, main: false }])
	})

	it('câblage : l’affiche, la vitrine et l’en-tête appliquent la règle', () => {
		for (const f of ['Affiche', 'Vitrine']) {
			const w = lire(`../components/homepage/widgets/${f}.svelte`)
			expect(w).toContain('shownButtons(')
			expect(w).toContain('!!user')
			expect(w).not.toMatch(/\{#if a?\.?cta\.text && a?\.?cta\.href\}/)
		}
		expect(lire('../components/homepage/widgets/Header.svelte')).toMatch(/ctaVisible = \$derived\(.*!\(user && isGuestLink\(ctaUrl\)\)\)/)
	})

	it('les trois blocs compilent sans avertissement (styles des boutons conservés)', () => {
		for (const f of ['Affiche', 'Vitrine', 'Header']) {
			const p = `../components/homepage/widgets/${f}.svelte`
			expect(compile(lire(p), { filename: p }).warnings.map(w => w.code)).toEqual([])
		}
	})
})
