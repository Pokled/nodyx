<script lang="ts">
	import type { PageData } from './$types';
	import { onMount, onDestroy } from 'svelte';
	import { page } from '$app/state';
	import { jsonLdScript } from '$lib/jsonLd';
	import { t, locale } from '$lib/i18n';
	import { viewerZone, showZone } from '$lib/eventTime';
	import { replyCount } from '$lib/forumCounts';
	import WidgetZone from '$lib/components/homepage/WidgetZone.svelte';
	import GridRenderer from '$lib/components/homepage/GridRenderer.svelte';
	import { ambiancePalette, type ShellTheme } from '$lib/shellTheme';
	import { shellPreview } from '$lib/shellPreview';
	import { withAmbianceRule } from '$lib/components/homepage/followAmbiance';
	import type { PublicExtension } from '$lib/components/homepage/extensionCatalog';
	import type { HomepagePosition, GridLayout, GridTheme } from '$lib/types/homepage';
	import { GRID_GOOGLE_FONTS_URL } from '$lib/types/homepage';
	import { onlineMembersStore, presenceReadyStore } from '$lib/socket';
	import { liveOnlineCount, withOnlineCount } from '$lib/presence';
	const tFn = $derived($t)

	let { data }: { data: PageData } = $props();

	// « En ligne » suit la liste en direct dès qu'elle arrive (lib/presence.ts)
	const liveOnline   = $derived(liveOnlineCount($presenceReadyStore, $onlineMembersStore));
	const instance     = $derived(withOnlineCount(data.instance, liveOnline));
	const threads      = $derived(data.threads);
	const articles     = $derived(data.articles);
	const publicEvents = $derived((data as any).publicEvents as any[] ?? []);
	const mods         = $derived((data as any).modules as Record<string, boolean> ?? {});
	const hpPositions      = $derived((data as any).homepagePositions as HomepagePosition[] ?? []);
	const user             = $derived((data as any).user ?? null);
	const installedWidgets = $derived((data as any).installedWidgets as Record<string, { entry: string }> ?? {});
	const extensions = $derived(((data as { extensions?: PublicExtension[] }).extensions ?? []) satisfies PublicExtension[])
	const gridLayout       = $derived((data as any).gridLayout as GridLayout | null ?? null);
	// Ambiance publiée (ou son aperçu en direct) : la seule source des couleurs de la grille
	const shellNow         = $derived(($shellPreview ?? (data as any).shellTheme ?? null) as ShellTheme | null);
	const gridTheme        = $derived(withAmbianceRule((data as any).gridTheme as Partial<GridTheme> ?? {}, shellNow));
	const designGrid       = $derived(!!gridLayout && !!gridTheme.follow_ambiance && shellNow?.version === 2);
	const hasGrid          = $derived(gridLayout !== null && (gridLayout as GridLayout)?.rows?.length > 0);

	// Helper: get widgets for a position from homepage builder data
	function posWidgets(posId: string) {
		return hpPositions.find(p => p.id === posId)?.widgets ?? []
	}
	// Helper: is position active (has at least 1 enabled widget via the builder)
	function hasPos(posId: string): boolean {
		return posWidgets(posId).some(w => w.enabled)
	}

	function timeAgo(dateStr: string): string {
		if (!dateStr) return '';
		const diff = Date.now() - new Date(dateStr).getTime();
		const m = Math.floor(diff / 60000);
		const h = Math.floor(m / 60);
		const d = Math.floor(h / 24);
		if (m < 1)  return tFn('common.time.now');
		if (m < 60) return `${m}min`;
		if (h < 24) return `${h}h`;
		return `${d}${tFn('common.time.d')}`;
	}

	// ── Slideshow ──────────────────────────────────────────────────────────
	const slideArticles = $derived(articles.length > 0 ? articles : []);
	let slideIndex  = $state(0);
	let cycle       = $state(0); // relance la barre de progression (animation CSS)
	let slideTimer: ReturnType<typeof setInterval> | null = null;
	const SLIDE_MS = 6000;

	function slideTo(i: number) {
		slideIndex  = ((i % slideArticles.length) + slideArticles.length) % slideArticles.length;
		cycle++;
	}
	function slideNext() { slideTo(slideIndex + 1); }
	function slidePrev() { slideTo(slideIndex - 1); }
	function startTimers() {
		if (slideArticles.length < 2) return;
		if (slideTimer) clearInterval(slideTimer);
		cycle++;
		slideTimer = setInterval(slideNext, SLIDE_MS);
	}
	// Ce diaporama n'existe que sans grille publiée : avec une grille, il ne tourne pas du tout.
	onMount(() => { if (!hasGrid) startTimers(); });
	onDestroy(() => {
		if (slideTimer) clearInterval(slideTimer);
	});

	const recentThreads   = $derived(threads.slice(0, 5));
	const featuredThreads = $derived(threads.slice(0, 6));
	const heroArticle     = $derived(articles[0] ?? null);
	const restArticles    = $derived(articles.slice(1, 4));
	const heroLetter      = $derived(instance.name?.charAt(0).toUpperCase() ?? 'N');
</script>

