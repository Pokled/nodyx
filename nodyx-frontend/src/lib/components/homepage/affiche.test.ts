import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import fr from '$lib/locales/fr.json'
import en from '$lib/locales/en.json'
import { catalogEntry } from '$lib/homepage/catalog'
import { K, AFFICHE_SCHEMA, afficheOf, afficheAnatomy, afficheChecks, afficheStarter } from './plugins/afficheSchema'

const ctx = { categories: {}, threads: 0, events: 0 }
const IMG = '/uploads/assets/abc.webp'

describe('bloc Grande affiche', () => {
	it('est inscrit dans le registre et dans le catalogue « Accueillir »', () => {
		const registre = readFileSync(resolve(__dirname, 'plugins/index.ts'), 'utf-8')
		expect(registre).toContain("import affiche            from './affiche'")
		expect(registre).toContain('[affiche.id]:            affiche,')
		expect(catalogEntry('affiche')?.group).toBe('welcome')
	})

	it('son identifiant est réservé côté cœur : aucune extension ne peut le prendre', () => {
		const coeur = readFileSync(resolve(__dirname, '../../../../../nodyx-core/src/extensions/reserved.ts'), 'utf-8')
		expect(coeur).toContain("'affiche',")
	})

	it('chaque libellé, aide, exemple et choix est une clé traduite en français ET en anglais', () => {
		const textes = [
			`${K}label`, `${K}desc`, 'hpe.cat.affiche.name', 'hpe.cat.affiche.desc',
			...AFFICHE_SCHEMA.flatMap(f => [f.label, f.hint, f.example, ...(f.options ?? []).map(o => o.label)].filter((x): x is string => !!x)),
			...afficheAnatomy().flatMap(l => [l.labelKey, l.textKey]),
			...afficheChecks({}, ctx).flatMap(c => [c.titleKey, c.textKey, c.actionKey ?? '']).filter(Boolean),
			...afficheChecks({ img: IMG }, ctx).flatMap(c => [c.titleKey, c.textKey, c.actionKey ?? '']).filter(Boolean),
		]
		expect(textes.length).toBeGreaterThan(30)
		for (const k of textes) {
			expect((fr as Record<string, string>)[k], `fr ${k}`).toBeTruthy()
			expect((en as Record<string, string>)[k], `en ${k}`).toBeTruthy()
		}
	})

	it('ne laisse passer que des adresses sûres (image et boutons)', () => {
		const a = afficheOf({ img: 'javascript:alert(1)', cta_text: 'Go', cta_url: 'javascript:alert(1)', cta2_text: 'Ok', cta2_url: '//autre-site.example' })
		expect(a.src).toBe('')
		expect(a.cta.href).toBe('')
		expect(a.cta2.href).toBe('')
		expect(afficheOf({ img: IMG, cta_url: '/forum' })).toMatchObject({ src: IMG, cta: { href: '/forum' } })
	})

	it('borne les choix : un focus ou une hauteur inconnus reviennent au défaut', () => {
		expect(afficheOf({ focus: 'gauche', hauteur: 'géante' })).toMatchObject({ focus: 'centre', hauteur: 'grande' })
		expect(afficheOf({ focus: 'haut', hauteur: 'moyenne' })).toMatchObject({ focus: 'haut', hauteur: 'moyenne' })
	})

	it('avant de publier : signale l’image manquante, puis la description manquante', () => {
		expect(afficheChecks({}, ctx).map(c => c.titleKey)).toEqual(['hpe.check.affiche_img'])
		expect(afficheChecks({ img: IMG }, ctx).map(c => [c.level, c.titleKey])).toEqual([['info', 'hpe.check.affiche_alt']])
		expect(afficheChecks({ img: IMG, alt: 'La compagnie sous la lune' }, ctx)).toEqual([])
	})

	it('avant de publier : un bouton écrit sans lien est signalé', () => {
		const c = afficheChecks({ img: IMG, alt: 'x', cta_text: 'Jouer', cta2_text: 'Voir', cta2_url: '/forum' }, ctx)
		expect(c).toHaveLength(1)
		expect(c[0]).toMatchObject({ titleKey: 'hpe.check.button_nolink', vars: { label: 'Jouer' }, field: 'cta_url' })
	})

	it('le contenu de départ a un titre et un bouton qui mène quelque part', () => {
		const s = afficheStarter(k => `«${k}»`)
		expect(s.title).toBe(`«${K}title_ph»`)
		expect(s.cta_url).toBe('/auth/register')
	})
})
