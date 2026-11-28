import type { WidgetPlugin } from './_types'
import Etapes from '../widgets/Etapes.svelte'
import { K, ETAPES_SCHEMA, etapesAnatomy, etapesStarter } from './etapesSchema'

const plugin: WidgetPlugin = {
	id:        'etapes',
	label:     `${K}label`,
	icon:      '🪜',
	desc:      `${K}desc`,
	family:    'community',
	phase:     1,
	component: Etapes,
	schema:    ETAPES_SCHEMA,
	anatomy:   etapesAnatomy,
	starter:   etapesStarter,
}

export default plugin
