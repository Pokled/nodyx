<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { navigating } from '$app/state';
	import type { PageData } from './$types';
	import { untrack } from 'svelte';
	import { t, locale } from '$lib/i18n';
	import { viewerZone, showZone } from '$lib/eventTime';
	import { hueFor, initialOf, hostOf, replyCount, cleanExcerpt } from '$lib/reseau';

	const tFn = $derived($t);

	let { data }: { data: PageData } = $props();

	let query = $state(untrack(() => data.q ?? ''));
	let input: HTMLInputElement | undefined = $state();

	$effect(() => { query = data.q ?? ''; });

	// Une recherche part : on montre des lignes grises au lieu d'une page figée.
	const enCours = $derived(navigating.to?.url.pathname === '/discover');
	const estEvenements = $derived(data.type === 'event');
	const aVenir = $derived(data.upcoming === 'true');

	function lien(changes: Record<string, string | null>): string {
		const p = new URLSearchParams();
		const base: Record<string, string | null> = {
			q: data.q || null,
			type: data.type !== 'all' ? data.type : null,
			upcoming: data.upcoming || null,
		};
		for (const [k, v] of Object.entries({ ...base, ...changes })) if (v) p.set(k, v);
		const s = p.toString();
		return s ? `/discover?${s}` : '/discover';
	}

	function chercher(e: Event) {
		e.preventDefault();
		goto(lien({ q: query.trim() || null, page: null }));
	}

	function clearSearch() {
		query = '';
		goto(lien({ q: null, page: null }));
		input?.focus();
	}

	// Dates : dans le fuseau du lecteur (lib/eventTime) ; une journée entière est une date (UTC).
	function zone(allDay = false) { return showZone({ is_all_day: allDay }, $viewerZone); }
	function jour(iso: string, allDay = false) {
		return new Date(iso).toLocaleDateString($locale, { day: 'numeric', timeZone: zone(allDay) });
	}
	function mois(iso: string, allDay = false) {
		return new Date(iso).toLocaleDateString($locale, { month: 'short', timeZone: zone(allDay) });
	}
	function quand(r: any): string {
		const allDay = !!r.is_all_day;
		const date = new Date(r.starts_at).toLocaleDateString($locale, {
			weekday: 'long', day: 'numeric', month: 'long', timeZone: zone(allDay),
			...(new Date(r.starts_at).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
		});
		if (allDay || !$viewerZone) return allDay ? tFn('discover.when_all_day', { date }) : date;
		const time = new Date(r.starts_at).toLocaleTimeString($locale, { hour: '2-digit', minute: '2-digit', timeZone: zone() });
		return tFn('discover.when_time', { date, time });
	}
	function ilYa(iso: string): string {
		const d = new Date(iso), maintenant = new Date();
		const memeJour = (a: Date, b: Date) => a.toDateString() === b.toDateString();
		if (memeJour(d, maintenant)) return tFn('discover.today');
		if (memeJour(d, new Date(maintenant.getTime() - 86_400_000))) return tFn('discover.yesterday');
		return d.toLocaleDateString($locale, {
			day: 'numeric', month: 'short',
			...(d.getFullYear() !== maintenant.getFullYear() ? { year: 'numeric' } : {}),
		});
	}
	function passe(r: any) { return r.starts_at && new Date(r.ends_at ?? r.starts_at).getTime() < Date.now(); }

	function threadUrl(r: any): string {
		const base     = r.instance_url.replace(/\/$/, '');
		const category = r.category_slug ?? r.category_id ?? '';
		const thread   = r.thread_slug ?? r.thread_id;
		return category ? `${base}/forum/${category}/${thread}` : `${base}/forum/${thread}`;
	}
	function eventUrl(r: any): string {
		return `${r.instance_url.replace(/\/$/, '')}/calendar/${r.content_id ?? r.thread_id}`;
	}
	function contentUrl(r: any): string {
		return r.content_type === 'event' ? eventUrl(r) : threadUrl(r);
	}

	function texteReponses(n: number): string {
		if (n === 0) return tFn('discover.replies_none');
		return tFn(n === 1 ? 'discover.replies_one' : 'discover.replies_many', { count: n });
	}

	const TABS = [
		{ id: 'all',    key: 'discover.tab_all' },
		{ id: 'thread', key: 'discover.tab_threads' },
		{ id: 'event',  key: 'discover.tab_events' },
	] as const;

	const resume = $derived.by(() => {
		const n = data.results.length;
		if (data.q) return tFn(n > 1 ? 'discover.results_many' : 'discover.results_one', { count: n, q: data.q });
		if (estEvenements) return tFn(aVenir ? 'discover.network_events_upcoming' : 'discover.network_events');
		return tFn('discover.latest_threads');
	});
</script>

<svelte:head>
	<title>{tFn('discover.page_title')}</title>
	<meta name="description" content={tFn('discover.meta_desc')} />
</svelte:head>

<div class="dc">
	<header class="dc-tete">
		<h1>{tFn('discover.title')}</h1>
		<p>{tFn('discover.subtitle')}</p>
	</header>

	<form class="dc-cherche" role="search" onsubmit={chercher}>
		<div class="dc-champ">
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5" stroke-linecap="round"/></svg>
			<label for="dc-q" class="sr-only">{tFn('discover.search_label')}</label>
			<input id="dc-q" type="search" bind:this={input} bind:value={query} placeholder={tFn('discover.search_placeholder')} autocomplete="off" />
			{#if query}
				<button type="button" class="dc-efface" onclick={clearSearch} aria-label={tFn('discover.clear')} title={tFn('discover.clear')}>
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" stroke-linecap="round"/></svg>
				</button>
			{/if}
		</div>
		<button type="submit" class="dc-btn dc-btn-p" aria-busy={enCours}>
			{#if enCours}
				<span class="dc-roue" aria-hidden="true"></span>
				<span class="dc-btn-txt">{tFn('discover.searching')}</span>
			{:else}
				<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5" stroke-linecap="round"/></svg>
				<span class="dc-btn-txt">{tFn('discover.search_btn')}</span>
			{/if}
		</button>
	</form>

	<div class="dc-barre">
		<nav class="dc-onglets" aria-label={tFn('discover.tabs_label')}>
			{#each TABS as tab (tab.id)}
				<a
					href={lien({ type: tab.id === 'all' ? null : tab.id, upcoming: tab.id === 'event' ? data.upcoming || null : null, page: null })}
					aria-current={(data.type ?? 'all') === tab.id ? 'page' : undefined}
				>{tFn(tab.key)}</a>
			{/each}
		</nav>
		{#if estEvenements}
			<a class="dc-bascule" href={lien({ upcoming: aVenir ? null : 'true', page: null })} role="switch" aria-checked={aVenir}>
				<span class="dc-interrupteur" aria-hidden="true"></span>
				{tFn('discover.upcoming_only')}
			</a>
		{/if}
	</div>

	{#if data.error}
		<div class="dc-encadre" role="alert">
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01" stroke-linecap="round"/></svg>
			<div>
				<strong>{tFn('discover.error_title')}</strong>
				<p>{tFn('discover.error_text')}</p>
				<button type="button" class="dc-btn dc-btn-s" onclick={() => invalidateAll()}>{tFn('discover.retry')}</button>
			</div>
		</div>
	{:else if enCours}
		<p class="dc-resume">{tFn('discover.loading')}</p>
		<ul class="dc-liste" aria-busy="true">
			{#each [30, 24, 36] as w}
				<li class="dc-res dc-squelette">
					<span class="dc-marque"></span>
					<div class="dc-corps">
						<div class="dc-sq" style="width:{w}%"></div>
						<div class="dc-sq dc-sq-titre" style="width:{w + 45}%"></div>
						<div class="dc-sq" style="width:{w + 58}%"></div>
					</div>
				</li>
			{/each}
		</ul>
	{:else if data.results.length > 0}
		<p class="dc-resume">{resume}</p>
		<ul class="dc-liste">
			{#each data.results as r (r.instance_slug + ':' + r.content_type + ':' + (r.content_id ?? r.thread_id))}
				{@const evt = r.content_type === 'event'}
				<li class="dc-res" class:dc-annule={r.is_cancelled}>
					{#if evt && r.starts_at}
						<span class="dc-date" class:dc-passe={passe(r)} aria-hidden="true">
							<span class="dc-mois">{mois(r.starts_at, !!r.is_all_day)}</span>
							<span class="dc-jour">{jour(r.starts_at, !!r.is_all_day)}</span>
						</span>
					{:else}
						<span class="dc-marque" style="--h:{hueFor(r.instance_slug ?? '')}" aria-hidden="true">{initialOf(r.instance_slug ?? hostOf(r.instance_url))}</span>
					{/if}
					<div class="dc-corps">
						<div class="dc-source">
							<span class="dc-nom">{hostOf(r.instance_url)}</span>
							<svg class="dc-ext" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8" stroke-linecap="round" stroke-linejoin="round"/></svg>
							{#if r.is_cancelled}<span class="dc-etat-pb">{tFn('discover.cancelled')}</span>{/if}
						</div>
						<h2>
							<a href={contentUrl(r)} target="_blank" rel="noopener noreferrer">{r.title}<span class="sr-only"> {tFn('discover.opens_other_site')}</span></a>
						</h2>
						{#if !evt && r.excerpt}
							<p class="dc-extrait">{cleanExcerpt(r.excerpt)}</p>
						{/if}
						<div class="dc-infos">
							{#if evt && r.starts_at}
								<span>
									<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2" stroke-linecap="round"/></svg>
									{quand(r)}
								</span>
								{#if r.location}
									<span>
										<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/></svg>
										{r.location}
									</span>
								{/if}
							{:else}
								{@const n = replyCount(r.reply_count)}
								<span>
									{#if n > 0}<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" stroke-linejoin="round"/></svg>{/if}
									{texteReponses(n)}
								</span>
								{#if r.updated_at}<span>{ilYa(r.updated_at)}</span>{/if}
							{/if}
						</div>
					</div>
				</li>
			{/each}
		</ul>

		{#if data.page > 1 || data.results.length === 20}
			<nav class="dc-suite" aria-label={tFn('discover.pages_label')}>
				{#if data.page > 1}
					<a class="dc-btn dc-btn-s" href={lien({ page: data.page - 1 > 1 ? String(data.page - 1) : null })}>{tFn('discover.prev_page')}</a>
				{:else}<span></span>{/if}
				<span>{tFn('discover.page_n', { n: data.page })}</span>
				{#if data.results.length === 20}
					<a class="dc-btn dc-btn-s" href={lien({ page: String(data.page + 1) })}>{tFn('discover.next_page')}</a>
				{:else}<span></span>{/if}
			</nav>
		{/if}
	{:else if data.q}
		<div class="dc-vide">
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M8.5 11h5" stroke-linecap="round"/></svg>
			<h2>{tFn('discover.empty_q_title', { q: data.q })}</h2>
			<p>{tFn('discover.empty_q_text')}</p>
			<button type="button" class="dc-btn dc-btn-s" onclick={clearSearch}>{tFn('discover.clear')}</button>
		</div>
	{:else}
		<div class="dc-vide">
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z" stroke-linejoin="round"/></svg>
			<h2>{tFn(estEvenements ? 'discover.empty_events_title' : 'discover.empty_none_title')}</h2>
			<p>{tFn('discover.empty_none_text')}</p>
			<details>
				<summary>{tFn('discover.empty_none_more')}</summary>
				<p>{tFn('discover.empty_none_sub_pre')} <code>NODYX_GLOBAL_INDEXING=true</code> {tFn('discover.empty_none_sub_post')}</p>
			</details>
		</div>
	{/if}
</div>

<style>
/* Couleurs : celles de l'instance (--nx-*), en clair comme en sombre. La racine
   reste transparente : la feuille du layout (SHEET_THEMED) porte le fond. */
.dc { box-sizing: border-box; width: 100%; min-width: 0; max-width: 820px; margin: 0 auto; padding: 40px 24px 80px; color: var(--nx-text); }
.dc-tete h1 { font-size: 30px; line-height: 1.15; letter-spacing: -.022em; font-weight: 700; margin: 0 0 8px; }
.dc-tete p { margin: 0; color: var(--nx-text-muted); font-size: 16px; max-width: 58ch; }

.dc-cherche { display: flex; gap: 8px; margin-top: 24px; }
.dc-champ { position: relative; flex: 1; min-width: 0; }
.dc-champ > svg { position: absolute; left: 14px; top: 50%; translate: 0 -50%; width: 18px; height: 18px; color: var(--nx-text-faint); pointer-events: none; }
.dc-champ input { width: 100%; height: 48px; padding: 0 44px 0 42px; background: var(--nx-surface); color: var(--nx-text); border: 1px solid color-mix(in srgb, var(--nx-text) 18%, transparent); border-radius: 10px; font-size: 16px; outline: none; transition: border-color .15s, box-shadow .15s; }
.dc-champ input::placeholder { color: var(--nx-text-faint); }
.dc-champ input:focus { border-color: var(--nx-header-accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--nx-header-accent) 22%, transparent); }
.dc-champ input::-webkit-search-cancel-button { display: none; }
.dc-efface { position: absolute; right: 8px; top: 50%; translate: 0 -50%; width: 32px; height: 32px; border: 0; background: transparent; border-radius: 6px; color: var(--nx-text-faint); cursor: pointer; display: grid; place-items: center; }
.dc-efface:hover { background: color-mix(in srgb, var(--nx-text) 6%, transparent); color: var(--nx-text); }
.dc-efface svg { width: 16px; height: 16px; }

.dc-btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; height: 48px; padding: 0 20px; border-radius: 10px; font-weight: 600; font-size: 15px; cursor: pointer; border: 1px solid transparent; white-space: nowrap; text-decoration: none; }
.dc-btn-p { background: var(--nx-header-accent); color: var(--nx-on-accent); }
.dc-btn-p:hover { background: var(--nx-header-accent-strong, var(--nx-header-accent)); }
.dc-btn-s { height: 40px; padding: 0 16px; font-size: 14px; background: var(--nx-surface); color: var(--nx-text); border-color: color-mix(in srgb, var(--nx-text) 18%, transparent); }
.dc-btn-s:hover { background: color-mix(in srgb, var(--nx-text) 6%, var(--nx-surface)); }
.dc-btn[aria-busy="true"] { cursor: progress; }
.dc-roue { width: 16px; height: 16px; border: 2px solid currentColor; border-right-color: transparent; border-radius: 50%; animation: dc-tourne .7s linear infinite; }
@keyframes dc-tourne { to { rotate: 360deg; } }
:focus-visible { outline: 2px solid var(--nx-header-accent); outline-offset: 2px; }

.dc-barre { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-top: 24px; border-bottom: 1px solid var(--nx-border); }
.dc-onglets { display: flex; gap: 4px; }
.dc-onglets a { position: relative; padding: 10px 12px 12px; color: var(--nx-text-muted); text-decoration: none; font-weight: 500; font-size: 14px; border-radius: 6px 6px 0 0; }
.dc-onglets a:hover { color: var(--nx-text); background: color-mix(in srgb, var(--nx-text) 5%, transparent); }
.dc-onglets a[aria-current="page"] { color: var(--nx-text); font-weight: 600; }
.dc-onglets a[aria-current="page"]::after { content: ""; position: absolute; left: 12px; right: 12px; bottom: -1px; height: 2px; background: var(--nx-header-accent); border-radius: 2px; }
.dc-bascule { display: flex; align-items: center; gap: 10px; padding-bottom: 8px; font-size: 14px; color: var(--nx-text-muted); text-decoration: none; }
.dc-bascule:hover { color: var(--nx-text); }
.dc-interrupteur { width: 34px; height: 20px; border-radius: 999px; background: color-mix(in srgb, var(--nx-text) 22%, transparent); position: relative; transition: background .15s; flex: none; }
.dc-interrupteur::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: translate .15s; }
.dc-bascule[aria-checked="true"] .dc-interrupteur { background: var(--nx-header-accent); }
.dc-bascule[aria-checked="true"] .dc-interrupteur::after { translate: 14px 0; }

.dc-resume { margin: 24px 0 12px; font-size: 14px; color: var(--nx-text-muted); }

.dc-liste { list-style: none; margin: 0; padding: 0; background: var(--nx-surface); border: 1px solid var(--nx-border); border-radius: 14px; overflow: hidden; }
.dc-res { position: relative; display: grid; grid-template-columns: 44px minmax(0, 1fr); gap: 16px; padding: 20px 24px; }
.dc-res + .dc-res { border-top: 1px solid var(--nx-border); }
.dc-res:not(.dc-squelette):hover { background: color-mix(in srgb, var(--nx-text) 3%, transparent); }
.dc-marque { width: 44px; height: 44px; border-radius: 10px; display: grid; place-items: center; font-weight: 700; font-size: 17px;
	background: color-mix(in oklch, oklch(.65 .13 var(--h, 255)) 20%, var(--nx-surface));
	color: color-mix(in oklch, oklch(.55 .14 var(--h, 255)) 75%, var(--nx-text)); }
.dc-date { width: 44px; height: 52px; border-radius: 10px; border: 1px solid color-mix(in srgb, var(--nx-text) 18%, transparent); background: var(--nx-surface); display: flex; flex-direction: column; align-items: center; justify-content: center; line-height: 1; }
.dc-mois { font-size: 11px; font-weight: 600; color: var(--nx-header-accent); }
.dc-jour { font-size: 20px; font-weight: 700; margin-top: 4px; font-variant-numeric: tabular-nums; }
.dc-passe { opacity: .6; }
.dc-corps { min-width: 0; }
.dc-source { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 13px; margin-bottom: 4px; }
.dc-nom { font-weight: 600; color: var(--nx-text); }
.dc-res h2 { font-size: 17px; line-height: 1.35; font-weight: 600; letter-spacing: -.01em; margin: 0; overflow-wrap: anywhere; }
.dc-res h2 a { color: var(--nx-text); text-decoration: none; }
.dc-res h2 a::before { content: ""; position: absolute; inset: 0; }
.dc-res h2 a:hover { text-decoration: underline; text-underline-offset: 3px; text-decoration-thickness: 1px; }
.dc-res h2 a:focus-visible { outline: none; }
.dc-res:has(h2 a:focus-visible) { outline: 2px solid var(--nx-header-accent); outline-offset: -2px; border-radius: 12px; }
.dc-ext { width: 13px; height: 13px; margin-left: -4px; color: var(--nx-text-faint); }
.dc-extrait { margin: 6px 0 0; color: var(--nx-text-muted); font-size: 14px; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.dc-infos { display: flex; gap: 6px 16px; flex-wrap: wrap; margin-top: 10px; font-size: 13px; color: var(--nx-text-faint); }
.dc-infos span { display: inline-flex; align-items: center; gap: 6px; }
.dc-infos svg { width: 14px; height: 14px; flex: none; }
.dc-annule h2 a { text-decoration: line-through; color: var(--nx-text-muted); }
.dc-etat-pb { padding: 1px 8px; border-radius: 6px; font-size: 12px; font-weight: 600; color: var(--nx-bad); background: color-mix(in srgb, var(--nx-bad) 12%, var(--nx-surface)); }

.dc-squelette .dc-marque { background: color-mix(in srgb, var(--nx-text) 7%, transparent); }
.dc-sq { height: 12px; margin-top: 8px; border-radius: 6px; background: color-mix(in srgb, var(--nx-text) 7%, transparent); }
.dc-sq-titre { height: 16px; }

.dc-suite { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-top: 24px; font-size: 14px; color: var(--nx-text-muted); }

.dc-encadre { display: grid; grid-template-columns: 20px 1fr; gap: 12px; margin-top: 24px; padding: 16px 20px; border-radius: 10px; background: color-mix(in srgb, var(--nx-bad) 9%, var(--nx-surface)); border: 1px solid color-mix(in srgb, var(--nx-bad) 30%, transparent); }
.dc-encadre > svg { width: 20px; height: 20px; color: var(--nx-bad); margin-top: 2px; }
.dc-encadre strong { color: var(--nx-bad); }
.dc-encadre p { margin: 2px 0 12px; color: var(--nx-text); }

.dc-vide { margin-top: 24px; padding: 48px 24px; text-align: center; background: var(--nx-surface); border: 1px solid var(--nx-border); border-radius: 14px; }
.dc-vide > svg { width: 40px; height: 40px; color: var(--nx-text-faint); }
.dc-vide h2 { font-size: 18px; margin: 12px 0 6px; font-weight: 600; overflow-wrap: anywhere; }
.dc-vide p { margin: 0 auto 20px; color: var(--nx-text-muted); max-width: 46ch; }
.dc-vide details { margin: 0 auto; max-width: 52ch; font-size: 14px; color: var(--nx-text-muted); }
.dc-vide summary { cursor: pointer; color: var(--nx-header-accent); width: max-content; margin: 0 auto; }
.dc-vide details p { margin: 10px 0 0; }
.dc-vide code { font-size: 13px; background: color-mix(in srgb, var(--nx-text) 7%, transparent); padding: 1px 6px; border-radius: 4px; }

@media (max-width: 640px) {
	.dc { padding: 28px 16px 64px; }
	.dc-tete h1 { font-size: 26px; }
	.dc-cherche .dc-btn-p { width: 48px; padding: 0; }
	.dc-cherche .dc-btn-txt { display: none; }
	.dc-res { grid-template-columns: 36px minmax(0, 1fr); gap: 12px; padding: 16px; }
	.dc-marque { width: 36px; height: 36px; font-size: 15px; border-radius: 8px; }
	.dc-date { width: 40px; height: 48px; }
}
@media (prefers-reduced-motion: reduce) {
	.dc-roue { animation-duration: 2s; }
	.dc-champ input, .dc-interrupteur, .dc-interrupteur::after { transition: none; }
}
</style>
