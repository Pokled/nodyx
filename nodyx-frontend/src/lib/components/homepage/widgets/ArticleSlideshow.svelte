<script lang="ts">
	import { thumb, thumbSrcset } from '$lib/thumb'
	import { pauseOffscreen } from '$lib/actions/pauseOffscreen'
	import { onMount, onDestroy } from 'svelte'
	import { t, locale } from '$lib/i18n'

	const tFn = $derived($t)
	const loc = $derived($locale)

	// ── Types ────────────────────────────────────────────────────────────────
	type SourceArticles = {
		type:        'articles'
		limit?:      number
		category_id?: string
	}
	type SourceVideo = {
		type:      'video'
		title:     string
		url:       string
		excerpt?:  string
		thumbnail?: string
		cta_url?:  string
		cta_text?: string
		label?:    string
	}
	type SourceCustom = {
		type:           'custom'
		title:          string
		image_url?:     string
		excerpt?:       string
		category_label?: string
		cta_url?:       string
		cta_text?:      string
	}
	type Source = SourceArticles | SourceVideo | SourceCustom

	interface Slide {
		title:          string
		imageUrl?:      string
		excerpt?:       string
		categoryLabel?: string
		authorUsername?: string
		authorAvatar?:  string
		createdAt?:     string
		href?:          string
		isVideo?:       boolean
		videoId?:       string
	}

	interface Props {
		config:    Record<string, unknown>
		instance?: Record<string, unknown>
		user?:     Record<string, unknown> | null
		title?:    string
	}

	let { config }: Props = $props()

	// ── Config parsing ───────────────────────────────────────────────────────
	const sources   = $derived((config.sources as Source[] | undefined) ?? ([{ type: 'articles', limit: 5 }] as Source[]))
	const slideMs   = $derived((config.slide_ms  as number | undefined)  ?? 6000)
	const height    = $derived((config.height    as string | undefined)  ?? '420px')
	const showExcerpt = $derived((config.show_excerpt as boolean | undefined) ?? true)

	// ── State ────────────────────────────────────────────────────────────────
	let slides      = $state<Slide[]>([])
	let loading     = $state(true)
	let slideIndex  = $state(0)
	// La barre de progression est une animation CSS ; sa fin fait avancer la diapositive.
	// `cycle` la relance (nouvel élément) à chaque changement. Minuterie seulement pour
	// qui demande « moins d'animations » (la barre n'y joue pas).
	let cycle       = $state(0)
	let slideTimer: ReturnType<typeof setInterval> | null = null
	// Survol ou focus clavier : la barre s'arrête (CSS), et le filet ci-dessous aussi
	let held        = $state(false)

	// ── YouTube helpers ──────────────────────────────────────────────────────
	function extractYoutubeId(url: string): string | null {
		const m = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/)
		return m?.[1] ?? null
	}
	function youtubeThumbnail(id: string): string {
		return `https://img.youtube.com/vi/${id}/maxresdefault.jpg`
	}

	// ── Fetch sources ────────────────────────────────────────────────────────
	async function fetchSlides() {
		loading = true
		const all: Slide[] = []

		for (const src of sources) {
			if (src.type === 'articles') {
				try {
					const limit = src.limit ?? 5
					const catParam = src.category_id ? `&category_id=${encodeURIComponent(src.category_id)}` : ''
					const res  = await fetch(`/api/v1/instance/threads/featured?limit=${limit}${catParam}`)
					if (res.ok) {
						const { articles } = await res.json() as { articles: any[] }
						for (const a of articles) {
							all.push({
								title:          a.title,
								imageUrl:        a.imageUrl   ?? undefined,
								excerpt:         a.excerpt    ?? undefined,
								categoryLabel:   a.categoryName ?? undefined,
								authorUsername:  a.authorUsername ?? undefined,
								authorAvatar:    a.authorAvatar   ?? undefined,
								createdAt:       a.createdAt  ?? undefined,
								href:            a.categoryId && a.id ? `/forum/${a.categoryId}/${a.id}` : undefined,
							})
						}
					}
				} catch { /* skip */ }

			} else if (src.type === 'video') {
				const videoId = extractYoutubeId(src.url)
				all.push({
					title:         src.title,
					imageUrl:      src.thumbnail || (videoId ? youtubeThumbnail(videoId) : undefined),
					excerpt:       src.excerpt,
					categoryLabel: src.label ?? tFn('widgets.video'),
					isVideo:       true,
					videoId:       videoId ?? undefined,
					href:          src.cta_url || src.url,
				})

			} else if (src.type === 'custom') {
				all.push({
					title:         src.title,
					imageUrl:      src.image_url,
					excerpt:       src.excerpt,
					categoryLabel: src.category_label,
					href:          src.cta_url,
				})
			}
		}

		slides      = all
		slideIndex  = 0
		loading     = false
		startTimers()
	}

	// ── Slideshow logic ──────────────────────────────────────────────────────
	function slideTo(i: number) {
		slideIndex  = ((i % slides.length) + slides.length) % slides.length
		cycle++
	}
	function slideNext() { slideTo(slideIndex + 1) }
	function slidePrev() { slideTo(slideIndex - 1) }

	function startTimers() {
		if (slides.length < 2) return
		if (slideTimer) clearInterval(slideTimer)
		slideTimer = null
		cycle++
		if (matchMedia('(prefers-reduced-motion: reduce)').matches) slideTimer = setInterval(slideNext, slideMs)
	}
	// Filet : si la barre ne joue jamais (masquée par un CSS d'instance), on avance quand même.
	// Quand elle joue, sa fin arrive avant et ce délai est annulé au changement de `cycle`.
	$effect(() => {
		cycle
		if (slides.length < 2 || slideTimer || held) return
		const t = setTimeout(slideNext, slideMs * 2)
		return () => clearTimeout(t)
	})

	// ── Lifecycle ────────────────────────────────────────────────────────────
	onMount(fetchSlides)
	onDestroy(() => {
		if (slideTimer) clearInterval(slideTimer)
	})

	// ── Time helper ──────────────────────────────────────────────────────────
	function timeAgo(dateStr: string): string {
		const min = (new Date(dateStr).getTime() - Date.now()) / 60000 // négatif = passé
		// Style court : « narrow » écrit « -9 h » en français, au lieu de « il y a 9 h »
		const rtf = new Intl.RelativeTimeFormat(loc, { numeric: 'auto', style: 'short' })
		if (Math.abs(min) < 60) return rtf.format(Math.round(min), 'minute')
		const h = min / 60
		if (Math.abs(h) < 24)   return rtf.format(Math.round(h), 'hour')
		return rtf.format(Math.round(h / 24), 'day')
	}
