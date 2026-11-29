<script lang="ts">
	// « Mes créations » (lot C3) : mes fiches, avec leur état en clair (brouillon, en relecture,
	// retirée) ; un brouillon s'ouvre dans le formulaire, le reste sur sa page.
	import { t } from '$lib/i18n'
	import CreationTile from '$lib/components/creations/CreationTile.svelte'
	let { data } = $props()
	const tFn = $derived($t)
	type Item = Record<string, any>
	const items = $derived(data.items as Item[])
	const badge = (c: Item) => (c.state === 'draft' ? tFn('cre.l.badge_draft') : c.state === 'held' ? tFn('cre.l.badge_held') : c.state === 'removed' ? tFn('cre.l.badge_removed') : '')
	const href = (c: Item) => (c.state === 'draft' ? `/creations/edit/${encodeURIComponent(c.id)}` : `/creations/${encodeURIComponent(c.slug)}`)
</script>

<svelte:head><title>{tFn('cre.l.mine')}</title></svelte:head>

<div class="cl">
	<div class="cl-tete">
		<div><h1>{tFn('cre.l.mine')}</h1><p>{tFn('cre.l.mine_intro')}</p></div>
		<div class="cl-act"><a class="cl-btn" href="/creations">{tFn('cre.l.all_creations')}</a><a class="cl-btn cl-btn-p" href="/creations/new">{tFn('cre.page_new')}</a></div>
	</div>
	{#if items.length}
		<div class="cl-grille">
			{#each items as c (c.id)}
				<CreationTile href={href(c)} title={c.title} pitch={c.pitch} status={c.status} cover={c.cover_url} by={c.type_label} badge={badge(c)} />
			{/each}
		</div>
	{:else}
		<div class="cl-vide"><p>{tFn('cre.l.mine_empty')}</p><a class="cl-btn cl-btn-p" href="/creations/new">{tFn('cre.page_new')}</a></div>
	{/if}
</div>

<style>
	.cl { flex: 1 0 auto; width: 100%; max-width: 1240px; margin: 0 auto; padding: 24px 16px 48px; box-sizing: border-box; color: var(--nx-text); container-type: inline-size; }
	.cl-tete { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-end; gap: 12px 24px; margin-bottom: 18px; }
	.cl-tete h1 { margin: 0; font-size: clamp(26px, 3.4cqi, 34px); font-weight: 800; letter-spacing: -.02em; }
	.cl-tete p { margin: 6px 0 0; color: var(--nx-text-muted); max-width: 62ch; }
	.cl-act { display: flex; flex-wrap: wrap; gap: 8px; }
	.cl-btn { display: inline-flex; align-items: center; min-height: 42px; padding: 0 16px; border: 1px solid var(--nx-border); border-radius: var(--nx-r-controle, 0); background: var(--nx-surface); color: var(--nx-text); font: 700 15px var(--nx-font, inherit); text-decoration: none; }
	.cl-btn:hover { border-color: var(--nx-text-muted); }
	.cl-btn-p { background: var(--nx-header-accent); border-color: var(--nx-header-accent); color: var(--nx-on-accent, #fff); }
	.cl-btn:focus-visible { outline: 2px solid var(--nx-header-accent); outline-offset: 2px; }
	.cl-grille { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
	@container (max-width: 1000px) { .cl-grille { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
	@container (max-width: 720px) { .cl-grille { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
	@container (max-width: 420px) { .cl-grille { grid-template-columns: minmax(0, 1fr); } }
	.cl-vide { color: var(--nx-text-muted); }
	.cl-vide p { margin: 8px 0 14px; }
</style>
