// « Avant de publier » (SPECS/NODYX_EDITEUR_ACCUEIL_CDC.md §3.4, maquette builder-maquette).
// La fenêtre liste les points à regarder, jamais bloquante : c'est l'admin qui décide.
// Chaque point dit ce que le visiteur verra vraiment, et la confirmation n'affirme que ce qui
// a été contrôlé ici (aucune ligne « tout va bien » de décor).
import type { CheckContext, FieldSchema, WidgetCheck } from '$lib/components/homepage/plugins/_types'
import { autoSpanSm } from '$lib/types/homepage'
import { checkLink } from './fields'
import type { EditorBlock } from './editorModel'

export type PointKind = 'warning' | 'info' | 'ok'

export interface PublishPoint {
	kind:       PointKind
	titleKey:   string
	textKey:    string
	vars:       Record<string, string>
	actionKey?: string
	/** Le bloc à choisir quand on clique sur le bouton */
	blockId?:   string
	/** Le réglage à ouvrir (« tiles.2.img ») */
	field?:     string
}

/** Ce que la vérification a besoin de savoir d'un widget. */
export interface CheckPlugin {
	schema:     FieldSchema[]
	checks?:    (config: Record<string, unknown>, ctx: CheckContext) => WidgetCheck[]
	normalize?: (config: Record<string, unknown>) => Record<string, unknown>
}

/** Les blocs qui lisent leurs données dans Nodyx (chiffres, sujets, agenda, salons…). */
const DATA_WIDGETS = new Set(['stats-bar', 'recent-threads', 'agenda', 'now', 'metiers', 'articles-showcase', 'article-slideshow', 'meetup'])

const K = 'hpe.check.'

/** Les catégories rangées par identifiant et par nom d'adresse, sous-catégories comprises. */
export function checkCategories(list: unknown): CheckContext['categories'] {
	const out: CheckContext['categories'] = {}
	const walk = (xs: unknown) => {
		if (!Array.isArray(xs)) return
		for (const c of xs as { id?: string; slug?: string; name?: string; thread_count?: number; children?: unknown }[]) {
			if (!c || typeof c !== 'object') continue
			const v = { name: c.name ?? '', threads: c.thread_count ?? 0 }
			if (c.id) out[c.id] = v
			if (c.slug) out[c.slug] = v
			walk(c.children)
		}
	}
	walk(list)
	return out
}

/** Un lien qui ne mène nulle part : adresse refusée, ou catégorie du forum qui n'existe pas. */
export function brokenLink(v: string, ctx: CheckContext): boolean {
	if (!checkLink(v).ok) return true
	const m = /^\/forum\/([^/?#]+)\/?(?:[?#].*)?$/.exec(v)
	if (!m || !Object.keys(ctx.categories).length) return false
	let slug = m[1]
	try { slug = decodeURIComponent(slug) } catch { return true }
	return !ctx.categories[slug]
}

/** Toutes les adresses d'un bloc : les champs « lien », et ceux des éléments de ses listes. */
function linksOf(schema: FieldSchema[], config: Record<string, unknown>): { field: string; value: string }[] {
	const out: { field: string; value: string }[] = []
	for (const f of schema) {
		const v = config[f.key]
		if (f.type === 'link' && typeof v === 'string' && v.trim()) out.push({ field: f.key, value: v.trim() })
		if (f.type === 'list' && Array.isArray(v)) {
			v.forEach((item, i) => {
				if (!item || typeof item !== 'object') return
				for (const sub of f.fields ?? []) {
					const sv = (item as Record<string, unknown>)[sub.key]
					if (sub.type === 'link' && typeof sv === 'string' && sv.trim()) out.push({ field: `${f.key}.${i}.${sub.key}`, value: sv.trim() })
				}
			})
		}
	}
	return out
}

export function publishChecks(
	blocks: EditorBlock[],
	ctx: CheckContext,
	pluginOf: (widget: string) => CheckPlugin | null,
	nameOf: (b: EditorBlock) => string,
): PublishPoint[] {
	const points: PublishPoint[] = []
	const used = blocks.filter(b => b.widget)
	const visible = used.filter(b => !b.extra.hidden)
	let linkCount = 0
	let brokenCount = 0

	for (const b of used) {
		const block = nameOf(b)
		if (b.extra.hidden) {
			points.push({ kind: 'info', titleKey: `${K}hidden`, textKey: `${K}hidden_text`, vars: { block }, blockId: b.id })
			continue // un bloc masqué n'est pas vu : ses autres points attendront qu'il revienne
		}
		const p = pluginOf(b.widget!)
		if (!p) continue
		const config = p.normalize ? p.normalize(b.config) : b.config
		for (const c of p.checks?.(config, ctx) ?? []) {
			points.push({ kind: c.level, titleKey: c.titleKey, textKey: c.textKey, vars: { ...c.vars, block }, actionKey: c.actionKey, blockId: b.id, field: c.field })
		}
		for (const l of linksOf(p.schema, config)) {
			linkCount++
			if (!brokenLink(l.value, ctx)) continue
			brokenCount++
			points.push({ kind: 'warning', titleKey: `${K}link`, textKey: `${K}link_text`, vars: { block, url: l.value }, actionKey: `${K}link_action`, blockId: b.id, field: l.field })
		}
	}

	if (!visible.length) points.push({ kind: 'warning', titleKey: `${K}empty`, textKey: `${K}empty_text`, vars: {} })

	// Les confirmations : seulement ce qui vient d'être contrôlé
	const data = visible.filter(b => DATA_WIDGETS.has(b.widget!)).length
	if (data) points.push({ kind: 'ok', titleKey: `${K}ok_data_${data > 1 ? 'n' : '1'}`, textKey: `${K}ok_data_text`, vars: { n: String(data) } })
	if (linkCount && !brokenCount) points.push({ kind: 'ok', titleKey: `${K}ok_links`, textKey: `${K}ok_links_text`, vars: { n: String(linkCount) } })
	const stacks = (b: EditorBlock) => ((b.extra as { span_sm?: number }).span_sm ?? autoSpanSm(b.span)) === 12
	if (visible.length && visible.every(stacks)) points.push({ kind: 'ok', titleKey: `${K}ok_phone`, textKey: `${K}ok_phone_text`, vars: {} })

	const order: Record<PointKind, number> = { warning: 0, info: 1, ok: 2 }
	return points.map((p, i) => ({ p, i })).sort((a, b) => order[a.p.kind] - order[b.p.kind] || a.i - b.i).map(x => x.p)
}

/** « tiles.2.img » → la liste à déplier dans les réglages (« tiles », élément 2). */
export function fieldTarget(field: string | undefined): { key: string; index: number | null } | null {
	if (!field) return null
	const [key, i] = field.split('.')
	const n = Number(i)
	return { key, index: i !== undefined && Number.isInteger(n) && n >= 0 ? n : null }
}