</script>

<div class="as-root" style="height: {height}" use:pauseOffscreen
	onmouseenter={() => (held = true)} onmouseleave={() => (held = false)}
	onfocusin={() => (held = true)} onfocusout={() => (held = false)}>
	{#if loading}
		<div class="as-loading">
			<span class="as-spinner"></span>
		</div>

	{:else if slides.length === 0}
		<div class="as-empty">{tFn('widgets.no_content')}</div>

	{:else}
		{@const slide = slides[slideIndex]}

		<!-- Background image -->
		{#key slideIndex}
			{#if slide.imageUrl}
				<img src={thumb(slide.imageUrl, 960)} srcset={thumbSrcset(slide.imageUrl, 960)} alt="" class="as-bg sfade" decoding="async" />
			{:else}
				<div class="as-bg-fallback sfade"></div>
			{/if}
		{/key}

		<!-- Overlays -->
		<div class="as-overlay-l"></div>
		<div class="as-overlay-b"></div>
		<div class="as-glow"></div>

		<!-- Video play badge -->
		{#if slide.isVideo}
			<a
				href={slide.href}
				target="_blank"
				rel="noopener noreferrer"
				class="as-play"
				aria-label={tFn('widgets.watch_video')}
			>
				<svg viewBox="0 0 24 24" fill="currentColor">
					<path d="M8 5v14l11-7z"/>
				</svg>
			</a>
		{/if}

		<!-- Content -->
		<div class="as-content">
			{#if slide.categoryLabel}
				<div class="as-category">
					<span class="as-cat-line"></span>
					<span class="as-cat-text">{slide.categoryLabel}</span>
					{#if slide.isVideo}
						<span class="as-cat-badge">▶ {tFn('widgets.video')}</span>
					{/if}
				</div>
			{/if}

			<h2 class="as-title">
				{#if slide.href && !slide.isVideo}
					<a href={slide.href}>{slide.title}</a>
				{:else}
					{slide.title}
				{/if}
			</h2>

			{#if showExcerpt && slide.excerpt}
				<p class="as-excerpt">{slide.excerpt}</p>
			{/if}

			<div class="as-meta">
				{#if slide.authorUsername}
					<div class="as-author">
						<div class="as-avatar">
							{#if slide.authorAvatar}
								<img src={thumb(slide.authorAvatar, 32)} srcset={thumbSrcset(slide.authorAvatar, 32)} alt="" decoding="async" />
							{:else}
								<span>{slide.authorUsername.charAt(0).toUpperCase()}</span>
							{/if}
						</div>
						<span class="as-author-name">{slide.authorUsername}</span>
						{#if slide.createdAt}
							<span class="as-dot">·</span>
							<span class="as-date">{timeAgo(slide.createdAt)}</span>
						{/if}
					</div>
				{/if}

				{#if slide.href}
					<a
						href={slide.href}
						target={slide.isVideo ? '_blank' : undefined}
						rel={slide.isVideo ? 'noopener noreferrer' : undefined}
						class="as-cta"
					>
						{slide.isVideo ? '▶ ' + tFn('widgets.watch') : tFn('widgets.read')}
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
							<path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/>
						</svg>
					</a>
				{/if}
			</div>

			<!-- Progress + nav -->
			{#if slides.length > 1}
				<div class="as-nav">
					<div class="as-dots">
						{#each slides as _, i}
							<button
								class="as-dot-btn"
								class:as-dot-btn--active={i === slideIndex}
								onclick={() => { slideTo(i); startTimers() }}
								aria-label={tFn('home.slide_aria', { n: i+1 })}
							>
								{#if i === slideIndex}
									{#key cycle}
										<span class="as-progress" style="animation-duration:{slideMs}ms" onanimationend={slideNext}></span>
									{/key}
								{/if}
							</button>
						{/each}
					</div>
					<div class="as-arrows">
						<button class="as-arrow" onclick={() => { slidePrev(); startTimers() }} aria-label={tFn('common.previous')}>
							<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
								<path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7"/>
							</svg>
						</button>
						<button class="as-arrow" onclick={() => { slideNext(); startTimers() }} aria-label={tFn('common.next')}>
							<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
								<path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/>
							</svg>
						</button>
					</div>
				</div>
			{/if}
		</div>
	{/if}
</div>

<style>
	/* ── Root ──────────────────────────────────────────────────────────────── */
	.as-root {
		/* Couche de base (rarement visible, .as-bg-fallback la recouvre) :
		   suit le fond de site --nb, pas --nc (réservé aux surfaces "carte"). */
		position: relative;
		width: 100%;
		overflow: hidden;
		border-radius: var(--nr, 0px);
		background: var(--nb, #06060d);
	}

	/* ── Background ─────────────────────────────────────────────────────────── */
	.as-bg {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
		opacity: .48;
	}
	.as-bg-fallback {
		/* Dégradé de secours (pas d'image) : suit primary/accent du thème plutôt
		   qu'un violet fixe, pour rester cohérent avec un préthème différent. */
		position: absolute;
		inset: 0;
		background: linear-gradient(135deg, rgb(var(--np-rgb) / .35) 0%, var(--nb, #020c1b) 100%);
	}

	/* ── Overlays ───────────────────────────────────────────────────────────── */
	.as-overlay-l {
		position: absolute;
		inset: 0;
		background: linear-gradient(105deg, rgba(4,4,10,.96) 28%, rgba(4,4,10,.45) 65%, transparent 100%);
		pointer-events: none;
	}
	.as-overlay-b {
		position: absolute;
		inset: 0;
		background: linear-gradient(to top, rgba(4,4,10,.92) 12%, transparent 55%);
		pointer-events: none;
	}
	.as-glow {
		position: absolute;
		bottom: 0; left: 0;
		width: 320px; height: 200px;
		background: radial-gradient(ellipse at bottom left, rgb(var(--np-rgb) / .18), transparent 70%);
		pointer-events: none;
	}

	/* ── Loading / Empty ────────────────────────────────────────────────────── */
	.as-loading,
	.as-empty {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		color: var(--ntm, #374151);
		font-size: 13px;
	}
	.as-spinner {
		width: 24px; height: 24px;
		border: 2px solid rgb(var(--np-rgb) / .2);
		border-top-color: var(--np);
		border-radius: 50%;
		animation: spin .7s linear infinite;
	}
	@keyframes spin { to { transform: rotate(360deg) } }

	/* ── Video play button ──────────────────────────────────────────────────── */
	.as-play {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		z-index: 4;
	}
	.as-play svg {
		width: 64px; height: 64px;
		color: rgba(255,255,255,.85);
		background: rgb(var(--np-rgb) / .35);
		border-radius: 50%;
		padding: 14px;
		border: 2px solid rgb(var(--np-rgb) / .5);
		transition: transform .15s, background .15s;
		filter: drop-shadow(0 4px 24px rgb(var(--np-rgb) / .4));
	}
	.as-play:hover svg {
		transform: scale(1.08);
		background: rgb(var(--np-rgb) / .55);
	}

	/* ── Content ────────────────────────────────────────────────────────────── */
	.as-content {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		justify-content: flex-end;
		padding: 2rem 2rem 2.25rem;
		z-index: 5;
	}

	/* ── Category ───────────────────────────────────────────────────────────── */
	.as-category {
		display: flex;
		align-items: center;
		gap: .75rem;
		margin-bottom: .75rem;
	}
	.as-cat-line {
		height: 1px;
		width: 2.5rem;
		background: linear-gradient(to right, var(--np), var(--na));
		flex-shrink: 0;
	}
	.as-cat-text {
		font-size: 10px;
		font-weight: 800;
		text-transform: uppercase;
		letter-spacing: .22em;
		color: var(--np);
	}
	.as-cat-badge {
		font-size: 10px;
		font-weight: 700;
		color: var(--na);
		background: rgb(var(--na-rgb) / .12);
		border: 1px solid rgb(var(--na-rgb) / .25);
		padding: 1px 7px;
		border-radius: 3px;
	}

	/* ── Title ──────────────────────────────────────────────────────────────── */
	.as-title {
		font-size: clamp(1.25rem, 2.2vw, 1.85rem);
		font-weight: var(--nfwh, 800);
		color: var(--nt, #fff);
		line-height: 1.25;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		display: -webkit-box;
		-webkit-box-orient: vertical;
		overflow: hidden;
		max-width: 680px;
		text-shadow: 0 2px 14px rgb(0 0 0 / .45);
		margin-bottom: .6rem;
		text-shadow: 0 2px 30px rgba(0,0,0,.9);
	}
	.as-title a {
		color: inherit;
		text-decoration: none;
		transition: color .15s;
	}
	.as-title a:hover { color: var(--nl, var(--np)); }

	/* ── Excerpt ────────────────────────────────────────────────────────────── */
	.as-excerpt {
		font-size: 13px;
		/* Toujours posé sur le voile sombre de l'image : un blanc adouci se lit, un gris non */
		color: rgb(255 255 255 / .8);
		line-height: 1.6;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		display: -webkit-box;
		-webkit-box-orient: vertical;
		overflow: hidden;
		max-width: 560px;
		margin-bottom: 1.1rem;
	}

	/* ── Meta row ───────────────────────────────────────────────────────────── */
	.as-meta {
		display: flex;
		align-items: center;
		gap: 1.25rem;
	}
	.as-author {
		display: flex;
		align-items: center;
		gap: .6rem;
	}
	.as-avatar {
		width: 28px; height: 28px;
		overflow: hidden;
		background: rgb(var(--np-rgb) / .3);
		outline: 1.5px solid rgb(var(--np-rgb) / .4);
		outline-offset: 1px;
		border-radius: 2px;
		display: flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
	}
	.as-avatar img { width: 100%; height: 100%; object-fit: cover; }
	.as-avatar span { font-size: 11px; font-weight: 700; color: #fff; }
	.as-author-name { font-size: 13px; color: var(--ntm, #9ca3af); }
	.as-dot { color: var(--ntm, #374151); }
	.as-date { font-size: 13px; color: var(--ntm, #6b7280); }

	/* CTA sur fond dégradé primary/accent : texte blanc fixe pour le contraste,
	   pas --nl (qui pourrait se fondre dans le dégradé selon le préthème). */
	.as-cta {
		margin-left: auto;
		display: flex;
		align-items: center;
		gap: .5rem;
		padding: .5rem 1.25rem;
		font-size: 12px;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: .1em;
		/* Le bouton principal du site (12/12) : plein, de la couleur d'accent, comme « Inscription » */
		color: var(--nx-on-accent, #fff);
		text-decoration: none;
		background: var(--np);
		border: 1px solid transparent;
		border-radius: var(--nx-r-controle, 6px);
		box-shadow: 0 8px 20px -10px rgb(var(--np-rgb) / .8);
		transition: background .15s, transform .15s, box-shadow .15s;
		white-space: nowrap;
	}
	.as-cta:hover {
		background: var(--nx-header-accent-strong, var(--np));
		box-shadow: 0 10px 24px -8px rgb(var(--np-rgb) / .9);
	}
	.as-cta:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
	.as-cta svg { width: 14px; height: 14px; transition: transform .15s; }
	.as-cta:hover svg { transform: translateX(3px); }

	/* ── Navigation ─────────────────────────────────────────────────────────── */
	.as-nav {
		display: flex;
		align-items: center;
		gap: .75rem;
		margin-top: 1.5rem;
	}
	.as-dots {
		display: flex;
		align-items: center;
		gap: .5rem;
	}
	.as-dot-btn {
		position: relative;
		height: 2px;
		background: var(--nborder, rgba(255,255,255,.15));
		border: none;
		padding: 0;
		cursor: pointer;
		transition: width .3s, opacity .3s;
		width: 16px;
		opacity: .3;
	}
	.as-dot-btn--active {
		width: 56px;
		opacity: 1;
	}
	.as-progress {
		position: absolute;
		top: -1px;
		left: 0;
		width: 100%;
		height: 4px;
		background: linear-gradient(to right, var(--np), var(--na));
		transform-origin: left;
		/* 60 crans (10 par seconde), pas une animation continue : sans carte graphique,
		   le continu recompose la page 60 fois par seconde (mesuré : 2 fois le coût de
		   l'ancienne minuterie, et 4 fois celui des crans). */
		animation: as-progress 6s steps(60, end) both;
	}
	@keyframes as-progress { from { transform: scaleX(0); } to { transform: scaleX(1); } }
	/* Pause au survol et quand on navigue au clavier dedans : on lit sans que ça défile (12/12) */
	.as-root:hover .as-progress, .as-root:focus-within .as-progress { animation-play-state: paused; }
	.as-arrows {
		margin-left: auto;
		display: flex;
		gap: 4px;
	}
	.as-arrow {
		width: 32px; height: 32px;
		display: flex;
		align-items: center;
		justify-content: center;
		border: var(--nbw, 1px) solid var(--nborder, rgba(255,255,255,.08));
		background: transparent;
		color: var(--ntm, #6b7280);
		cursor: pointer;
		transition: border-color .15s, color .15s;
		border-radius: 2px;
	}
	.as-arrow:hover {
		border-color: rgb(var(--np-rgb) / .5);
		color: var(--np);
	}
	.as-arrow svg { width: 14px; height: 14px; }

	/* ── Fade animation ─────────────────────────────────────────────────────── */
	:global(.sfade) {
		animation: sfade .45s ease;
	}
	@keyframes sfade {
		from { opacity: 0; }
		to   { opacity: 1; }
	}

	/* ── Responsive ─────────────────────────────────────────────────────────── */
	@media (max-width: 639px) {
		.as-content { padding: 1.25rem 1.25rem 1.5rem; }
		.as-cta { display: none; }
		.as-excerpt { display: none; }
	}
</style>
