import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import fr from '$lib/locales/fr.json'
import en from '$lib/locales/en.json'
import type { FieldSchema } from './plugins/_types'
import { K as KM, METIERS_SCHEMA, MAX_METIERS, metiersOf, metiersAnatomy } from './plugins/metiersSchema'
import { K as KE, ETAPES_SCHEMA, MAX_ETAPES, etapesOf, etapesAnatomy } from './plugins/etapesSchema'

const textes = (fs: FieldSchema[]): string[] => fs.flatMap(f => [f.label, f.hint, f.placeholder, f.example, ...textes(f.fields ?? [])].filter((x): x is string => !!x))
const traduit = (k: string) => {
	expect((fr as Record<string, string>)[k], k).toBeTruthy()
	expect((en as Record<string, string>)[k], k).toBeTruthy()
}

describe('« Tu fais quoi, toi ? »', () => {
	it('chaque libellé, aide et exemple est une clé traduite en FR et EN', () => {
		for (const k of [`${KM}label`, `${KM}desc`, `${KM}no_topic`, ...textes(METIERS_SCHEMA), ...metiersAnatomy().flatMap(l => [l.labelKey, l.textKey])]) {
			expect(k.startsWith(KM), k).toBe(true); traduit(k)
		}
	})

	it('un métier sans nom ne s’affiche pas ; catégories en liste propre ; plafond', () => {
		const items = [
			{ name: '  Dev ', text: 'Code', img: '/uploads/a.webp', categories: ['moteurs', '', 3, 'code-et-outils'] },
			{ name: '', text: 'sans nom' },
			{ name: 'Son' },
			...Array.from({ length: 12 }, (_, i) => ({ name: `M${i}` })),
		]
		const m = metiersOf({ items })
		expect(m[0]).toEqual({ name: 'Dev', text: 'Code', img: '/uploads/a.webp', categories: ['moteurs', 'code-et-outils'] })
		expect(m[1]).toEqual({ name: 'Son', text: '', img: '', categories: [] })
		expect(m.length).toBeLessThanOrEqual(MAX_METIERS)
		expect(metiersOf({})).toEqual([])
		expect(metiersOf({ items: 'pas une liste' })).toEqual([])
	})
})

describe('Étapes', () => {
	it('chaque libellé, aide et exemple est une clé traduite en FR et EN', () => {
		for (const k of [`${KE}label`, `${KE}desc`, ...textes(ETAPES_SCHEMA), ...etapesAnatomy().flatMap(l => [l.labelKey, l.textKey])]) {
			expect(k.startsWith(KE), k).toBe(true); traduit(k)
		}
	})

	it('une étape sans titre ne s’affiche pas ; six au plus', () => {
		const e = etapesOf({ items: [{ title: ' Présente-la ', text: 'Cinq minutes.' }, { title: '', text: 'rien' }, ...Array.from({ length: 9 }, (_, i) => ({ title: `E${i}` }))] })
		expect(e[0]).toEqual({ title: 'Présente-la', text: 'Cinq minutes.' })
		expect(e.every(x => x.title)).toBe(true)
		expect(e.length).toBeLessThanOrEqual(MAX_ETAPES)
		expect(etapesOf({})).toEqual([])
	})
})

describe('identifiants réservés côté cœur', () => {
	it('aucune extension ne peut prendre « metiers » ni « etapes »', () => {
		const coeur = readFileSync(resolve(__dirname, '../../../../../nodyx-core/src/extensions/reserved.ts'), 'utf-8')
		expect(coeur).toContain("'metiers',")
		expect(coeur).toContain("'etapes',")
	})
})

import { metiersStarter } from './plugins/metiersSchema'
import { etapesStarter } from './plugins/etapesSchema'
import { vitrineStarter } from './plugins/vitrineSchema'

describe('le contenu de départ d’un bloc ajouté (R11)', () => {
	const t = (k: string) => (fr as Record<string, string>)[k] ?? `MANQUE:${k}`
	it('chaque bloc arrive rempli, dans la langue de l’admin, sans clé non traduite', () => {
		const e = etapesStarter(t), m = metiersStarter(t), v = vitrineStarter(t)
		expect(etapesOf(e).length).toBe(4)
		expect(metiersOf(m).length).toBe(3)
		expect(v.title).toBe('Montre ce que tu crées.')
		expect(JSON.stringify([e, m, v])).not.toContain('MANQUE:')
		for (const k of Object.keys(en as Record<string, string>).filter(k => /^hpw\.(etapes|metiers)\.ex\d/.test(k))) traduit(k)
	})
})
