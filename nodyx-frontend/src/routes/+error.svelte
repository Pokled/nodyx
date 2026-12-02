<script lang="ts">
	// Page d'erreur de tout le site. Avant : la page brute de SvelteKit, « 404 » et un
	// message collés en haut à gauche, police du navigateur, aucun moyen de repartir, et
	// un message tantôt français tantôt anglais (« Not Found » pour un francophone).
	// Le texte suit le CODE, traduit ; le message brut de chaque page n'est pas affiché
	// (dette i18n des messages d'erreur écrits en dur). Le calendrier garde sa page à lui.
	import { page } from '$app/state';
	import { t } from '$lib/i18n';
	const tFn = $derived($t);
	const kind = $derived(page.status === 404 ? 'not_found' : page.status === 403 ? 'forbidden' : 'error');
	const loggedIn = $derived(!!(page.data as { user?: unknown })?.user);
	// Clés écrites en toutes lettres (pas de clé construite) : qu'un outil les retrouve au grep.
	const titleKey = $derived(kind === 'not_found' ? 'errpage.not_found_title' : kind === 'forbidden' ? 'errpage.forbidden_title' : 'errpage.error_title');
	const textKey  = $derived(kind === 'not_found' ? 'errpage.not_found_text'  : kind === 'forbidden' ? 'errpage.forbidden_text'  : 'errpage.error_text');
</script>

<svelte:head><title>{tFn(titleKey)}</title></svelte:head>

<div class="flex-1 flex items-center justify-center px-4 py-16">
	<div class="max-w-md w-full rounded-2xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-8 text-center">
		<div class="mx-auto mb-4 w-14 h-14 rounded-full flex items-center justify-center bg-[color-mix(in_srgb,var(--nx-header-accent)_14%,transparent)] text-[var(--nx-header-accent)]" aria-hidden="true">
			{#if kind === 'not_found'}
				<svg class="w-7 h-7" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path stroke-linecap="round" d="M20 20l-4-4M9 9l4 4M13 9l-4 4"/></svg>
			{:else if kind === 'forbidden'}
				<svg class="w-7 h-7" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path stroke-linecap="round" d="M8 11V7a4 4 0 018 0v4"/></svg>
			{:else}
				<svg class="w-7 h-7" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v4m0 4h.01M10.3 3.9L2.4 17.5A2 2 0 004.1 20.5h15.8a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z"/></svg>
			{/if}
		</div>
		<h1 class="text-lg font-semibold text-[var(--nx-text)] mb-2">{tFn(titleKey)}</h1>
		<p class="text-sm text-[var(--nx-text-muted)] mb-6">{tFn(textKey)}</p>
		<div class="flex flex-wrap justify-center gap-2">
			<a href="/" class="px-4 py-2 rounded-lg bg-[var(--nx-header-accent)] text-white text-sm font-medium">{tFn('errpage.home')}</a>
			{#if kind === 'error'}
				<button type="button" onclick={() => location.reload()} class="px-4 py-2 rounded-lg border border-[var(--nx-border)] text-sm text-[var(--nx-text)]">{tFn('errpage.retry')}</button>
			{:else if !loggedIn}
				<a href="/auth/login?redirectTo={encodeURIComponent(page.url.pathname)}" class="px-4 py-2 rounded-lg border border-[var(--nx-border)] text-sm text-[var(--nx-text)]">{tFn('auth.login_link')}</a>
			{/if}
		</div>
		<p class="mt-6 text-xs text-[var(--nx-text-muted)]">{tFn('errpage.code', { status: String(page.status) })}</p>
	</div>
</div>
