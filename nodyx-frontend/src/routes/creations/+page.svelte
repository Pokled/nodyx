<script lang="ts">
	// La page des créations (lot C3, maquette polygone-maquette, section « Les créations ») :
	// en tête, la phrase et « Présenter mon projet » ; les filtres par type (nom court), « À tester
	// maintenant », « Cherche quelqu'un » ; la grille ; « Voir plus » charge la suite (curseur).
	import { t } from '$lib/i18n'
	import CreationTile from '$lib/components/creations/CreationTile.svelte'
	import { apiQuery, pageHref, chipLabel, type ListFilters } from '$lib/creations/list'

	let { data } = $props()
	const tFn = $derived($t)

	type Item = Record<string, any>
	let more = $state<Item[]>([])
	let next = $state<string | null>(null)
	let loading = $state(false)
	let failed = $state(false)
	// Nouveaux filtres (nouvelle page chargée) : on repart de la première page
	$effect.pre(() => { void data.items; more = []; next = data.next; failed = false })
	const items = $derived([...(data.items as Item[]), ...more])
	const f = $derived(data.filters as ListFilters)
	const withF = (over: Partial<ListFilters>) => pageHref({ ...f, ...over })

	async function loadMore() {
		if (!next) return
		loading = true; failed = false
		try {
			const res = await fetch(`/api/v1/creations${apiQuery(f, next)}`)
			if (!res.ok) { failed = true; return }
			const json = await res.json()
			more = [...more, ...(json.creations ?? [])]
			next = json.next ?? null
		} catch { failed = true } finally { loading = false }
	}
</script>

<svelte:head><title>{tFn('cre.l.title')}</title></svelte:head>

<div class="cl">
	<div class="cl-tete">
		<div><h1>{tFn('cre.l.title')}</h1><p>{tFn('cre.l.intro')}</p></div>
		<div class="cl-act">
			{#if data.loggedIn}<a class="cl-btn" href="/creations/mine">{tFn('cre.l.mine')}</a>{/if}
			<a class="cl-btn cl-btn-p" href={data.loggedIn ? '/creations/new' : '/auth/login?redirectTo=%2Fcreations%2Fnew'}>{tFn('cre.page_new')}</a>
		</div>
	</div>

	<nav class="cl-filtres" aria-label={tFn('cre.l.filters')}>
		<div class="cl-grp">
			<a class="cl-filtre" href={withF({ type: '' })} aria-current={f.type === '' ? 'true' : undefined}>{tFn('cre.l.all')}</a>
			{#each data.config.types as ty (ty.key)}
				<a class="cl-filtre" href={withF({ type: ty.key })} aria-current={f.type === ty.key ? 'true' : undefined}>{chipLabel(ty)}</a>
			{/each}
		</div>
		<div class="cl-grp">
			<a class="cl-filtre" href={withF({ testable: !f.testable })} aria-current={f.testable ? 'true' : undefined}>{tFn('cre.l.testable_now')}</a>
			<a class="cl-filtre" href={withF({ seeking: !f.seeking })} aria-current={f.seeking ? 'true' : undefined}>{tFn('cre.l.seeking')}</a>
		</div>
	</nav>

	{#if items.length}
		<div class="cl-grille">
			{#each items as c (c.id)}
				<CreationTile href="/creations/{encodeURIComponent(c.slug)}" title={c.title} pitch={c.pitch} status={c.status} cover={c.cover_url}
					by={c.studio || c.author?.username || ''} testable={c.testable === true} />
			{/each}
		</div>
		{#if next}
			<div class="cl-plus"><button type="button" class="cl-btn" onclick={loadMore} disabled={loading}>{loading ? tFn('cre.l.loading') : tFn('cre.l.more')}</button></div>
		{/if}
		{#if failed}<p class="cl-vide" role="status">{tFn('cre.l.more_failed')}</p>{/if}
	{:else}
		<div class="cl-vide">
			<p>{tFn(f.type || f.testable || f.seeking ? 'cre.l.empty_filter' : 'cre.l.empty')}</p>
		</div>
	{/if}
</div>

<style>
	.cl { flex: 1 0 auto; width: 100%; max-width: 1240px; margin: 0 auto; padding: 24px 16px 48px; box-sizing: border-box; color: var(--nx-text); container-type: inline-size; }
	.cl-tete { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-end; gap: 12px 24px; margin-bottom: 18px; }
	.cl-tete h1 { margin: 0; font-size: clamp(26px, 3.4cqi, 34px); font-weight: 800; letter-spacing: -.02em; }
	.cl-tete p { margin: 6px 0 0; color: var(--nx-text-muted); max-width: 62ch; }
	.cl-act { display: flex; flex-wrap: wrap; gap: 8px; }
	.cl-btn { display: inline-flex; align-items: center; min-height: 42px; padding: 0 16px; border: 1px solid var(--nx-border); border-radius: var(--nx-r-controle, 0); background: var(--nx-surface); color: var(--nx-text); font: 700 15px var(--nx-font, inherit); text-decoration: none; cursor: pointer; }
	.cl-btn:hover:not(:disabled) { border-color: var(--nx-text-muted); }
	.cl-btn:disabled { opacity: .6; cursor: progress; }
	.cl-btn-p { background: var(--nx-header-accent); border-color: var(--nx-header-accent); color: var(--nx-on-accent, #fff); }
	.cl-btn-p:hover:not(:disabled) { background: var(--nx-header-accent-strong, var(--nx-header-accent)); border-color: var(--nx-header-accent-strong, var(--nx-header-accent)); }
	.cl-btn:focus-visible, .cl-filtre:focus-visible { outline: 2px solid var(--nx-header-accent); outline-offset: 2px; }
	.cl-filtres { display: flex; flex-wrap: wrap; gap: 6px 18px; align-items: center; margin-bottom: 16px; }
	.cl-grp { display: flex; flex-wrap: wrap; gap: 6px; }
	.cl-filtre { display: inline-flex; align-items: center; height: 34px; padding: 0 13px; border-radius: 999px; border: 1px solid var(--nx-border); background: var(--nx-surface); font-size: 14px; font-weight: 600; color: var(--nx-text-muted); text-decoration: none; }
	.cl-filtre:hover { color: var(--nx-text); }
	.cl-filtre[aria-current='true'] { border-color: var(--nx-text); color: var(--nx-text); box-shadow: inset 0 0 0 1px var(--nx-text); }
	/* Au téléphone, les filtres tiennent sur une ligne qu'on fait défiler, d'un bord à l'autre */
	@container (max-width: 640px) {
		.cl-filtres { flex-wrap: nowrap; overflow-x: auto; margin: 0 -16px 16px; padding: 3px 16px; scrollbar-width: none; scroll-padding-inline: 16px; }
		.cl-filtres::-webkit-scrollbar { display: none; }
		.cl-grp { flex-wrap: nowrap; }
		.cl-filtre { flex-shrink: 0; white-space: nowrap; }
	}
	.cl-grille { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
	@container (max-width: 1000px) { .cl-grille { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
	@container (max-width: 720px) { .cl-grille { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
	@container (max-width: 420px) { .cl-grille { grid-template-columns: minmax(0, 1fr); } }
	.cl-plus { display: flex; justify-content: center; margin-top: 22px; }
	.cl-vide { color: var(--nx-text-muted); }
	.cl-vide p { margin: 8px 0 14px; }
</style>
