<script lang="ts">
	// « Tu fais quoi, toi ? » (lot L5, maquette builder-maquette) : un onglet par métier ; chacun
	// montre sa phrase, sa photo et ses espaces sur le forum, avec leur nombre de sujets lu dans
	// Nodyx. Couleurs, police et arrondi : ceux de la grille (base de design quand elle la suit).
	import { t } from '$lib/i18n'
	import { metiersOf } from '../plugins/metiersSchema'
	import { safeImg } from './vitrineUrls'

	let { config = {}, instance = {} }: { config?: Record<string, unknown>; instance?: Record<string, unknown>; user?: unknown } = $props()
	const tFn = $derived($t)

	const title = $derived(typeof config.title === 'string' ? config.title.trim() : '')
	const metiers = $derived(metiersOf(config))
	const cats = $derived(new Map(((instance.categories as { slug: string; name: string; thread_count?: number }[]) ?? []).map(c => [c.slug, c])))
	let active = $state(0)
	const current = $derived(metiers[Math.min(active, metiers.length - 1)])
	// Le même identifiant au rendu serveur et dans le navigateur (relie onglets et panneau)
	const uid = $props.id()
</script>

{#if metiers.length}
	<section class="mt-c">
		<div class="mt">
			{#if title}<h2 class="mt-h">{title}</h2>{/if}
			<div class="mt-tabs" role="tablist" aria-label={title || undefined}>
				{#each metiers as m, i (i)}
					<!-- data-aff : l'éditeur ouvre les réglages de CET onglet au clic (R6) -->
					<button type="button" role="tab" id="mt-{uid}-t{i}" aria-controls="mt-{uid}-p" aria-selected={i === active} tabindex={i === active ? 0 : -1} data-aff={i}
						onclick={() => (active = i)}
						onkeydown={e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); active = (active + (e.key === 'ArrowRight' ? 1 : -1) + metiers.length) % metiers.length; (e.currentTarget.parentElement?.children[active] as HTMLElement | undefined)?.focus() } }}>{m.name}</button>
				{/each}
			</div>
			{#if current}
				<div class="mt-p" id="mt-{uid}-p" role="tabpanel" aria-labelledby="mt-{uid}-t{active}">
					<div>
						<h3 class="mt-name">{current.name}</h3>
						{#if current.text}<p class="mt-text">{current.text}</p>{/if}
						{#if current.categories.length}
							<ul class="mt-spaces">
								{#each current.categories as slug (slug)}
									{@const c = cats.get(slug)}
									{#if c}
										<li><a href="/forum/{encodeURIComponent(c.slug)}"><b>{c.name}</b><small>{c.thread_count ? tFn('hpe.topics_n', { n: String(c.thread_count) }) : tFn('hpw.metiers.no_topic')}</small></a></li>
									{/if}
								{/each}
							</ul>
						{/if}
					</div>
					<figure class="mt-fig">
						{#if safeImg(current.img)}<img src={safeImg(current.img)} alt="" loading="lazy" />{/if}
					</figure>
				</div>
			{/if}
		</div>
	</section>
{/if}

<style>
	.mt-c { container-type: inline-size; }
	.mt { padding: 32px 0; color: var(--nt); }
	.mt-h { margin: 0 0 16px; font-size: clamp(22px, 2.6cqi, 30px); line-height: 1.15; letter-spacing: -.01em; font-weight: 700; color: var(--nt); }
	.mt-tabs { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 18px; }
	.mt-tabs button {
		border: var(--nbw, 1px) solid var(--nborder); background: var(--nc); color: var(--ntm);
		border-radius: 999px; padding: 6px 14px; font: 500 14px var(--nfont, inherit); cursor: pointer;
	}
	.mt-tabs button:hover { color: var(--nt); }
	.mt-tabs button[aria-selected='true'] { background: var(--nt); border-color: var(--nt); color: var(--nx-surface, #fff); }
	.mt-tabs button:focus-visible { outline: 2px solid var(--np); outline-offset: 2px; }
	.mt-p { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 24px; align-items: start; }
	.mt-name { font-size: 22px; font-weight: 700; margin: 0 0 6px; color: var(--nt); }
	.mt-text { margin: 0 0 14px; color: var(--ntm); line-height: 1.55; }
	.mt-spaces { list-style: none; margin: 0; padding: 0; border: var(--nbw, 1px) solid var(--nborder); border-radius: var(--nr, 8px); overflow: hidden; }
	.mt-spaces li + li { border-top: var(--nbw, 1px) solid var(--nborder); }
	.mt-spaces a { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; padding: 10px 14px; background: var(--nc); color: var(--nt); text-decoration: none; }
	.mt-spaces a:hover { background: var(--nx-header-accent-soft, var(--nc)); }
	.mt-spaces a:focus-visible { outline: 2px solid var(--np); outline-offset: -2px; }
	.mt-spaces small { color: var(--ntm); white-space: nowrap; }
	.mt-fig { margin: 0; }
	.mt-fig img { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; display: block; border-radius: var(--nr, 8px); }
	@container (max-width: 560px) { .mt-p { grid-template-columns: minmax(0, 1fr); } }
</style>
