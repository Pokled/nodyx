import type { WidgetPlugin } from './_types'
import Now from '../widgets/Now.svelte'
import { K, NOW_SCHEMA, nowAnatomy, nowStarter } from './nowSchema'

const plugin: WidgetPlugin = {
	id:        'now',
	label:     `${K}label`,
	icon:      '🎙️',
	desc:      `${K}desc`,
	family:    'community',
	phase:     1,
	component: Now,
	schema:    NOW_SCHEMA,
	anatomy:   nowAnatomy,
	starter:   nowStarter,
}

export default plugin
