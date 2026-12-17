<script lang="ts">
	import type { PageData } from './$types'
	import { page } from '$app/state'
	import { t, locale } from '$lib/i18n'
	import { onMount } from 'svelte'
	import LinkCard from '$lib/components/LinkCard.svelte'
	import { splitSoleLinkBlocks } from '$lib/linkCards'
	import { mentionChips } from '$lib/actions/mentionChips'
	import { placeChips } from '$lib/actions/placeChips'

	const tFn = $derived($t)

	let { data }: { data: PageData } = $props()

	const pg = $derived(data.wikiPage)

	// D48 (« Nodyx relié ») : un lien Nodyx seul sur sa ligne devient une carte, à sa place.
	// Le serveur rend le lien (lecture sans JavaScript, moteurs de recherche) ; dans le
	// navigateur, la carte prend sa place une fois affichée. Découpage identique côté
	// serveur et navigateur (page.url.origin) : pas d'écart à l'hydratation.
	const blocks = $derived(splitSoleLinkBlocks(pg?.content ?? '', page.url.origin))
	let mounted = $state(false)
	onMount(() => { mounted = true })
	let cardShown = $state(new Set<string>())
	function setShown(key: string, on: boolean) {
		if (cardShown.has(key) === on) return
		const next = new Set(cardShown)
		if (on) next.add(key); else next.delete(key)
		cardShown = next
	}
	const canEdit = $derived(
		data.user?.role === 'owner' ||
		data.user?.role === 'admin' ||
		data.user?.role === 'moderator' ||
		data.user?.username === pg?.author_username
	)

	function formatDate(iso: string) {
		return new Date(iso).toLocaleDateString($locale, {
			day: 'numeric', month: 'long', year: 'numeric',
		})
	}

	async function deletePage() {
		if (!confirm(tFn('wiki_view.confirm_delete', { title: pg.title }))) return
		const token = page.data.token as string | null
		const res = await fetch(`/api/v1/wiki/${pg.slug}`, {
			method: 'DELETE',
			headers: token ? { Authorization: `Bearer ${token}` } : {},
		})
		if (res.ok) window.location.href = '/wiki'
	}
</script>

<svelte:head>
	<title>{pg?.title ?? 'Wiki'} · {data.communityName}</title>
	<meta name="description" content={pg?.excerpt ?? ''} />
</svelte:head>

<div class="w-full min-w-0 max-w-3xl mx-auto py-8 px-4">

	<!-- Breadcrumb -->
	<div class="flex min-w-0 items-center gap-2 text-sm text-[var(--nx-text-muted)] mb-6">
		<a href="/wiki" class="hover:text-[var(--nx-text)] transition-colors">Wiki</a>
		{#if pg?.category}
			<span>/</span>
			<a href="/wiki?category={encodeURIComponent(pg.category)}"
			   class="hover:text-[var(--nx-text)] transition-colors text-amber-500/70">{pg.category}</a>
		{/if}
		<span>/</span>
		<span class="text-[var(--nx-text-muted)] truncate">{pg?.title}</span>
	</div>

	<!-- Title + actions -->
	<div class="flex items-start justify-between gap-4 mb-6">
		<h1 class="text-2xl font-bold text-[var(--nx-text)] leading-tight">{pg?.title}</h1>
		{#if canEdit}
			<div class="flex items-center gap-2 shrink-0">
				<a href="/wiki/{pg.slug}/edit"
				   class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--nx-surface-raised)] hover:bg-[var(--nx-border)] text-[var(--nx-text)] text-xs font-medium transition-colors">
					<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
						      d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
					</svg>
					{tFn('wiki_view.edit')}
				</a>
				{#if data.user?.role === 'owner' || data.user?.role === 'admin' || data.user?.role === 'moderator'}
					<button onclick={deletePage}
					        class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--nx-surface-raised)] hover:bg-[color-mix(in_srgb,var(--nx-bad)_15%,transparent)] text-[var(--nx-text-muted)] hover:text-[var(--nx-bad)] text-xs font-medium transition-colors">
						<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
							      d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
						</svg>
						{tFn('wiki_view.delete')}
					</button>
				{/if}
			</div>
		{/if}
	</div>

	<!-- Meta bar -->
	<div class="flex items-center gap-4 text-xs text-[var(--nx-text-muted)] mb-8 pb-4 border-b border-[var(--nx-border)]">
		<div class="flex items-center gap-1.5">
			{#if pg?.author_avatar}
				<img src={pg.author_avatar} alt="" class="w-5 h-5 rounded-full object-cover" />
			{:else}
				<div class="w-5 h-5 rounded-full bg-[var(--nx-border)] flex items-center justify-center text-[10px] text-[var(--nx-text-muted)]">
					{(pg?.author_username ?? '?')[0].toUpperCase()}
				</div>
			{/if}
			<span>{pg?.author_username ?? tFn('wiki_view.unknown_author')}</span>
		</div>
		<span>{tFn('wiki_view.created', { date: formatDate(pg?.created_at) })}</span>
		{#if pg?.editor_username && pg.editor_username !== pg.author_username}
			<span>{tFn('wiki_view.edited_by', { name: pg.editor_username })}</span>
		{/if}
		<span class="flex items-center gap-1">
			<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
				      d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
				      d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
			</svg>
			{pg?.views !== 1 ? tFn('wiki_view.views_many', { count: pg?.views }) : tFn('wiki_view.views_one', { count: pg?.views })}
		</span>
		{#if pg?.is_public}
			<span class="px-2 py-0.5 rounded-full bg-[color-mix(in_srgb,var(--nx-ok)_12%,transparent)] text-green-500 border border-green-500/20">
				Public
			</span>
		{/if}
	</div>

	<!-- Content — rendered HTML from NodyxEditor -->
	<div class="nodyx-prose" use:mentionChips={{ html: pg?.content ?? '', token: (page.data as any)?.token ?? null, me: (page.data as any)?.user?.id ?? null }} use:placeChips={{ html: pg?.content ?? '', token: (page.data as any)?.token ?? null }}>
		{#each blocks as b, i (`${pg?.id}:${i}`)}
			{@const key = `${pg?.id}:${i}`}
			{#if b.path}
				<div hidden={cardShown.has(key)}>{@html b.html}</div>
				{#if mounted}
					<div class="wiki-card"><LinkCard path={b.path} token={(page.data as any)?.token ?? null} onready={(v) => setShown(key, v)} /></div>
				{/if}
			{:else}
				{@html b.html}
			{/if}
		{/each}
	</div>

	<!-- Back link -->
	<div class="mt-12 pt-6 border-t border-[var(--nx-border)]">
		<a href="/wiki" class="text-sm text-[var(--nx-text-muted)] hover:text-[var(--nx-text)] transition-colors flex items-center gap-1.5">
			<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7" />
			</svg>
			{tFn('wiki_view.back')}
		</a>
	</div>
</div>

<style>
	.wiki-card { margin: 0.9rem 0 1.1rem; }
	.wiki-card :global(.lc-slot) { max-width: 520px; }
</style>
