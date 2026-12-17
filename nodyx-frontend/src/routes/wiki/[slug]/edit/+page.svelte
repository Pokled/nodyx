<script lang="ts">
	import { enhance } from '$app/forms'
	import type { PageData, ActionData } from './$types'
	import NodyxEditor from '$lib/components/editor/NodyxEditor.svelte'
	import { t } from '$lib/i18n'

	const tFn = $derived($t)

	let { data, form }: { data: PageData; form: ActionData } = $props()

	const pg     = $derived(data.wikiPage)
	let saving   = $state(false)
</script>

<svelte:head>
	<title>{tFn('wiki_edit.meta_title', { title: pg?.title })}</title>
</svelte:head>

<div class="w-full min-w-0 max-w-3xl mx-auto py-8 px-4">

	<!-- Breadcrumb -->
	<div class="flex min-w-0 items-center gap-2 text-sm text-[var(--nx-text-muted)] mb-6">
		<a href="/wiki" class="hover:text-[var(--nx-text)] transition-colors">Wiki</a>
		<span>/</span>
		<a href="/wiki/{pg?.slug}" class="hover:text-[var(--nx-text)] transition-colors truncate max-w-48">{pg?.title}</a>
		<span>/</span>
		<span class="text-[var(--nx-text)]">{tFn('wiki_edit.breadcrumb')}</span>
	</div>

	<h1 class="text-xl font-bold text-[var(--nx-text)] mb-6">{tFn('wiki_edit.h1')}</h1>

	{#if form?.error}
		<div class="mb-4 px-4 py-3 rounded-xl bg-[color-mix(in_srgb,var(--nx-bad)_12%,transparent)] border border-red-500/30 text-[var(--nx-bad)] text-sm">
			{form.error}
		</div>
	{/if}

	<form method="POST" use:enhance={() => {
		saving = true
		return async ({ update }) => { await update(); saving = false }
	}} class="space-y-5">

		<!-- Title -->
		<div>
			<label class="block text-xs font-semibold text-[var(--nx-text-muted)] uppercase tracking-wider mb-1.5" for="title">
				{tFn('wiki_new.title_label')} *
			</label>
			<input
				id="title" name="title" required
				value={pg?.title ?? ''}
				class="w-full bg-[var(--nx-surface)]/60 border border-[var(--nx-border)]/60 rounded-xl px-4 py-2.5 text-[var(--nx-text)] text-sm placeholder-[var(--nx-text-muted)] focus:outline-none focus:border-violet-500/60"
			/>
		</div>

		<!-- Category + Public -->
		<div class="flex gap-3 flex-wrap">
			<div class="flex-1 min-w-48">
				<label class="block text-xs font-semibold text-[var(--nx-text-muted)] uppercase tracking-wider mb-1.5" for="category">
					{tFn('wiki_new.category')}
				</label>
				<input
					id="category" name="category"
					value={pg?.category ?? ''}
					placeholder={tFn('wiki_new.category_ph')}
					class="w-full bg-[var(--nx-surface)]/60 border border-[var(--nx-border)]/60 rounded-xl px-4 py-2.5 text-[var(--nx-text)] text-sm placeholder-[var(--nx-text-muted)] focus:outline-none focus:border-violet-500/60"
				/>
			</div>
			<div class="flex items-end pb-0.5">
				<label class="flex items-center gap-2.5 cursor-pointer select-none">
					<input type="checkbox" name="is_public"
					       checked={pg?.is_public ?? false}
					       class="w-4 h-4 rounded border-[var(--nx-border)] bg-[var(--nx-surface-raised)] accent-violet-500" />
					<span class="text-sm text-[var(--nx-text-muted)]">{tFn('wiki_new.public')}</span>
				</label>
			</div>
		</div>

		<!-- Excerpt -->
		<div>
			<label class="block text-xs font-semibold text-[var(--nx-text-muted)] uppercase tracking-wider mb-1.5" for="excerpt">
				{tFn('wiki_new.summary')}
			</label>
			<textarea
				id="excerpt" name="excerpt" rows="2"
				class="w-full bg-[var(--nx-surface)]/60 border border-[var(--nx-border)]/60 rounded-xl px-4 py-2.5 text-[var(--nx-text)] text-sm placeholder-[var(--nx-text-muted)] focus:outline-none focus:border-violet-500/60 resize-none"
			>{pg?.excerpt ?? ''}</textarea>
		</div>

		<!-- Content -->
		<div>
			<span class="block text-xs font-semibold text-[var(--nx-text-muted)] uppercase tracking-wider mb-1.5">
				{tFn('wiki_new.content_label')}
			</span>
			<NodyxEditor name="content" initialContent={pg?.content ?? ''} />
		</div>

		<!-- Submit -->
		<div class="flex items-center justify-end gap-3 pt-2">
			<a href="/wiki/{pg?.slug}" class="px-4 py-2 text-sm text-[var(--nx-text-muted)] hover:text-[var(--nx-text)] transition-colors">
				{tFn('wiki_new.cancel')}
			</a>
			<button type="submit" disabled={saving}
			        class="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors disabled:opacity-50">
				{#if saving}
					<svg class="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
						<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
						<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path>
					</svg>
				{/if}
				{tFn('wiki_edit.save')}
			</button>
		</div>
	</form>
</div>
