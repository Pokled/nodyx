import type { WidgetPlugin } from './_types'
import Vitrine from '../widgets/Vitrine.svelte'
import { K, VITRINE_SCHEMA, vitrineAnatomy, normalizeVitrine, vitrineStarter, vitrineChecks } from './vitrineSchema'

const plugin: WidgetPlugin = {
	id:        'vitrine',
	label:     `${K}label`,
	icon:      '🖼️',
	desc:      `${K}desc`,
	family:    'community',
	phase:     1,
	component: Vitrine,
	schema:    VITRINE_SCHEMA,
	anatomy:   vitrineAnatomy,
	normalize: normalizeVitrine,
	starter:   vitrineStarter,
	checks:    vitrineChecks,
}

export default plugin
