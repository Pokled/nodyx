<script lang="ts">
	// Reprendre sa fiche (lot C2b-1) : un brouillon continue là où il s'était arrêté ; une fiche
	// publiée passe par la relecture d'OctoGuard à l'enregistrement ; une fiche en relecture attend.
	import { t } from '$lib/i18n'
	import CreationForm from '$lib/components/creations/CreationForm.svelte'
	import { stateFromFiche } from '$lib/creations/form'
	let { data } = $props()
	const tFn = $derived($t)
	const ficheState = $derived(data.fiche.state as string)
</script>

<svelte:head><title>{tFn('cre.page_edit')}</title></svelte:head>

<div class="cp">
	<h1>{tFn('cre.page_edit')}</h1>
	{#if ficheState === 'held'}
		<p class="cp-note" role="status">{tFn('cre.edit_held')}</p>
	{:else if ficheState === 'removed'}
		<p class="cp-note" role="status">{tFn('cre.edit_removed')}{#if data.fiche.removed_reason} « {data.fiche.removed_reason} »{/if}</p>
	{:else}
		{#key data.fiche.id}
			<CreationForm config={data.config} token={data.token ?? ''} userId={data.userId} initial={stateFromFiche(data.fiche, data.config)}
				ficheId={data.fiche.id as string} published={ficheState === 'published'} />
		{/key}
	{/if}
</div>

<style>
	.cp { flex: 1 0 auto; padding: 24px 16px 48px; max-width: 1240px; width: 100%; margin: 0 auto; box-sizing: border-box; }
	.cp h1 { margin: 0 0 18px; font-size: clamp(24px, 3vw, 32px); font-weight: 700; letter-spacing: -.02em; color: var(--nx-text); }
	.cp-note { max-width: 620px; padding: 16px 18px; border: 1px solid var(--nx-border); border-radius: var(--nx-r-panneau, 10px); background: var(--nx-surface); color: var(--nx-text); }
</style>
