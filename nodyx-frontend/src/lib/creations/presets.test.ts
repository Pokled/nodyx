import { describe, it, expect } from 'vitest'
import fr from '$lib/locales/fr.json'
import en from '$lib/locales/en.json'
import { PRESET_IDS, presetConfig } from './presets'

// Lot C4a : chaque point de départ, dans chaque langue, doit passer la validation du cœur
// (services/creations/config.ts, validateConfig) : sinon l'admin choisirait un point de départ
// impossible à enregistrer. Les limites ci-dessous sont celles du cœur (LIMITS).
const L = { types: 12, typeName: 40, typeShort: 24, quick: 4, tools: 200, toolName: 40, families: 6, familyName: 40, items: 20, needName: 40, fields: 8, fieldName: 40, options: 30, optionName: 40 }
const KEY_RE = /^[a-z0-9][a-z0-9-]{0,23}$/
const ICONS = ['manette', 'cube', 'note', 'cle', 'etincelle', 'camera', 'pinceau', 'livre', 'micro', 'film', 'code', 'globe']
const uniqueCI = (l: string[]) => new Set(l.map(s => s.toLowerCase())).size === l.length
const okLabel = (s: string, max: number) => typeof s === 'string' && s.trim().length > 0 && s.length <= max && !/[<>]/.test(s)

for (const [lang, dict] of [['fr', fr], ['en', en]] as const) {
	const t = (k: string) => {
		const v = (dict as Record<string, string>)[k]
		if (typeof v !== 'string') throw new Error(`clé manquante ${k}`)
		return v
	}
	describe(`points de départ (${lang})`, () => {
		for (const id of PRESET_IDS) {
			it(`${id} passe la validation du cœur`, () => {
				const c = presetConfig(id, t)
				expect(c.types.length).toBeGreaterThan(0)
				expect(c.types.length).toBeLessThanOrEqual(L.types)
				expect(new Set(c.types.map(x => x.key)).size).toBe(c.types.length)
				for (const ty of c.types) {
					expect(ty.key).toMatch(KEY_RE)
					expect(ICONS).toContain(ty.icon)
					expect(okLabel(ty.name, L.typeName), ty.name).toBe(true)
					expect(okLabel(ty.short, L.typeShort), ty.short).toBe(true)
				}
				expect(c.tools.quick.length).toBeLessThanOrEqual(L.quick)
				expect(uniqueCI(c.tools.quick) && uniqueCI(c.tools.all)).toBe(true)
				for (const x of [...c.tools.quick, ...c.tools.all]) expect(okLabel(x, L.toolName), x).toBe(true)
				expect(c.needs.families.length).toBeLessThanOrEqual(L.families)
				for (const f of c.needs.families) {
					expect(okLabel(f.name, L.familyName), f.name).toBe(true)
					expect(f.items.length).toBeGreaterThan(0)
					expect(f.items.length).toBeLessThanOrEqual(L.items)
					expect(uniqueCI(f.items)).toBe(true)
					for (const i of f.items) expect(okLabel(i, L.needName), i).toBe(true)
				}
				expect(c.fields.length).toBeLessThanOrEqual(L.fields)
				const keys = new Set(c.types.map(x => x.key))
				for (const f of c.fields) {
					expect(f.id).toMatch(KEY_RE)
					expect(okLabel(f.name, L.fieldName)).toBe(true)
					expect(f.options.length).toBeLessThanOrEqual(L.options)
					expect(uniqueCI(f.options)).toBe(true)
					for (const o of f.options) expect(okLabel(o, L.optionName), o).toBe(true)
					expect(f.types.length).toBeGreaterThan(0)
					for (const k of f.types) expect(keys.has(k), k).toBe(true)
				}
			})
		}
	})
}

describe('le point de départ « Jeu vidéo » est celui de la maquette Polygone', () => {
	it('six types, quatre outils en un clic, « Des mains en plus » demande les conditions', () => {
		const c = presetConfig('game', k => (fr as Record<string, string>)[k])
		expect(c.types.map(x => x.name)).toEqual(['Un jeu', 'Du 3D ou des assets', 'De la musique ou du son', 'Un outil ou un logiciel', 'Un effet, un shader', 'Ta chaîne, tes lives'])
		expect(c.tools.quick).toEqual(['Godot', 'Unity', 'Unreal', 'Blender'])
		expect(c.needs.families.find(f => f.name === 'Des mains en plus')?.terms).toBe(true)
	})
})
