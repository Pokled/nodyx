<script lang="ts">
	// « À venir » (lot L3, maquette « Agenda ») : les prochains événements de l'agenda, du plus
	// proche au plus lointain. L'heure suit la règle du calendrier (showZone) : celle de
	// l'organisateur au rendu serveur, puis celle du visiteur une fois la page chargée.
	import { t, locale } from '$lib/i18n'
	import { viewerZone, showZone } from '$lib/eventTime'
	import { eventParts, type AgendaEvent } from '$lib/homepage/agenda'
	import { agendaCount } from '../plugins/agendaSchema'

	let { config = {}, instance = {} }: { config?: Record<string, unknown>; instance?: Record<string, unknown>; user?: unknown } = $props()
	const tFn = $derived($t)

	const title = $derived(typeof config.title === 'string' ? config.title.trim() : '')
	const events = $derived(((instance.events as AgendaEvent[]) ?? []).slice(0, agendaCount(config)))
	const partsOf = (e: AgendaEvent) => eventParts(e, showZone(e, $viewerZone), $locale)
</script>

<section class="ag-c">
	<div class="ag">
		{#if title}<h2 class="ag-h">{title}</h2>{/if}
		{#if events.length}
			<ul class="ag-list">
				{#each events as e (e.id)}
					{@const p = partsOf(e)}
					<li>
						<a href="/calendar/{encodeURIComponent(e.id)}">
							<span class="ag-date"><b>{p.day}</b><small>{p.month}</small></span>
							<span class="ag-txt">
								<b>{e.title}</b>
								<small>{p.time ? tFn('hpw.agenda.when_time', { day: p.weekday, time: p.time }) : p.weekday}{#if e.location}, {e.location}{/if}</small>
							</span>
						</a>
					</li>
				{/each}
			</ul>
		{:else}
			<!-- R11 : le vide se dit, avec où aller -->
			<p class="ag-empty">{tFn('hpw.agenda.empty')} <a href="/calendar">{tFn('hpw.agenda.open_calendar')}</a></p>
		{/if}
	</div>
</section>

<style>
	.ag-c { container-type: inline-size; }
	.ag { padding: 32px 0; color: var(--nt); }
	.ag-h { margin: 0 0 14px; font-size: clamp(22px, 2.6cqi, 30px); line-height: 1.15; letter-spacing: -.01em; font-weight: 700; color: var(--nt); }
	.ag-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
	.ag-list a { display: grid; grid-template-columns: 52px minmax(0, 1fr); gap: 12px; align-items: center; color: var(--nt); text-decoration: none; border-radius: var(--nr, 8px); }
	.ag-list a:hover .ag-txt b { color: var(--np); }
	.ag-list a:focus-visible { outline: 2px solid var(--np); outline-offset: 2px; }
	.ag-date { text-align: center; line-height: 1.1; padding: 5px 0; border: var(--nbw, 1px) solid var(--nborder); border-radius: var(--nr, 8px); background: var(--nc); }
	.ag-date b { display: block; font-size: 19px; font-weight: 700; }
	.ag-date small { color: var(--ntm); font-size: 12px; }
	.ag-txt { min-width: 0; }
	.ag-txt b { display: block; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; transition: color .15s; }
	.ag-txt small { display: block; color: var(--ntm); font-size: 13px; }
	.ag-empty { margin: 0; color: var(--ntm); }
	.ag-empty a { color: var(--np); }
</style>