<svelte:head>
	<title>{instance.name}</title>
	<meta name="description" content={instance.description} />
	<meta property="og:title" content={instance.name} />
	<meta property="og:description" content={instance.description} />
	<!-- L'identité du site pour les moteurs : le nom affiché dans les résultats -->
	{@html jsonLdScript({ '@context': 'https://schema.org', '@type': 'WebSite', name: instance.name, url: page.url.origin + '/', ...(instance.description ? { description: instance.description } : {}), ...(instance.language ? { inLanguage: instance.language } : {}) })}
	<link rel="preconnect" href="https://fonts.googleapis.com" />
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
	<!-- Les 10 polices proposées par le thème du Homepage Builder (--nfont) : sans
	     ce lien, choisir une police dans le panneau n'a aucun effet visuel, le
	     navigateur retombe sur une police système générique. -->
	<!-- Base de design v2 : la grille prend la police servie par l'instance (static/fonts/),
	     aucune requête vers Google, donc aucune adresse de visiteur qui part chez un tiers. -->
	{#if !designGrid}<link href={GRID_GOOGLE_FONTS_URL} rel="stylesheet" />{/if}
</svelte:head>

<style>
	:global(.hp-root) { font-family: 'Inter', sans-serif; }
	:global(.hp-root.hp-design) { font-family: var(--nx-font); background: var(--nx-bg); color: var(--nx-text); }
	.sg  { font-family: 'Space Grotesk', sans-serif; }
	/* ── Gradient text ── */
	.gt {
		background: linear-gradient(135deg, var(--nx-accent-2-soft) 0%, var(--nx-cyan) 100%);
		-webkit-background-clip: text; background-clip: text;
		-webkit-text-fill-color: transparent; color: transparent;
	}
	/* ── Decorative letter ── */
	.deco-letter {
		font-family: 'Space Grotesk', sans-serif;
		font-weight: 800;
		font-size: clamp(140px, 20vw, 280px);
		line-height: 1;
		background: linear-gradient(135deg, rgb(var(--nx-accent-2-rgb) / .5) 0%, rgb(var(--nx-cyan-rgb) / .2) 50%, transparent 80%);
		-webkit-background-clip: text; -webkit-text-fill-color: transparent; background-clip: text;
		pointer-events: none; user-select: none;
	}

	/* ── Glass card ── */
	.glass {
		background: rgba(255,255,255,.035);
		border: 1px solid rgba(255,255,255,.07);
		transition: background .2s, border-color .2s;
	}
	.glass:hover { background: rgba(255,255,255,.06); border-color: rgb(var(--nx-accent-2-rgb) / .3); }

	/* ── Module tile ── */
	.tile { position: relative; overflow: hidden; }
	.tile::after {
		content: '';
		position: absolute; bottom: 0; left: 0; right: 0; height: 2px;
		background: linear-gradient(90deg, var(--nx-accent-2-strong), var(--nx-cyan));
		transform: scaleX(0); transform-origin: left;
		transition: transform .3s ease;
	}
	.tile:hover::after { transform: scaleX(1); }

	/* ── Slide cross-fade ── */
	/* 60 crans, pas du continu : voir .as-progress dans ArticleSlideshow.svelte */
	.slide-progress { transform-origin: left; animation: slide-progress 6s steps(60, end) both; }
	@keyframes slide-progress { from { transform: scaleX(0); } to { transform: scaleX(1); } }
	.sfade { animation: sfade .5s ease forwards; }
	@keyframes sfade {
		from { opacity: 0; transform: scale(1.04); }
		to   { opacity: 1; transform: scale(1); }
	}

	/* ── Thread hover bar ── */
	.trow { position: relative; }
	.trow::before {
		content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 2px;
		background: linear-gradient(to bottom, var(--nx-accent-2-strong), var(--nx-cyan));
		transform: scaleY(0); transform-origin: center;
		transition: transform .2s ease;
	}
	.trow:hover::before { transform: scaleY(1); }

	/* ── Stat glow ── */
	@keyframes sglow {
		0%,100% { text-shadow: 0 0 0 rgb(var(--nx-accent-2-rgb) / 0); }
		50%      { text-shadow: 0 0 20px rgb(var(--nx-accent-2-rgb) / .5); }
	}
	.sglow { animation: sglow 4s ease-in-out infinite; }

	/* ── Online pulse ── */
	@keyframes opulse {
		0%   { box-shadow: 0 0 0 0 rgba(74,222,128,.5); }
		100% { box-shadow: 0 0 0 7px rgba(74,222,128,0); }
	}
	.opulse { animation: opulse 2s ease-out infinite; }

	/* ── Noise overlay ── */
	.noise::after {
		content: ''; position: absolute; inset: 0; pointer-events: none;
		background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.03'/%3E%3C/svg%3E");
		opacity: .4;
	}

	/* ── Scanline ── */
	.scanline::before {
		content: ''; position: absolute; inset: 0; pointer-events: none;
		background: repeating-linear-gradient(0deg, transparent, transparent 2px, rgba(0,0,0,.04) 2px, rgba(0,0,0,.04) 4px);
	}

	/* ── Dot grid bg ── */
	.dotbg {
		background-color: #05050a;
		background-image:
			radial-gradient(circle at 15% 40%, rgb(var(--nx-accent-2-rgb) / .1) 0%, transparent 45%),
			radial-gradient(circle at 85% 15%, rgb(var(--nx-cyan-rgb) / .07) 0%, transparent 35%),
			radial-gradient(rgba(255,255,255,.035) 1px, transparent 1px);
		background-size: 100%, 100%, 28px 28px;
	}

	/* card accent bottom line on hover */
	.card-hover {
		position: relative;
		transition: border-color .25s;
	}
	.card-hover::after {
		content: ''; position: absolute; bottom: 0; left: 0; right: 0; height: 1px;
		background: linear-gradient(90deg, transparent, rgb(var(--nx-accent-2-rgb) / .5), transparent);
		opacity: 0; transition: opacity .3s;
	}
	.card-hover:hover::after { opacity: 1; }

</style>

<!-- Le fond à points (et ses halos violet-cyan) n'apparaît plus quand la
     grille suit l'ambiance : il se montrait à travers le fond devenu
     transparent de la grille (signalé par Jonathan le 29/09). -->
<!-- Base de design v2 : la grille qui suit l'ambiance pose le fond et le texte de
     la base (clair ou sombre selon le visiteur), sur toute la feuille. -->
<div class="min-h-full hp-root" class:dotbg={!(hasGrid && gridTheme.follow_ambiance)} class:hp-design={designGrid}>

<!-- ═══════════════════════════════════════════════════════════════════
     GRID BUILDER v2 — remplace tout le contenu si un layout est publié
════════════════════════════════════════════════════════════════════════ -->
{#if hasGrid}
	<GridRenderer
		layout={gridLayout!}
		theme={gridTheme}
		ambiance={ambiancePalette(shellNow)}
		{instance}
		{user}
		{installedWidgets}
		{extensions}
	/>
{:else}

<!-- ═══════════════════════════════════════════════════════════════════
     FALLBACK — ancien système positions fixes (tant que pas de grid)
══════════════════════════════════════════════════════════════���═════════ -->

<!-- BANNER -->
{#if hasPos('banner')}
	<WidgetZone widgets={posWidgets('banner')} {instance} {user} layout="full" {installedWidgets} {extensions} />
{/if}

<!-- ═══════════════════════════════════════════════════════════════════
     HERO — position 'hero' (WidgetZone) ou fallback hardcodé
════════════════════════════════════════════════════════════════════════ -->
{#if hasPos('hero')}
	<WidgetZone widgets={posWidgets('hero')} {instance} {user} layout="full" {installedWidgets} {extensions} />
{:else}
<!-- Fallback hero hardcodé (tant qu'aucun widget n'est configuré) -->
<section class="relative overflow-hidden noise" style="background: #0a0a0f; border-bottom: 1px solid rgba(255,255,255,.05); min-height: 220px">

	<!-- Banner bg -->
	{#if instance.banner_url}
		<img src={instance.banner_url} alt="" class="absolute inset-0 w-full h-full object-cover" style="opacity:.06" />
	{/if}

	<!-- Orbs -->
	<div class="absolute -top-40 -left-20 w-[500px] h-[500px] rounded-full pointer-events-none"
	     style="background: radial-gradient(circle, rgb(var(--nx-accent-2-rgb) / .14) 0%, transparent 65%)"></div>
	<div class="absolute -bottom-20 right-0 w-96 h-96 rounded-full pointer-events-none"
	     style="background: radial-gradient(circle, rgb(var(--nx-cyan-rgb) / .08) 0%, transparent 65%)"></div>

	<!-- Decorative letter -->
	<div class="deco-letter absolute right-6 top-1/2 -translate-y-1/2 opacity-70 select-none pointer-events-none" aria-hidden="true">{heroLetter}</div>

	<div class="relative z-10 px-8 pt-6 pb-5 flex flex-col gap-4">

		<!-- Identity -->
		<div class="flex items-center gap-5">
			{#if instance.logo_url}
				<img src={instance.logo_url} alt={instance.name}
				     class="w-12 h-12 object-cover shrink-0" style="outline: 2px solid rgb(var(--nx-accent-2-rgb) / .5); outline-offset: 2px" />
			{:else}
				<div class="w-12 h-12 flex items-center justify-center shrink-0 sg text-xl font-black text-white"
				     style="background: linear-gradient(135deg, rgb(var(--nx-accent-2-rgb) / .4), rgb(var(--nx-cyan-rgb) / .15)); border: 1px solid rgb(var(--nx-accent-2-rgb) / .3)">
					{heroLetter}
				</div>
			{/if}
			<div>
				<!-- Le nom de l'instance vit dans la barre de contexte (taille unique
				     partout) ; le hero ne le répète plus pour éviter le doublon + l'effet
				     "le titre change de taille" en quittant l'accueil. Ici : accroche. -->
				<h1 class="sg font-extrabold leading-none mb-1" style="font-size: clamp(1.3rem,2.5vw,1.9rem)">
					<span class="gt">{instance.description || tFn('home.hero_welcome')}</span>
				</h1>
			</div>
		</div>

		<!-- Stats row -->
		<div class="flex flex-wrap items-stretch gap-0.5">
			{#each [
				{ value: instance.member_count.toLocaleString(), label: tFn('common.members'),  color: 'var(--nx-accent-2-soft)', glow: true },
				{ value: String(instance.online_count),                  label: tFn('common.online'), color: '#4ade80', online: true },
				{ value: instance.thread_count.toLocaleString(), label: tFn('common.topics'),   color: 'var(--nx-cyan-soft)', glow: false },
				{ value: instance.post_count.toLocaleString(),   label: tFn('nav.dm'), color: '#94a3b8', glow: false },
			] as stat}
				<div class="flex flex-col items-center justify-center px-6 py-2 gap-0.5"
				     style="background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.06)">
					<span class="sg font-black text-xl tabular-nums {stat.glow ? 'sglow' : ''}" style="color: {stat.color}">
						{#if stat.online}
							<span class="flex items-center gap-2">
								<span class="w-2 h-2 rounded-full opulse" style="background:#4ade80"></span>
								{stat.value}
							</span>
						{:else}
							{stat.value}
						{/if}
					</span>
					<span class="text-[9px] uppercase tracking-[.18em] font-bold" style="color: #374151">{stat.label}</span>
				</div>
			{/each}

			<!-- CTA -->
			<div class="flex items-center gap-2 ml-auto self-center pl-4">
				{#if data.user && (data.categories?.[0]?.slug ?? data.categories?.[0]?.id)}
					<a href="/forum/{data.categories?.[0]?.slug ?? data.categories?.[0]?.id}/new"
					   class="sg px-5 py-2.5 text-sm font-bold uppercase tracking-wider text-white transition-all"
					   style="background: linear-gradient(135deg, var(--nx-accent-2-strong) 0%, var(--nx-cyan-deep) 100%); border: 1px solid rgb(var(--nx-accent-2-rgb) / .4)">
						{tFn('common.new_topic')}
					</a>
				{:else}
					<a href="/auth/login"
					   class="sg px-4 py-2.5 text-sm font-bold uppercase tracking-wider transition-all"
					   style="color: #9ca3af; border: 1px solid rgba(255,255,255,.1)">
						{tFn('common.login')}
					</a>
					<a href="/auth/register"
					   class="sg px-5 py-2.5 text-sm font-bold uppercase tracking-wider text-white transition-all"
					   style="background: linear-gradient(135deg, var(--nx-accent-2-strong) 0%, var(--nx-cyan-deep) 100%); border: 1px solid rgb(var(--nx-accent-2-rgb) / .4)">
						{tFn('common.join')}
					</a>
				{/if}
			</div>
		</div>
	</div>
</section>
{/if}

<!-- ═══════════════════════════════════════════════════════════════════
     STATS-BAR — position 'stats-bar' (WidgetZone) — remplace les stats inline
════════════════════════════════════════════════════════════════════════ -->
{#if hasPos('stats-bar')}
	<div class="flex flex-wrap px-8 py-3 gap-0.5" style="background:#0d0d12; border-bottom:1px solid rgba(255,255,255,.05)">
		<WidgetZone widgets={posWidgets('stats-bar')} {instance} {user} layout="full" {installedWidgets} {extensions} />
	</div>
{/if}

<!-- ═══════════════════════════════════════════════════════════════════
     MAIN — position 'main' (WidgetZone) — above main content
════════════════════════════════════════════════════════════════════════ -->
{#if hasPos('main')}
	<WidgetZone widgets={posWidgets('main')} {instance} {user} layout="full" {installedWidgets} {extensions} />
{/if}

<!-- ═══════════════════════════════════════════════════════════════════
     MODULES ROW — 4 quick tiles
════════════════════════════════════════════════════════════════════════ -->
<div class="grid grid-cols-2 lg:grid-cols-4 gap-px" style="background: rgba(255,255,255,.04); border-bottom: 1px solid rgba(255,255,255,.05)">

	<!-- Tile 1 — Dernière actualité -->
	{#if heroArticle}
	<a href="/forum/{heroArticle.categoryId}/{heroArticle.id}"
	   class="tile glass group flex flex-col gap-2.5 p-5 transition-all duration-200">
		<div class="flex items-center gap-2">
			<svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="#a78bfa" stroke-width="2" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" d="M19 20H5a2 2 0 01-2-2V6a2 2 0 012-2h10l6 6v8a2 2 0 01-2 2z"/>
			</svg>
			<span class="sg text-[10px] font-black uppercase tracking-[.18em]" style="color: var(--nx-accent-2-soft)">{tFn('home.news')}</span>
		</div>
		<p class="sg text-sm font-bold leading-snug line-clamp-2 group-hover:text-violet-200 transition-colors" style="color: #e2e8f0">{heroArticle.title}</p>
		<span class="text-[10px] mt-auto" style="color: #4b5563">{heroArticle.categoryName}</span>
	</a>
	{:else}
	<div class="tile glass flex flex-col gap-2.5 p-5">
		<span class="sg text-[10px] font-black uppercase tracking-[.18em]" style="color: var(--nx-accent-2-soft)">{tFn('home.news')}</span>
		{tFn('common.no_article')}
	</div>
	{/if}

	<!-- Tile 2 — Dernier thread -->
	{#if recentThreads[0]}
	<a href="/forum/{recentThreads[0].category_id}/{recentThreads[0].id}"
	   class="tile glass group flex flex-col gap-2.5 p-5 transition-all duration-200">
		<div class="flex items-center gap-2">
			<svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="#67e8f9" stroke-width="2" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" d="M17 8h2a2 2 0 012 2v6a2 2 0 01-2 2h-2v4l-4-4H9a2 2 0 01-2-2v-6a2 2 0 012-2h8z"/>
			</svg>
			<span class="sg text-[10px] font-black uppercase tracking-[.18em]" style="color: var(--nx-cyan-soft)">{tFn('home.forum')}</span>
		</div>
		<p class="sg text-sm font-bold leading-snug line-clamp-2 group-hover:text-cyan-200 transition-colors" style="color: #e2e8f0">{recentThreads[0].title}</p>
		<span class="text-[10px] mt-auto" style="color: #4b5563">{recentThreads[0].category_name}</span>
	</a>
	{:else}
	<a href="/forum" class="tile glass flex flex-col gap-2.5 p-5">
		<span class="sg text-[10px] font-black uppercase tracking-[.18em]" style="color: var(--nx-cyan-soft)">{tFn('home.forum')}</span>
		{tFn('home.view_discussions')}
	</a>
	{/if}

	<!-- Tile 3 — Membres en ligne -->
	<div class="tile glass flex flex-col gap-2.5 p-5">
		<div class="flex items-center gap-2">
			<span class="w-2 h-2 rounded-full opulse" style="background:#4ade80"></span>
			<span class="sg text-[10px] font-black uppercase tracking-[.18em]" style="color: #4ade80">{tFn('home.online_members')}</span>
		</div>
		<p class="sg font-black text-4xl tabular-nums" style="color: #fff">{instance.online_count}</p>
		<span class="text-[10px] mt-auto" style="color: #4b5563">{tFn(new Intl.PluralRules($locale).select(instance.member_count) === 'one' ? 'common.members_total_one' : 'common.members_total', { count: instance.member_count.toLocaleString() })}</span>
	</div>

	<!-- Tile 4 — Chat -->
	<a href="/chat" class="tile glass group flex flex-col gap-2.5 p-5 transition-all duration-200">
		<div class="flex items-center gap-2">
			<svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="#fb923c" stroke-width="2" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>
			</svg>
			<span class="sg text-[10px] font-black uppercase tracking-[.18em]" style="color: #fb923c">{tFn('home.live_chat')}</span>
		</div>
		<p class="sg text-sm font-bold group-hover:text-orange-200 transition-colors" style="color: #e2e8f0">{tFn('home.join_channel')}</p>
		<span class="text-[10px] mt-auto" style="color: #4b5563">{tFn('home.realtime')}</span>
	</a>
</div>

<!-- ═══════════════════════════════════════════════════════════════════
     SLIDESHOW  ×  ACTIVITY FEED
════════════════════════════════════════════════════════════════════════ -->
<div class="grid grid-cols-1 lg:grid-cols-[1fr_300px]" style="border-bottom: 1px solid rgba(255,255,255,.05); min-height: 420px">

	<!-- ── Slideshow ── -->
	<div class="relative overflow-hidden scanline" style="background: #0a0a0f; min-height: 420px; border-right: 1px solid rgba(255,255,255,.05)">
		{#if slideArticles.length > 0}
			{@const slide = slideArticles[slideIndex]}

			{#key slideIndex}
				{#if slide.imageUrl}
					<img src={slide.imageUrl} alt="" class="sfade absolute inset-0 w-full h-full object-cover" style="opacity:.5" />
				{:else}
					<div class="sfade absolute inset-0" style="background: linear-gradient(135deg, #12012c 0%, #020c1b 100%)"></div>
				{/if}
			{/key}

			<!-- Layered overlays -->
			<div class="absolute inset-0 pointer-events-none" style="background: linear-gradient(105deg, rgba(5,5,10,.95) 30%, rgba(5,5,10,.5) 70%, transparent 100%)"></div>
			<div class="absolute inset-0 pointer-events-none" style="background: linear-gradient(to top, rgba(5,5,10,.9) 15%, transparent 60%)"></div>

			<!-- Violet glow bottom-left -->
			<div class="absolute bottom-0 left-0 w-72 h-48 pointer-events-none"
			     style="background: radial-gradient(ellipse at bottom left, rgb(var(--nx-accent-2-rgb) / .2), transparent 70%)"></div>

			<div class="relative z-10 h-full flex flex-col justify-end p-8 pb-10">
				<!-- Category -->
				{#if slide.categoryName}
					<div class="flex items-center gap-3 mb-3">
						<span class="h-px w-10" style="background: linear-gradient(to right, var(--nx-accent-2-strong), var(--nx-cyan))"></span>
						<span class="sg text-[10px] font-black uppercase tracking-[.22em]" style="color: var(--nx-accent-2-soft)">{slide.categoryName}</span>
					</div>
				{/if}

				<!-- Title -->
				<h2 class="sg font-extrabold text-white leading-tight line-clamp-3 max-w-2xl mb-3"
				    style="font-size: clamp(1.3rem, 2.2vw, 1.9rem); text-shadow: 0 2px 30px rgba(0,0,0,.9)">
					{slide.title}
				</h2>

				{#if slide.excerpt}
					<p class="text-sm line-clamp-2 max-w-xl mb-5 leading-relaxed" style="color: #6b7280">{slide.excerpt}</p>
				{/if}

				<!-- Meta + CTA -->
				<div class="flex items-center gap-5">
					<div class="flex items-center gap-2.5">
						<div class="w-7 h-7 overflow-hidden shrink-0" style="background: rgb(var(--nx-accent-2-rgb) / .3); outline: 1.5px solid rgb(var(--nx-accent-2-rgb) / .4); outline-offset: 1px">
							{#if slide.authorAvatar}
								<img src={slide.authorAvatar} alt="" class="w-full h-full object-cover" />
							{:else}
								<span class="w-full h-full flex items-center justify-center text-[11px] font-bold text-white">
									{slide.authorUsername?.charAt(0).toUpperCase() ?? '?'}
								</span>
							{/if}
						</div>
						<span class="text-sm" style="color: #9ca3af">{slide.authorUsername}</span>
						<span style="color: #374151">·</span>
						<span class="text-sm" style="color: #6b7280">{timeAgo(slide.createdAt)}</span>
					</div>
					<a href="/forum/{slide.categoryId}/{slide.id}"
					   class="sg ml-auto group flex items-center gap-2 px-5 py-2.5 text-sm font-bold uppercase tracking-wider text-white transition-all"
					   style="background: linear-gradient(135deg, rgb(var(--nx-accent-2-rgb) / .55), rgb(var(--nx-cyan-rgb) / .25)); border: 1px solid rgb(var(--nx-accent-2-rgb) / .45)">
						{tFn('common.read_article')}
						<svg class="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
							<path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/>
						</svg>
					</a>
				</div>

				<!-- Progress bar + nav -->
				{#if slideArticles.length > 1}
					<div class="flex items-center gap-3 mt-7">
						{#each slideArticles as _, i}
							<button onclick={() => { slideTo(i); startTimers(); }}
							        class="relative h-px transition-all duration-300 {i === slideIndex ? 'w-14' : 'w-4 opacity-25 hover:opacity-50'}"
							        style="background: rgba(255,255,255,.15)"
							        aria-label={tFn('home.slide_aria', { n: i+1 })}>
								{#if i === slideIndex}
									{#key cycle}
										<span class="slide-progress absolute top-[-1px] left-0 h-[3px] w-full"
										      style="animation-duration:{SLIDE_MS}ms; background: linear-gradient(to right, var(--nx-accent-2-strong), var(--nx-cyan))"></span>
									{/key}
								{/if}
							</button>
						{/each}
						<div class="ml-auto flex gap-1">
							<button onclick={() => { slidePrev(); startTimers(); }}
							        class="w-8 h-8 flex items-center justify-center transition-all"
							        style="border: 1px solid rgba(255,255,255,.08); color: #6b7280"
							        aria-label={tFn('common.back')}
							        onmouseenter={e => (e.currentTarget as HTMLElement).style.borderColor='rgb(var(--nx-accent-2-rgb) / .5)'}
							        onmouseleave={e => (e.currentTarget as HTMLElement).style.borderColor='rgba(255,255,255,.08)'}>
								<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7"/></svg>
							</button>
							<button onclick={() => { slideNext(); startTimers(); }}
							        class="w-8 h-8 flex items-center justify-center transition-all"
							        style="border: 1px solid rgba(255,255,255,.08); color: #6b7280"
							        aria-label={tFn('home.next')}
							        onmouseenter={e => (e.currentTarget as HTMLElement).style.borderColor='rgb(var(--nx-accent-2-rgb) / .5)'}
							        onmouseleave={e => (e.currentTarget as HTMLElement).style.borderColor='rgba(255,255,255,.08)'}>
								<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/></svg>
							</button>
						</div>
					</div>
				{/if}
			</div>
		{:else}
			<div class="flex items-center justify-center h-full" style="color: #374151">{tFn('common.no_article')}</div>
		{/if}
	</div>

	<!-- ── Activity Feed ── -->
	<div class="flex flex-col" style="background: #0d0d12">
		<div class="flex items-center justify-between px-5 py-3.5 shrink-0"
		     style="border-bottom: 1px solid rgba(255,255,255,.05)">
			<span class="sg text-[10px] font-black uppercase tracking-[.18em]" style="color: #6b7280">{tFn('home.forum_activity')}</span>
			<a href="/forum" class="sg text-[10px] font-bold uppercase tracking-wide transition-colors" style="color: #4b5563" onmouseenter={e => (e.target as HTMLElement).style.color='var(--nx-accent-2-soft)'} onmouseleave={e => (e.target as HTMLElement).style.color='#4b5563'}>
				{tFn('common.view_all')}
			</a>
		</div>

		<div class="flex-1 overflow-y-auto" style="divide-color: rgba(255,255,255,.04)">
			{#each recentThreads as thread, i}
			<a href="/forum/{thread.category_id}/{thread.id}"
			   class="trow flex items-start gap-3 px-5 py-4 transition-colors group"
			   style="border-bottom: 1px solid rgba(255,255,255,.04)"
			   onmouseenter={e => (e.currentTarget as HTMLElement).style.background='rgba(255,255,255,.025)'}
			   onmouseleave={e => (e.currentTarget as HTMLElement).style.background='transparent'}>
				<span class="sg text-[11px] font-black tabular-nums shrink-0 mt-0.5 w-5 text-right"
				      style="color: {i===0 ? 'var(--nx-accent-2-soft)' : i===1 ? 'var(--nx-cyan-soft)' : '#374151'}">
					{String(i+1).padStart(2,'0')}
				</span>
				<div class="flex-1 min-w-0">
					<p class="text-xs font-semibold line-clamp-2 leading-snug group-hover:text-white transition-colors" style="color: #d1d5db">
						{thread.title}
					</p>
					<div class="flex items-center gap-2 mt-1.5">
						<div class="w-4 h-4 overflow-hidden shrink-0" style="background: rgb(var(--nx-accent-2-rgb) / .35)">
							{#if thread.author_avatar}
								<img src={thread.author_avatar} alt="" class="w-full h-full object-cover" />
							{:else}
								<span class="flex items-center justify-center w-full h-full text-[8px] font-bold text-white">{thread.author_username?.charAt(0).toUpperCase() ?? '?'}</span>
							{/if}
						</div>
						<span class="text-[10px]" style="color: #4b5563">{thread.author_username}</span>
						<span class="text-[10px] ml-auto" style="color: #374151">{timeAgo(thread.created_at)}</span>
					</div>
				</div>
				{#if replyCount(thread.post_count) > 0}
					<span class="sg shrink-0 text-[10px] font-bold tabular-nums mt-0.5" style="color: #374151">{replyCount(thread.post_count)}</span>
				{/if}
			</a>
			{:else}
				<div class="flex items-center justify-center h-24" style="color: #374151; font-size: .75rem">{tFn('common.no_activity')}</div>
			{/each}
		</div>

		<div class="px-5 py-3 shrink-0" style="border-top: 1px solid rgba(255,255,255,.05)">
			<a href="/forum"
			   class="sg flex items-center justify-center gap-2 w-full py-2.5 text-[10px] font-black uppercase tracking-widest transition-all"
			   style="color: #6b7280; border: 1px solid rgba(255,255,255,.06)"
			   onmouseenter={e => { (e.currentTarget as HTMLElement).style.color='var(--nx-accent-2-soft)'; (e.currentTarget as HTMLElement).style.borderColor='rgb(var(--nx-accent-2-rgb) / .25)'; }}
			   onmouseleave={e => { (e.currentTarget as HTMLElement).style.color='#6b7280'; (e.currentTarget as HTMLElement).style.borderColor='rgba(255,255,255,.06)'; }}>
				{tFn('home.view_forum')}
				<svg class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/></svg>
			</a>
		</div>
	</div>
</div>

<!-- ═══════════════════════════════════════════════════════════════════
     SIDEBAR — position 'sidebar' (WidgetZone) — join-card etc.
════════════════════════════════════════════════════════════════════════ -->
{#if hasPos('sidebar')}
	<div class="px-6 py-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4"
	     style="border-bottom:1px solid rgba(255,255,255,.05); background:#08080d">
		<WidgetZone widgets={posWidgets('sidebar')} {instance} {user} layout="grid-3" {installedWidgets} {extensions} />
	</div>
{/if}

<!-- ═══════════════════════════════════════════════════════════════════
     FORUM THREADS GRID
════════════════════════════════════════════════════════════════════════ -->
{#if featuredThreads.length > 0}
<section class="px-6 py-8" style="border-bottom: 1px solid rgba(255,255,255,.05); background: #08080d">

	<div class="flex items-center gap-4 mb-6">
		<span class="sg text-[10px] font-black uppercase tracking-[.22em]" style="color: var(--nx-cyan-soft)">{tFn('home.latest_topics')}</span>
		<div class="flex-1 h-px" style="background: linear-gradient(to right, rgb(var(--nx-cyan-rgb) / .2), transparent)"></div>
		<a href="/forum" class="sg text-[10px] font-bold uppercase tracking-widest transition-colors" style="color: #4b5563"
		   onmouseenter={e => (e.target as HTMLElement).style.color='var(--nx-cyan-soft)'} onmouseleave={e => (e.target as HTMLElement).style.color='#4b5563'}>
			{tFn('common.see_all')}
		</a>
	</div>

	<div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
		{#each featuredThreads as thread}
		<a href="/forum/{thread.category_id}/{thread.id}"
		   class="card-hover group flex flex-col p-5 transition-all duration-250"
		   style="background: #12121a; border: 1px solid rgba(255,255,255,.06)"
		   onmouseenter={e => (e.currentTarget as HTMLElement).style.borderColor='rgb(var(--nx-accent-2-rgb) / .25)'}
		   onmouseleave={e => (e.currentTarget as HTMLElement).style.borderColor='rgba(255,255,255,.06)'}>

			<div class="flex items-start justify-between gap-2 mb-4">
				{#if thread.category_name}
					<span class="sg text-[9px] font-black uppercase tracking-widest px-2 py-0.5"
					      style="color: var(--nx-accent-2-soft); background: rgb(var(--nx-accent-2-rgb) / .1); border: 1px solid rgb(var(--nx-accent-2-rgb) / .2)">
						{thread.category_name}
					</span>
				{/if}
				<div class="flex items-center gap-1 ml-auto shrink-0" style="color: #374151">
					<svg class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
						<path stroke-linecap="round" stroke-linejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z"/>
					</svg>
					<span class="sg text-[10px] font-bold">{replyCount(thread.post_count)}</span>
				</div>
			</div>

			<h4 class="sg text-sm font-bold leading-snug line-clamp-3 flex-1 mb-5 group-hover:text-white transition-colors" style="color: #d1d5db">
				{thread.title}
			</h4>

			<div class="flex items-center gap-2 pt-4" style="border-top: 1px solid rgba(255,255,255,.05)">
				<div class="w-6 h-6 overflow-hidden shrink-0" style="background: rgb(var(--nx-accent-2-rgb) / .3); outline: 1px solid rgba(255,255,255,.07)">
					{#if thread.author_avatar}
						<img src={thread.author_avatar} alt="" class="w-full h-full object-cover" />
					{:else}
						<span class="flex items-center justify-center w-full h-full text-[9px] font-bold text-white">{thread.author_username?.charAt(0).toUpperCase() ?? '?'}</span>
					{/if}
				</div>
				<span class="text-[10px] truncate" style="color: #6b7280">{thread.author_username}</span>
				<span class="sg text-[10px] ml-auto shrink-0" style="color: #374151">{timeAgo(thread.created_at)}</span>
			</div>
		</a>
		{/each}
	</div>
</section>
{/if}

<!-- ═══════════════════════════════════════════════════════════════════
     ARTICLES
════════════════════════════════════════════════════════════════════════ -->
{#if articles.length > 0}
<section class="px-6 py-8" style="background: #0a0a0f">

	<div class="flex items-center gap-4 mb-6">
		<span class="sg text-[10px] font-black uppercase tracking-[.22em]" style="color: var(--nx-accent-2-soft)">{tFn('home.articles')}</span>
		<div class="flex-1 h-px" style="background: linear-gradient(to right, rgb(var(--nx-accent-2-rgb) / .2), transparent)"></div>
	</div>

	<!-- Hero article -->
	{#if heroArticle}
	<a href="/forum/{heroArticle.categoryId}/{heroArticle.id}"
	   class="card-hover group flex flex-col sm:flex-row overflow-hidden mb-3 transition-all duration-250"
	   style="background: #12121a; border: 1px solid rgba(255,255,255,.06)"
	   onmouseenter={e => (e.currentTarget as HTMLElement).style.borderColor='rgb(var(--nx-accent-2-rgb) / .25)'}
	   onmouseleave={e => (e.currentTarget as HTMLElement).style.borderColor='rgba(255,255,255,.06)'}>
		<div class="sm:w-64 h-44 sm:h-auto shrink-0 overflow-hidden relative">
			{#if heroArticle.imageUrl}
				<img src={heroArticle.imageUrl} alt={heroArticle.title}
				     class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700" style="opacity:.7" />
			{:else}
				<div class="w-full h-full flex items-center justify-center" style="background: linear-gradient(135deg, #12012c, #020c1b)">
					<span class="deco-letter" style="font-size: 5rem">{heroLetter}</span>
				</div>
			{/if}
			<div class="absolute inset-0 hidden sm:block" style="background: linear-gradient(to right, transparent 50%, #12121a 100%)"></div>
		</div>
		<div class="flex-1 flex flex-col justify-between p-6">
			<div>
				{#if heroArticle.categoryName}
					<div class="flex items-center gap-2 mb-2">
						<span class="h-px w-6" style="background: var(--nx-accent-2-strong)"></span>
						<span class="sg text-[10px] font-black uppercase tracking-[.18em]" style="color: var(--nx-accent-2-soft)">{heroArticle.categoryName}</span>
					</div>
				{/if}
				<h3 class="sg text-xl font-extrabold leading-tight mb-2 group-hover:text-violet-200 transition-colors" style="color: #f1f5f9">{heroArticle.title}</h3>
				{#if heroArticle.excerpt}
					<p class="text-sm leading-relaxed line-clamp-2" style="color: #6b7280">{heroArticle.excerpt}</p>
				{/if}
			</div>
			<div class="flex items-center gap-3 mt-4 pt-4" style="border-top: 1px solid rgba(255,255,255,.05)">
				<span class="text-xs font-semibold" style="color: var(--nx-accent-2-soft)">{heroArticle.authorUsername}</span>
				<span style="color: #374151">·</span>
				<span class="text-xs" style="color: #4b5563">{timeAgo(heroArticle.createdAt)}</span>
				<span class="ml-auto sg text-xs font-bold flex items-center gap-1 group-hover:text-violet-300 transition-colors" style="color: var(--nx-accent-2-soft)">
					Lire
					<svg class="w-3 h-3 group-hover:translate-x-0.5 transition-transform" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/></svg>
				</span>
			</div>
		</div>
	</a>
	{/if}

	<!-- Rest articles -->
	{#if restArticles.length > 0}
	<div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
		{#each restArticles as article}
		<a href="/forum/{article.categoryId}/{article.id}"
		   class="card-hover group flex gap-4 p-4 transition-all duration-250"
		   style="background: #12121a; border: 1px solid rgba(255,255,255,.06)"
		   onmouseenter={e => (e.currentTarget as HTMLElement).style.borderColor='rgb(var(--nx-accent-2-rgb) / .2)'}
		   onmouseleave={e => (e.currentTarget as HTMLElement).style.borderColor='rgba(255,255,255,.06)'}>
			{#if article.imageUrl}
				<img src={article.imageUrl} alt="" class="w-20 h-14 object-cover shrink-0 group-hover:opacity-90 transition-opacity" style="opacity:.7" />
			{:else}
				<div class="w-20 h-14 shrink-0 flex items-center justify-center" style="background: rgb(var(--nx-accent-2-rgb) / .08); border: 1px solid rgba(255,255,255,.05)">
					<span class="sg text-xl font-black" style="color: rgb(var(--nx-accent-2-rgb) / .35)">{heroLetter}</span>
				</div>
			{/if}
			<div class="flex-1 min-w-0 flex flex-col justify-between">
				<p class="text-xs font-bold line-clamp-2 leading-snug group-hover:text-white transition-colors" style="color: #d1d5db">{article.title}</p>
				<div class="flex items-center gap-1.5 mt-2">
					<span class="text-[10px] font-semibold" style="color: var(--nx-accent-2-soft)">{article.authorUsername}</span>
					<span style="color: #374151">·</span>
					<span class="text-[10px]" style="color: #4b5563">{timeAgo(article.createdAt)}</span>
				</div>
			</div>
		</a>
		{/each}
	</div>
	{/if}
</section>
{/if}

<!-- ═══════════════════════════════════════════════════════════════════
     AGENDA PUBLIC (module events-public)
════════════════════════════════════════════════════════════════════════ -->
{#if mods['events-public'] !== false && publicEvents.length > 0}
<section class="px-6 py-10" style="background: #07070c; border-top: 1px solid rgba(255,255,255,.05)">
	<div class="max-w-6xl mx-auto">
		<!-- Header -->
		<div class="flex items-end justify-between mb-6">
			<div>
				<div class="flex items-center gap-2 mb-1">
					<span class="text-[10px] font-bold tracking-widest uppercase" style="color: var(--nx-cyan)">Agenda</span>
				</div>
				<h2 class="text-xl font-bold text-white">{tFn('home.upcoming_events')}</h2>
			</div>
			<a href="/calendar" class="flex items-center gap-1.5 text-xs font-medium transition-colors"
				style="color: var(--nx-cyan)"
				onmouseenter={e => (e.currentTarget as HTMLElement).style.color='var(--nx-cyan-soft)'}
				onmouseleave={e => (e.currentTarget as HTMLElement).style.color='var(--nx-cyan)'}>
				{tFn('home.see_all')}
				<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/>
				</svg>
			</a>
		</div>

		<!-- Cards -->
		<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
			{#each publicEvents as ev}
				{@const d  = new Date(ev.starts_at)}
				{@const z  = { timeZone: showZone(ev, $viewerZone) }}
				{@const day = d.toLocaleDateString($locale, { day: 'numeric', ...z })}
				{@const mon = d.toLocaleDateString($locale, { month: 'short', ...z })}
				{@const time = ev.is_all_day ? tFn('home.all_day') : d.toLocaleTimeString($locale, { hour: '2-digit', minute: '2-digit', ...z })}
				<a href="/calendar" class="group relative flex flex-col rounded-2xl overflow-hidden transition-all duration-200"
					style="background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.07);"
					onmouseenter={e => { (e.currentTarget as HTMLElement).style.borderColor = 'rgb(var(--nx-cyan-rgb) / .35)'; (e.currentTarget as HTMLElement).style.background = 'rgb(var(--nx-cyan-rgb) / .06)' }}
					onmouseleave={e => { (e.currentTarget as HTMLElement).style.borderColor = 'rgba(255,255,255,.07)'; (e.currentTarget as HTMLElement).style.background = 'rgba(255,255,255,.04)' }}>

					<!-- Cover or date block -->
					{#if ev.cover_url}
						<div class="h-28 overflow-hidden relative">
							<img src={ev.cover_url} alt={ev.title} class="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"/>
							<div class="absolute inset-0" style="background: linear-gradient(to top, rgba(0,0,0,.6) 0%, transparent 60%)"></div>
							<!-- Date badge -->
							<div class="absolute top-2.5 left-2.5 flex flex-col items-center justify-center w-11 h-11 rounded-xl text-white font-bold"
								style="background: rgb(var(--nx-cyan-rgb) / .85); backdrop-filter: blur(4px)">
								<span class="text-base leading-none">{day}</span>
								<span class="text-[9px] uppercase tracking-wider opacity-90">{mon}</span>
							</div>
						</div>
					{:else}
						<!-- Date block (no cover) -->
						<div class="flex items-center gap-3 px-4 pt-4 pb-2">
							<div class="flex flex-col items-center justify-center w-11 h-11 rounded-xl shrink-0 font-bold text-white"
								style="background: linear-gradient(135deg, #0891b2, var(--nx-cyan))">
								<span class="text-base leading-none">{day}</span>
								<span class="text-[9px] uppercase tracking-wider opacity-90">{mon}</span>
							</div>
							<div class="h-px flex-1" style="background: rgb(var(--nx-cyan-rgb) / .2)"></div>
						</div>
					{/if}

					<!-- Content -->
					<div class="flex flex-col flex-1 px-4 {ev.cover_url ? 'pt-3' : 'pt-1'} pb-4 gap-1.5">
						<p class="text-sm font-semibold text-white leading-snug line-clamp-2 group-hover:text-cyan-300 transition-colors">{ev.title}</p>
						{#if ev.location}
							<div class="flex items-center gap-1 text-[11px]" style="color: #6b7280">
								<svg class="w-3 h-3 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
									<path stroke-linecap="round" stroke-linejoin="round" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"/>
									<path stroke-linecap="round" stroke-linejoin="round" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"/>
								</svg>
								<span class="truncate">{ev.location}</span>
							</div>
						{/if}
						<div class="flex items-center justify-between mt-auto pt-1.5">
							<span class="text-[10px] font-medium" style="color: var(--nx-cyan)">{time}</span>
							{#if ev.rsvp_enabled}
								<span class="text-[10px] px-1.5 py-0.5 rounded-full font-medium"
									style="background: rgb(var(--nx-cyan-rgb) / .15); color: var(--nx-cyan-soft); border: 1px solid rgb(var(--nx-cyan-rgb) / .25)">
									RSVP
								</span>
							{/if}
						</div>
					</div>
				</a>
			{/each}
		</div>
	</div>
</section>
{/if}

<!-- ═══════════════════════════════════════════════════════════════════
     WIDE-1 / WIDE-2 — positions (WidgetZone)
════════════════════════════════════════════════════════════════════════ -->
{#if hasPos('wide-1')}
	<section style="border-bottom:1px solid rgba(255,255,255,.05)">
		<WidgetZone widgets={posWidgets('wide-1')} {instance} {user} layout="full" {installedWidgets} {extensions} />
	</section>
{/if}
{#if hasPos('half-1') || hasPos('half-2')}
	<div class="grid grid-cols-1 md:grid-cols-2 gap-0" style="border-bottom:1px solid rgba(255,255,255,.05)">
		{#if hasPos('half-1')}
			<div style="border-right:1px solid rgba(255,255,255,.05)">
				<WidgetZone widgets={posWidgets('half-1')} {instance} {user} layout="full" {installedWidgets} {extensions} />
			</div>
		{/if}
		{#if hasPos('half-2')}
			<div>
				<WidgetZone widgets={posWidgets('half-2')} {instance} {user} layout="full" {installedWidgets} {extensions} />
			</div>
		{/if}
	</div>
{/if}

{#if hasPos('wide-2')}
	<section style="border-bottom:1px solid rgba(255,255,255,.05)">
		<WidgetZone widgets={posWidgets('wide-2')} {instance} {user} layout="full" {installedWidgets} {extensions} />
	</section>
{/if}

{#if hasPos('trio-1') || hasPos('trio-2') || hasPos('trio-3')}
	<div class="grid grid-cols-1 md:grid-cols-3 gap-0" style="border-bottom:1px solid rgba(255,255,255,.05)">
		{#if hasPos('trio-1')}
			<div style="border-right:1px solid rgba(255,255,255,.05)">
				<WidgetZone widgets={posWidgets('trio-1')} {instance} {user} layout="full" {installedWidgets} {extensions} />
			</div>
		{/if}
		{#if hasPos('trio-2')}
			<div style="border-right:1px solid rgba(255,255,255,.05)">
				<WidgetZone widgets={posWidgets('trio-2')} {instance} {user} layout="full" {installedWidgets} {extensions} />
			</div>
		{/if}
		{#if hasPos('trio-3')}
			<div>
				<WidgetZone widgets={posWidgets('trio-3')} {instance} {user} layout="full" {installedWidgets} {extensions} />
			</div>
		{/if}
	</div>
{/if}

<!-- ═══════════════════════════════════════════════════════════════════
     FOOTER POSITIONS — footer-1 / footer-2 / footer-3 / footer-bar
════════════════════════════════════════════════════════════════════════ -->
{#if hasPos('footer-1') || hasPos('footer-2') || hasPos('footer-3')}
	<div class="grid grid-cols-1 md:grid-cols-3 gap-0" style="border-top:1px solid rgba(255,255,255,.05)">
		{#if hasPos('footer-1')}
			<div style="border-right:1px solid rgba(255,255,255,.05)">
				<WidgetZone widgets={posWidgets('footer-1')} {instance} {user} layout="full" {installedWidgets} {extensions} />
			</div>
		{/if}
		{#if hasPos('footer-2')}
			<div style="border-right:1px solid rgba(255,255,255,.05)">
				<WidgetZone widgets={posWidgets('footer-2')} {instance} {user} layout="full" {installedWidgets} {extensions} />
			</div>
		{/if}
		{#if hasPos('footer-3')}
			<div>
				<WidgetZone widgets={posWidgets('footer-3')} {instance} {user} layout="full" {installedWidgets} {extensions} />
			</div>
		{/if}
	</div>
{/if}
{#if hasPos('footer-bar')}
	<div style="border-top:1px solid rgba(255,255,255,.05)">
		<WidgetZone widgets={posWidgets('footer-bar')} {instance} {user} layout="full" {installedWidgets} {extensions} />
	</div>
{/if}

<div class="h-8 lg:hidden"></div>

{/if}<!-- end {#if hasGrid} fallback -->
</div>
