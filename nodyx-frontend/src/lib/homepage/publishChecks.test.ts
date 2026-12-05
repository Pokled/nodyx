import { describe, it, expect } from 'vitest'
import { publishChecks, checkCategories, brokenLink, fieldTarget, type CheckPlugin } from './publishChecks'
import type { EditorBlock } from './editorModel'
import type { CheckContext } from '$lib/components/homepage/plugins/_types'
import { recentThreadsChecks } from '$lib/components/homepage/plugins/recentThreadsChecks'
import { VITRINE_SCHEMA, vitrineChecks, normalizeVitrine } from '$lib/components/homepage/plugins/vitrineSchema'
import { METIERS_SCHEMA, metiersChecks } from '$lib/components/homepage/plugins/metiersSchema'

const ctx: CheckContext = {
	categories: checkCategories([
		{ id: 'u-1', slug: 'bienvenue', name: 'Bienvenue', thread_count: 0 },
		{ id: 'u-2', slug: 'godot', name: 'Godot', thread_count: 4, children: [{ id: 'u-3', slug: 'shaders', name: 'Shaders', thread_count: 0 }] },
	]),
	threads: 4,
	events: 0,
}

const PLUGINS: Record<string, CheckPlugin> = {
	'recent-threads': { schema: [{ key: 'category_id', type: 'category', label: 'x' }], checks: recentThreadsChecks },
	vitrine: { schema: VITRINE_SCHEMA, checks: vitrineChecks, normalize: normalizeVitrine },
	metiers: { schema: METIERS_SCHEMA, checks: metiersChecks },
	'stats-bar': { schema: [] },
}
let n = 0
const bloc = (widget: string, config: Record<string, unknown>, more: Partial<EditorBlock> = {}): EditorBlock =>
	({ id: `b${++n}`, widget, config, span: 12, extra: {}, row: {}, startsRow: true, ...more } as EditorBlock)
const run = (blocks: EditorBlock[], c = ctx) => publishChecks(blocks, c, w => PLUGINS[w] ?? null, b => `nom-${b.widget}`)
const keys = (blocks: EditorBlock[], c = ctx) => run(blocks, c).map(p => p.titleKey)

