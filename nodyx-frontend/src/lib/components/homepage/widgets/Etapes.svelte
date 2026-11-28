<script lang="ts">
	// Étapes (lot L5, maquette builder-maquette) : un parcours numéroté pour guider les nouveaux.
	// Les numéros suivent l'ordre de la liste. Couleurs : celles de la grille.
	import { etapesOf } from '../plugins/etapesSchema'

	let { config = {} }: { config?: Record<string, unknown>; instance?: Record<string, unknown>; user?: unknown } = $props()
	const str = (k: string) => (typeof config[k] === 'string' ? (config[k] as string).trim() : '')
	const etapes = $derived(etapesOf(config))
</script>

{#if etapes.length}
	<section class="et-c">
		<div class="et">
			{#if str('title')}<h2 class="et-h">{str('title')}</h2>{/if}
			{#if str('text')}<p class="et-chap">{str('text')}</p>{/if}
			<ol class="et-list">
				{#each etapes as e, i (i)}
					<li data-aff={i}>
						<b>{e.title}</b>
						{#if e.text}<span>{e.text}</span>{/if}
					</li>
				{/each}
			</ol>
		</div>
	</section>
{/if}

<style>
	.et-c { container-type: inline-size; }
	.et { padding: 32px 0; color: var(--nt); }
	.et-h { margin: 0 0 6px; font-size: clamp(22px, 2.6cqi, 30px); line-height: 1.15; letter-spacing: -.01em; font-weight: 700; color: var(--nt); }
	.et-chap { margin: 0 0 20px; max-width: 60ch; font-size: 15px; color: var(--ntm); }
	.et-list { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 14px; counter-reset: et; }
	.et-list li { position: relative; counter-increment: et; padding: 16px; border: var(--nbw, 1px) solid var(--nborder); border-radius: var(--nr, 8px); background: var(--nc); }
	.et-list li::before {
		content: counter(et); display: grid; place-items: center; width: 28px; height: 28px; margin-bottom: 10px;
		border-radius: 50%; background: var(--nx-header-accent-soft, rgb(var(--np-rgb) / .15)); color: var(--np); font-weight: 700;
	}
	.et-list b { display: block; margin-bottom: 4px; font-size: 15px; color: var(--nt); }
	.et-list span { color: var(--ntm); font-size: 14px; line-height: 1.5; }
</style>
