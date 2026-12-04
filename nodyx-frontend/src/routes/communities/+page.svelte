<script lang="ts">
	import type { PageData } from './$types';
	import { page } from '$app/state';
	import { PUBLIC_API_URL } from '$app/env/public';
	import { t, locale, LOCALES, type Locale } from '$lib/i18n';
	import { drapeau } from '$lib/drapeaux';
	import { hueFor, initialOf, hostOf, nodyxLocale } from '$lib/reseau';

	const tFn = $derived($t);

	interface NodyxInstance {
		id:            number
		name:          string
		slug:          string
		url:           string
		description:   string | null
		language:      string
		members:       number
		registered_at: string
		logo_url:      string | null
		banner_url:    string | null
	}

	let { data }: { data: PageData } = $props();

	const instances = $derived<NodyxInstance[]>(data.instances ?? []);
	const user      = $derived(page.data.user);

	// ── « J'y ai un compte » : la communauté rejoint la barre de gauche ──────────
	// Initialisé depuis le serveur, puis mis à jour tout de suite (annulé si refus).
	let linkedSlugs = $state<string[]>((page.data.user as any)?.linked_instances ?? []);
	let linkLoading = $state<string | null>(null);

	async function toggleLink(slug: string) {
		if (!user || linkLoading) return;
		const action = linkedSlugs.includes(slug) ? 'remove' : 'add';
		const avant = linkedSlugs;
		linkLoading = slug;
		linkedSlugs = action === 'add' ? [...linkedSlugs, slug] : linkedSlugs.filter((s) => s !== slug);
		try {
			const res = await fetch(`${PUBLIC_API_URL}/api/v1/users/me/linked-instances`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${page.data.token}` },
				body: JSON.stringify({ action, slug }),
			});
			const json = await res.json().catch(() => null);
			linkedSlugs = res.ok ? (json?.linked_instances ?? linkedSlugs) : avant;
		} catch {
			linkedSlugs = avant;
		} finally {
			linkLoading = null;
		}
	}

	// ── Langues : les 9 de Nodyx, avec un vrai drapeau (jamais un émoji) ─────────
	const AUTRES = 'autres';
	type Filtre = '' | Locale | typeof AUTRES;
	let langFilter  = $state<Filtre>('');
	let searchQuery = $state('');
	let sortBy      = $state<'members' | 'recent' | 'name'>('members');

	function langueDe(i: NodyxInstance): Locale | typeof AUTRES {
		return nodyxLocale(i.language) ?? AUTRES;
	}

	const parLangue = $derived.by(() => {
		const n = new Map<string, number>();
		for (const i of instances) n.set(langueDe(i), (n.get(langueDe(i)) ?? 0) + 1);
		return n;
	});

	const filtered = $derived.by(() => {
		const q = searchQuery.trim().toLowerCase();
		const liste = instances.filter((i) => {
			if (langFilter && langueDe(i) !== langFilter) return false;
			if (!q) return true;
			return i.name.toLowerCase().includes(q)
				|| (i.description?.toLowerCase().includes(q) ?? false)
				|| i.slug.toLowerCase().includes(q);
		});
		const parNom = (a: NodyxInstance, b: NodyxInstance) => a.name.localeCompare(b.name, $locale);
		return liste.sort(
			sortBy === 'name'   ? parNom
			: sortBy === 'recent' ? (a, b) => (b.registered_at ?? '').localeCompare(a.registered_at ?? '') || parNom(a, b)
			: (a, b) => (b.members ?? 0) - (a.members ?? 0) || parNom(a, b)
		);
	});

	const totalMembres = $derived(instances.reduce((s, i) => s + (i.members ?? 0), 0));
	const pile = $derived(instances.slice().sort((a, b) => (b.members ?? 0) - (a.members ?? 0)).slice(0, 5));
	const filtreLabel = $derived(langFilter === AUTRES ? tFn('communities.lang_other') : LOCALES.find((l) => l.code === langFilter)?.label ?? '');

	function image(i: NodyxInstance, chemin: string | null): string | null {
		if (!chemin) return null;
		return chemin.startsWith('http') ? chemin : i.url.replace(/\/$/, '') + chemin;
	}
	function memberLabel(n: number): string {
		return tFn(n === 1 ? 'communities.members_one' : 'communities.members_many', { count: (n ?? 0).toLocaleString($locale) });
	}
	function depuis(iso: string): string {
		return tFn('communities.since', { date: new Date(iso).toLocaleDateString($locale, { month: 'long', year: 'numeric' }) });
	}
	function raz() { searchQuery = ''; langFilter = ''; }

	// Images : la lettre de couleur est TOUJOURS dessous, l'image par-dessus.
	// Une image qui ne charge pas (alt vide) ne dessine rien : on voit la lettre.
	// Aucun gestionnaire onerror : Svelte le rendrait en code inline, que la CSP refuse.

	const INSTALL_URL = 'https://nodyx.dev/install';
</script>

<svelte:head>
	<title>{tFn('communities.meta_title')}</title>
	<meta name="description" content={tFn('communities.meta_desc')} />
</svelte:head>

<div class="cm">
	<header class="cm-tete">
		<h1>{tFn('communities.h1')}</h1>
		<p>{tFn('communities.intro')}</p>
		{#if instances.length > 0}
			<div class="cm-pouls">
				<div class="cm-pile" aria-hidden="true">
					{#each pile as i (i.slug)}
						{@const logo = image(i, i.logo_url)}
						<span style="--h:{hueFor(i.slug)}">
							{initialOf(i.name)}
							{#if logo}<img src={logo} alt="" loading="lazy" />{/if}
						</span>
					{/each}
				</div>
				<span class="cm-pouls-txt">
					<span class="cm-vert" aria-hidden="true"></span>
					{tFn(instances.length === 1 ? 'communities.online_one' : 'communities.online_many', { count: instances.length })},
					{tFn(totalMembres === 1 ? 'communities.members_total_one' : 'communities.members_total_many', { count: totalMembres.toLocaleString($locale) })}
				</span>
			</div>
		{/if}
	</header>

	{#if instances.length > 0}
		<div class="cm-haut">
			<div class="cm-champ">
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5" stroke-linecap="round"/></svg>
				<label for="cm-q" class="sr-only">{tFn('communities.search_label')}</label>
				<input id="cm-q" type="search" bind:value={searchQuery} placeholder={tFn('communities.search_ph')} autocomplete="off" />
				{#if searchQuery}
					<button type="button" class="cm-efface" onclick={() => (searchQuery = '')} aria-label={tFn('communities.clear')} title={tFn('communities.clear')}>
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" stroke-linecap="round"/></svg>
					</button>
				{/if}
			</div>
			<label class="cm-tri">
				{tFn('communities.sort')}
				<select bind:value={sortBy}>
					<option value="members">{tFn('communities.sort_members')}</option>
					<option value="recent">{tFn('communities.sort_recent')}</option>
					<option value="name">{tFn('communities.sort_name')}</option>
				</select>
			</label>
		</div>

		<div class="cm-langues" role="group" aria-label={tFn('communities.lang_group')}>
			<button type="button" class="cm-lg cm-lg-tout" aria-pressed={langFilter === ''} onclick={() => (langFilter = '')}>
				{tFn('communities.lang_all')}<span class="cm-nb">{instances.length}</span>
			</button>
			{#each LOCALES as l (l.code)}
				{@const n = parLangue.get(l.code) ?? 0}
				<button type="button" class="cm-lg" class:cm-zero={n === 0} aria-pressed={langFilter === l.code} onclick={() => (langFilter = l.code)}>
					<span class="cm-drapeau">{@html drapeau(l.code)}</span>{l.label}<span class="cm-nb">{n}</span>
				</button>
			{/each}
			{#if parLangue.get(AUTRES)}
				<button type="button" class="cm-lg" aria-pressed={langFilter === AUTRES} onclick={() => (langFilter = AUTRES)}>
					<svg class="cm-globe" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>
					{tFn('communities.lang_other')}<span class="cm-nb">{parLangue.get(AUTRES)}</span>
				</button>
			{/if}
		</div>

		{#if user}
			<p class="cm-aide">
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.01" stroke-linecap="round"/></svg>
				<span>{tFn('communities.link_help')}</span>
			</p>
		{/if}
	{/if}

	{#if instances.length === 0}
		<div class="cm-vide">
			<svg class="cm-vide-icone" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>
			<h2>{tFn('communities.empty_none_title')}</h2>
			<p>{tFn('communities.empty_none_text')}</p>
		</div>
	{:else if filtered.length === 0}
		<div class="cm-vide">
			{#if searchQuery.trim()}
				<svg class="cm-vide-icone" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M8.5 11h5" stroke-linecap="round"/></svg>
				<h2>{tFn('communities.empty_q_title', { q: searchQuery.trim() })}</h2>
				<p>{tFn('communities.empty_q_text')}</p>
				<div class="cm-boutons"><button type="button" class="cm-btn cm-btn-s cm-grand" onclick={raz}>{tFn('communities.clear')}</button></div>
			{:else}
				{#if langFilter && langFilter !== AUTRES}<span class="cm-vide-drapeau">{@html drapeau(langFilter)}</span>{/if}
				<h2>{tFn('communities.empty_lang_title', { lang: filtreLabel })}</h2>
				<p>{tFn('communities.empty_lang_text')}</p>
				<div class="cm-boutons">
					<button type="button" class="cm-btn cm-btn-s cm-grand" onclick={raz}>{tFn('communities.all_langs_btn')}</button>
					<a class="cm-btn cm-btn-p cm-grand" href={INSTALL_URL} target="_blank" rel="noopener">{tFn('communities.install_btn')}<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" role="img" aria-label={tFn('communities.opens_other_site')}><path d="M7 17 17 7M9 7h8v8" stroke-linecap="round" stroke-linejoin="round"/></svg></a>
				</div>
			{/if}
		</div>
	{:else}
		<p class="cm-compte">{tFn(filtered.length === 1 ? 'communities.count_one' : 'communities.count_many', { count: filtered.length })}</p>
		<ul class="cm-grille">
			{#each filtered as i (i.slug)}
				{@const banniere = image(i, i.banner_url)}
				{@const logo = image(i, i.logo_url)}
				{@const lg = nodyxLocale(i.language)}
				{@const linked = linkedSlugs.includes(i.slug)}
				<li class="cm-card" style="--h:{hueFor(i.slug)}">
					<div class="cm-ban">
						<span class="cm-lettre" aria-hidden="true">{initialOf(i.name)}</span>
						{#if banniere}<img src={banniere} alt="" loading="lazy" />{/if}
					</div>
					<div class="cm-contenu">
						<div class="cm-ident">
							<span class="cm-logo">
								{initialOf(i.name)}
								{#if logo}<img src={logo} alt="" loading="lazy" />{/if}
							</span>
							<div class="cm-nom">
								<h2><a href={i.url} target="_blank" rel="noopener noreferrer">{i.name}</a></h2>
								<div class="cm-adr">{hostOf(i.url)}</div>
							</div>
						</div>
						{#if i.description}
							<p class="cm-desc">{i.description}</p>
						{:else}
							<p class="cm-desc cm-sans">{tFn('communities.no_desc')}</p>
						{/if}
						<div class="cm-faits">
							{#if lg}
								<span><span class="cm-drapeau cm-drapeau-sm">{@html drapeau(lg)}</span>{LOCALES.find((l) => l.code === lg)?.label}</span>
							{:else if i.language}
								<span>{i.language.toUpperCase()}</span>
							{/if}
							<span>
								<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6.5 6.5 0 0 1 3.5 5.5" stroke-linecap="round"/></svg>
								{memberLabel(i.members ?? 0)}
							</span>
							{#if i.registered_at}
								<span>
									<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4" stroke-linecap="round"/></svg>
									{depuis(i.registered_at)}
								</span>
							{/if}
						</div>
						<div class="cm-actions">
							{#if user}
								<button
									type="button"
									class="cm-btn cm-btn-d cm-compte-btn"
									aria-pressed={linked}
									disabled={linkLoading === i.slug}
									title={linked ? tFn('communities.unlink_title') : undefined}
									onclick={() => toggleLink(i.slug)}
								>{linked ? tFn('communities.linked_btn') : tFn('communities.link_btn')}</button>
							{/if}
							<a class="cm-btn cm-btn-s cm-seul" href={i.url} target="_blank" rel="noopener noreferrer" tabindex="-1">
								{tFn('communities.visit')}
								<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" role="img" aria-label={tFn('communities.opens_other_site')}><path d="M7 17 17 7M9 7h8v8" stroke-linecap="round" stroke-linejoin="round"/></svg>
							</a>
						</div>
					</div>
				</li>
			{/each}
		</ul>
	{/if}

	<section class="cm-own">
		<div>
			<h2>{tFn('communities.own_title')}</h2>
			<p>{tFn('communities.own_text', { address: tFn('communities.own_address') })}</p>
		</div>
		<a class="cm-btn cm-btn-p cm-grand" href={INSTALL_URL} target="_blank" rel="noopener">
			{tFn('communities.install_btn')}
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" role="img" aria-label={tFn('communities.opens_other_site')}><path d="M7 17 17 7M9 7h8v8" stroke-linecap="round" stroke-linejoin="round"/></svg>
		</a>
	</section>
</div>

<style>
/* Couleurs : celles de l'instance (--nx-*). Racine transparente (SHEET_THEMED). */
.cm { box-sizing: border-box; width: 100%; min-width: 0; max-width: 920px; margin: 0 auto; padding: 40px 24px 72px; color: var(--nx-text); }
.cm-tete h1 { font-size: 32px; line-height: 1.12; letter-spacing: -.025em; font-weight: 700; margin: 0 0 10px; }
.cm-tete p { margin: 0; color: var(--nx-text-muted); font-size: 16px; max-width: 60ch; }
.cm-pouls { display: flex; align-items: center; gap: 14px; margin-top: 20px; flex-wrap: wrap; }
.cm-pile { display: flex; }
.cm-pile > span { position: relative; width: 32px; height: 32px; border-radius: 9px; border: 2px solid var(--nx-surface); overflow: hidden; display: grid; place-items: center; font-size: 13px; font-weight: 700;
	background: color-mix(in oklch, oklch(.65 .13 var(--h, 255)) 20%, var(--nx-surface)); color: color-mix(in oklch, oklch(.55 .14 var(--h, 255)) 75%, var(--nx-text)); }
.cm-pile > span + span { margin-left: -8px; }
.cm-pile img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; }
.cm-pouls-txt { font-size: 14px; color: var(--nx-text-muted); }
.cm-vert { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--nx-ok); margin-right: 6px; vertical-align: 1px; box-shadow: 0 0 0 3px color-mix(in srgb, var(--nx-ok) 20%, transparent); }

.cm-haut { display: flex; gap: 12px; margin-top: 28px; align-items: center; }
.cm-champ { position: relative; flex: 1; min-width: 0; }
.cm-champ > svg { position: absolute; left: 16px; top: 50%; translate: 0 -50%; width: 18px; height: 18px; color: var(--nx-text-faint); pointer-events: none; }
.cm-champ input { width: 100%; height: 48px; padding: 0 44px 0 46px; background: var(--nx-surface); color: var(--nx-text); border: 1px solid color-mix(in srgb, var(--nx-text) 18%, transparent); border-radius: 12px; font-size: 16px; outline: none; transition: border-color .15s, box-shadow .15s; }
.cm-champ input::placeholder { color: var(--nx-text-faint); }
.cm-champ input:focus { border-color: var(--nx-header-accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--nx-header-accent) 22%, transparent); }
.cm-champ input::-webkit-search-cancel-button { display: none; }
.cm-efface { position: absolute; right: 8px; top: 50%; translate: 0 -50%; width: 32px; height: 32px; border: 0; background: transparent; border-radius: 6px; color: var(--nx-text-faint); cursor: pointer; display: grid; place-items: center; }
.cm-efface:hover { background: color-mix(in srgb, var(--nx-text) 6%, transparent); color: var(--nx-text); }
.cm-efface svg { width: 16px; height: 16px; }
.cm-tri { display: flex; align-items: center; gap: 8px; font-size: 14px; color: var(--nx-text-muted); white-space: nowrap; flex: none; }
.cm-tri select { height: 48px; border-radius: 12px; border: 1px solid color-mix(in srgb, var(--nx-text) 18%, transparent); background-color: var(--nx-surface); color: var(--nx-text); padding: 0 34px 0 12px; font-size: 14px; cursor: pointer; appearance: none;
	background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E"); background-repeat: no-repeat; background-position: right 12px center; background-size: 14px; }

.cm-langues { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 14px; min-width: 0; max-width: 100%; }
.cm-lg { display: inline-flex; align-items: center; gap: 8px; height: 36px; padding: 0 12px 0 8px; border-radius: 999px; border: 1px solid var(--nx-border); background: var(--nx-surface); color: var(--nx-text); cursor: pointer; font-size: 14px; font-weight: 500; transition: border-color .12s, background .12s; }
.cm-lg-tout { padding-left: 14px; }
.cm-lg:hover { border-color: color-mix(in srgb, var(--nx-text) 22%, transparent); background: color-mix(in srgb, var(--nx-text) 4%, var(--nx-surface)); }
.cm-lg[aria-pressed="true"] { border-color: var(--nx-header-accent); background: color-mix(in srgb, var(--nx-header-accent) 12%, var(--nx-surface)); box-shadow: inset 0 0 0 1px var(--nx-header-accent); }
.cm-nb { color: var(--nx-text-faint); font-variant-numeric: tabular-nums; }
.cm-lg[aria-pressed="true"] .cm-nb { color: var(--nx-header-accent); }
.cm-zero { color: var(--nx-text-faint); }
.cm-zero .cm-drapeau { opacity: .55; filter: saturate(.6); }
.cm-drapeau { display: inline-flex; width: 20px; height: 20px; flex: none; }
.cm-drapeau :global(svg) { width: 100%; height: 100%; display: block; border-radius: 4px; }
.cm-drapeau-sm { width: 18px; height: 18px; }
.cm-globe { width: 18px; height: 18px; color: var(--nx-text-muted); }

.cm-aide { margin: 20px 0 0; font-size: 14px; color: var(--nx-text-muted); display: flex; gap: 8px; align-items: flex-start; }
.cm-aide svg { width: 16px; height: 16px; flex: none; margin-top: 3px; color: var(--nx-header-accent); }
.cm-compte { margin: 24px 0 12px; font-size: 14px; color: var(--nx-text-muted); }

.cm-grille { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px; list-style: none; padding: 0; margin: 0; }
.cm-card { position: relative; display: flex; flex-direction: column; background: var(--nx-surface); border: 1px solid var(--nx-border); border-radius: 16px; overflow: hidden; transition: border-color .15s, box-shadow .15s, translate .15s; }
.cm-card:hover { border-color: color-mix(in srgb, var(--nx-text) 22%, transparent); box-shadow: 0 12px 32px -12px rgb(0 0 0 / .25); translate: 0 -2px; }
.cm-card:has(h2 a:focus-visible) { outline: 2px solid var(--nx-header-accent); outline-offset: 2px; }
.cm-ban { height: 132px; position: relative; overflow: hidden; background: color-mix(in oklch, oklch(.7 .1 var(--h, 255)) 22%, var(--nx-surface)); }
.cm-ban img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; transition: scale .4s; }
.cm-card:hover .cm-ban img { scale: 1.03; }
.cm-lettre { position: absolute; right: -6px; bottom: -34px; font-size: 140px; font-weight: 800; line-height: 1; letter-spacing: -.05em; opacity: .14; user-select: none; color: oklch(.5 .14 var(--h, 255)); }
.cm-contenu { padding: 0 22px 20px; display: flex; flex-direction: column; flex: 1; }
.cm-ident { display: flex; gap: 14px; align-items: flex-start; margin-top: -30px; }
.cm-logo { width: 64px; height: 64px; border-radius: 14px; border: 3px solid var(--nx-surface); overflow: hidden; flex: none; position: relative; display: grid; place-items: center; font-weight: 700; font-size: 24px;
	background: color-mix(in oklch, oklch(.65 .13 var(--h, 255)) 20%, var(--nx-surface)); color: color-mix(in oklch, oklch(.55 .14 var(--h, 255)) 75%, var(--nx-text)); }
.cm-logo img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; }
.cm-nom { padding-top: 34px; min-width: 0; }
.cm-nom h2 { margin: 0; font-size: 18px; font-weight: 650; letter-spacing: -.015em; line-height: 1.25; overflow-wrap: anywhere; }
.cm-nom h2 a { color: var(--nx-text); text-decoration: none; }
.cm-nom h2 a::after { content: ""; position: absolute; inset: 0; z-index: 1; }
.cm-nom h2 a:focus-visible { outline: none; }
.cm-adr { font-size: 13px; color: var(--nx-text-faint); overflow-wrap: anywhere; }
.cm-desc { margin: 14px 0 0; font-size: 14.5px; color: var(--nx-text-muted); display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; min-height: 2lh; }
.cm-sans { color: var(--nx-text-faint); font-style: italic; }
.cm-faits { display: flex; flex-wrap: wrap; gap: 8px 18px; margin-top: 14px; font-size: 13px; color: var(--nx-text-muted); }
.cm-faits > span { display: inline-flex; align-items: center; gap: 7px; }
.cm-faits svg { width: 15px; height: 15px; color: var(--nx-text-faint); }
.cm-actions { position: relative; z-index: 2; display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-top: auto; padding-top: 18px; }

.cm-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 36px; padding: 0 14px; border-radius: 8px; font-weight: 600; font-size: 14px; cursor: pointer; border: 1px solid transparent; white-space: nowrap; text-decoration: none; }
.cm-btn svg { width: 14px; height: 14px; }
.cm-btn-p { background: var(--nx-header-accent); color: var(--nx-on-accent); }
.cm-btn-p:hover { background: var(--nx-header-accent-strong, var(--nx-header-accent)); }
.cm-btn-s { background: var(--nx-surface); color: var(--nx-text); border-color: color-mix(in srgb, var(--nx-text) 18%, transparent); }
.cm-btn-s:hover { background: color-mix(in srgb, var(--nx-text) 6%, var(--nx-surface)); }
.cm-btn-d { background: transparent; color: var(--nx-text-muted); padding: 0 10px; }
.cm-btn-d:hover { background: color-mix(in srgb, var(--nx-text) 6%, transparent); color: var(--nx-text); }
.cm-btn-d[aria-pressed="true"] { color: var(--nx-ok); background: color-mix(in srgb, var(--nx-ok) 12%, var(--nx-surface)); }
.cm-btn:disabled { opacity: .6; cursor: progress; }
.cm-compte-btn::before { content: "+"; font-size: 16px; font-weight: 500; line-height: 1; }
.cm-compte-btn[aria-pressed="true"]::before { content: "✓"; font-size: 13px; }
.cm-grand { height: 44px; padding: 0 18px; font-size: 15px; }
.cm-seul { margin-left: auto; }

.cm-vide { margin-top: 24px; padding: 48px 24px; text-align: center; background: var(--nx-surface); border: 1px solid var(--nx-border); border-radius: 16px; }
.cm-vide-icone { width: 40px; height: 40px; color: var(--nx-text-faint); }
.cm-vide-drapeau { display: block; width: 44px; height: 44px; margin: 0 auto; }
.cm-vide-drapeau :global(svg) { width: 100%; height: 100%; display: block; border-radius: 6px; }
.cm-vide h2 { font-size: 18px; margin: 14px 0 6px; font-weight: 650; overflow-wrap: anywhere; }
.cm-vide p { margin: 0 auto 20px; color: var(--nx-text-muted); max-width: 46ch; }
.cm-boutons { display: flex; gap: 8px; justify-content: center; flex-wrap: wrap; }

.cm-own { margin-top: 40px; display: grid; grid-template-columns: 1fr auto; gap: 24px; align-items: center; padding: 28px 32px; background: var(--nx-surface); border: 1px solid var(--nx-border); border-radius: 16px; }
.cm-own h2 { margin: 0 0 6px; font-size: 20px; font-weight: 650; letter-spacing: -.015em; }
.cm-own p { margin: 0; color: var(--nx-text-muted); max-width: 54ch; }

@media (max-width: 760px) {
	.cm { padding: 28px 16px 48px; }
	.cm-tete h1 { font-size: 27px; }
	.cm-grille { grid-template-columns: 1fr; }
	.cm-haut { flex-direction: column; align-items: stretch; }
	.cm-langues { flex-wrap: nowrap; overflow-x: auto; padding-bottom: 4px; scrollbar-width: none; }
	.cm-lg { flex: none; }
	.cm-own { grid-template-columns: 1fr; padding: 20px; }
}
@media (prefers-reduced-motion: reduce) {
	.cm-card, .cm-ban img, .cm-lg, .cm-champ input { transition: none; }
	.cm-card:hover { translate: none; }
	.cm-card:hover .cm-ban img { scale: none; }
}
</style>