describe('Avant de publier', () => {
	it('catégorie vide : alerte, par nom d’adresse comme par identifiant', () => {
		const a = run([bloc('recent-threads', { category_id: 'bienvenue' })])[0]
		expect(a).toMatchObject({ kind: 'warning', titleKey: 'hpe.check.cat_empty', field: 'category_id', vars: { cat: 'Bienvenue', block: 'nom-recent-threads' } })
		expect(keys([bloc('recent-threads', { category_id: 'u-1' })])).toContain('hpe.check.cat_empty')
	})
	it('sous-catégorie vide reconnue, catégorie pleine sans alerte', () => {
		expect(keys([bloc('recent-threads', { category_id: 'shaders' })])).toContain('hpe.check.cat_empty')
		expect(keys([bloc('recent-threads', { category_id: 'godot' })])).not.toContain('hpe.check.cat_empty')
	})
	it('catégorie disparue, et forum vide sans catégorie', () => {
		expect(keys([bloc('recent-threads', { category_id: 'effacee' })])).toContain('hpe.check.cat_gone')
		expect(keys([bloc('recent-threads', { category_id: '' })], { ...ctx, threads: 0 })).toContain('hpe.check.forum_empty')
		expect(keys([bloc('recent-threads', { category_id: '' })])).not.toContain('hpe.check.forum_empty')
	})
	it('liste des catégories inconnue (coupure) : aucune fausse alerte', () => {
		const vide = { categories: {}, threads: 4, events: 0 }
		expect(keys([bloc('recent-threads', { category_id: 'godot' })], vide)).not.toContain('hpe.check.cat_gone')
		expect(keys([bloc('vitrine', { title: 't', cta_text: 'Go', cta_url: '/forum/godot', tiles: [] })], vide)).not.toContain('hpe.check.link')
	})
	it('vitrine : affiche sans image et bouton sans adresse, avec le bon réglage à ouvrir', () => {
		const p = run([bloc('vitrine', { title: 't', cta_text: 'Présenter', cta_url: '', tiles: [{ img: '/uploads/a.png', title: 'A' }, { img: '', title: 'Orbe' }] })])
		expect(p.find(x => x.titleKey === 'hpe.check.tile_img')).toMatchObject({ field: 'tiles.1.img', vars: { tile: 'Orbe' } })
		expect(p.find(x => x.titleKey === 'hpe.check.button_nolink')).toMatchObject({ field: 'cta_url', vars: { label: 'Présenter' } })
	})
	it('liens : catégorie inexistante et adresse refusée sont cassées, page existante non', () => {
		expect(brokenLink('/forum/godot', ctx)).toBe(false)
		expect(brokenLink('/forum/shaders/', ctx)).toBe(false)
		expect(brokenLink('/forum/nulle-part', ctx)).toBe(true)
		expect(brokenLink('javascript:alert(1)', ctx)).toBe(true)
		expect(brokenLink('https://godotengine.org', ctx)).toBe(false)
		const p = run([bloc('vitrine', { title: 't', tiles: [{ img: '/uploads/a.png', title: 'A', link: '/forum/nulle-part' }] })])
		expect(p.find(x => x.titleKey === 'hpe.check.link')).toMatchObject({ field: 'tiles.0.link', vars: { url: '/forum/nulle-part' } })
		expect(p.map(x => x.titleKey)).not.toContain('hpe.check.ok_links')
	})
	it('métiers : onglet sans photo, onglet sans espace ; onglet sans nom ignoré', () => {
		const p = run([bloc('metiers', { items: [{ name: '', img: '', categories: [] }, { name: 'Son', img: '', categories: [] }] })])
		expect(p.find(x => x.titleKey === 'hpe.check.tab_img')).toMatchObject({ field: 'items.1.img', vars: { tab: 'Son' } })
		expect(p.find(x => x.titleKey === 'hpe.check.tab_spaces')).toMatchObject({ field: 'items.1.categories' })
		expect(p.filter(x => x.kind === 'warning')).toHaveLength(2)
	})
	it('bloc masqué : une information, et ses alertes attendent', () => {
		const p = run([bloc('recent-threads', { category_id: 'bienvenue' }, { extra: { hidden: true } })])
		expect(p.map(x => x.titleKey)).toEqual(['hpe.check.empty', 'hpe.check.hidden'])
		expect(p[1].kind).toBe('info')
	})
	it('les alertes d’abord, puis les informations, puis les confirmations', () => {
		const p = run([bloc('stats-bar', {}, { extra: { hidden: true } }), bloc('stats-bar', {}), bloc('recent-threads', { category_id: 'bienvenue' })])
		expect(p.map(x => x.kind)).toEqual(['warning', 'info', 'ok', 'ok'])
	})
	it('les confirmations ne disent que ce qui a été contrôlé', () => {
		// pas de lien : pas de « aucun lien cassé » ; un bloc qui reste côte à côte : pas de « tient sur téléphone »
		const p = keys([bloc('stats-bar', {}, { span: 3 }), bloc('stats-bar', {}, { span: 9, startsRow: false })])
		expect(p).toEqual(['hpe.check.ok_data_n'])
		const q = run([bloc('vitrine', { title: 't', cta_text: 'Go', cta_url: '/forum/godot', tiles: [] })])
		expect(q.find(x => x.titleKey === 'hpe.check.ok_links')?.vars.n).toBe('1')
		expect(q.map(x => x.titleKey)).toContain('hpe.check.ok_phone')
		expect(q.map(x => x.titleKey)).not.toContain('hpe.check.ok_data_1')
	})
	it('page sans bloc : alerte page vide', () => {
		expect(keys([])).toEqual(['hpe.check.empty'])
	})
})

describe('fieldTarget', () => {
	it('lit le chemin d’un réglage', () => {
		expect(fieldTarget('tiles.2.img')).toEqual({ key: 'tiles', index: 2 })
		expect(fieldTarget('category_id')).toEqual({ key: 'category_id', index: null })
		expect(fieldTarget(undefined)).toBeNull()
	})
})
