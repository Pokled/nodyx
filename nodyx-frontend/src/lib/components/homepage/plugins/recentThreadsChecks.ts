import type { CheckContext, WidgetCheck } from './_types'

// « Avant de publier » pour Sujets récents. Le bloc lit les sujets de la seule catégorie
// choisie (sans ses sous-catégories, routes/instance.ts /threads/recent), comme le compteur
// thread_count : une catégorie à 0 donne bien un bloc vide.
const C = 'hpe.check.'

export function recentThreadsChecks(config: Record<string, unknown>, ctx: CheckContext): WidgetCheck[] {
	const id = typeof config.category_id === 'string' ? config.category_id.trim() : ''
	if (!id) return ctx.threads === 0 ? [{ level: 'warning', titleKey: `${C}forum_empty`, textKey: `${C}forum_empty_text` }] : []
	const known = Object.keys(ctx.categories).length > 0
	const cat = ctx.categories[id]
	if (!cat) return known ? [{ level: 'warning', titleKey: `${C}cat_gone`, textKey: `${C}cat_gone_text`, actionKey: `${C}cat_action`, field: 'category_id' }] : []
	if (cat.threads === 0) return [{ level: 'warning', titleKey: `${C}cat_empty`, textKey: `${C}cat_empty_text`, vars: { cat: cat.name }, actionKey: `${C}cat_action`, field: 'category_id' }]
	return []
}
