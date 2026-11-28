import type { WidgetPlugin } from './_types'
import Agenda from '../widgets/Agenda.svelte'
import { K, AGENDA_SCHEMA, agendaAnatomy, agendaStarter } from './agendaSchema'

const plugin: WidgetPlugin = {
	id:        'agenda',
	label:     `${K}label`,
	icon:      '📅',
	desc:      `${K}desc`,
	family:    'community',
	phase:     1,
	component: Agenda,
	schema:    AGENDA_SCHEMA,
	anatomy:   agendaAnatomy,
	starter:   agendaStarter,
}

export default plugin
