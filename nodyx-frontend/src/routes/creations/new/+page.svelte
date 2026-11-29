<script lang="ts">
	// « Présenter mon projet » (lot C2b-1) : le formulaire en 4 étapes, une fiche neuve.
	import { t } from '$lib/i18n'
	import CreationForm from '$lib/components/creations/CreationForm.svelte'
	import { emptyState } from '$lib/creations/form'
	let { data } = $props()
	const tFn = $derived($t)
</script>

<svelte:head><title>{tFn('cre.page_new')}</title></svelte:head>

<div class="cp">
	<h1>{tFn('cre.page_new')}</h1>
	<CreationForm config={data.config} token={data.token ?? ''} userId={data.userId} initial={emptyState(data.config)} />
</div>

<style>
	.cp { flex: 1 0 auto; padding: 24px 16px 48px; max-width: 1240px; width: 100%; margin: 0 auto; box-sizing: border-box; }
	.cp h1 { margin: 0 0 18px; font-size: clamp(24px, 3vw, 32px); font-weight: 700; letter-spacing: -.02em; color: var(--nx-text); }
</style>
