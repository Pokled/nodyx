<script lang="ts">
	import { findPlaceChannel } from '$lib/eventPlace';
	import { placeChips } from '$lib/actions/placeChips'
	import { t, locale } from '$lib/i18n';
	const tFn = $derived($t);
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import type { PageData, ActionData } from './$types';
	import { viewerZone, showZone, zoneNote, organizerTime } from '$lib/eventTime';
	import { page } from '$app/state';
	import { jsonLdScript, absoluteUrl, plainText } from '$lib/jsonLd';
	import { previewMentions } from '$lib/mentions';
	import EventVisual from '$lib/components/EventVisual.svelte';
	import { onMount } from 'svelte';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	// « Prévenir les inscrits » (SPECS/NODYX_MENTIONS_CDC.md §10, D64) : seulement pour
	// qui en a le droit (D61, le cœur le dit) et s'il y a quelqu'un à prévenir. Le bouton
	// ouvre le salon choisi avec la mention déjà écrite : rien n'est envoyé sans la personne.
	let notifyCount = $state(0);
	const textChannels = $derived(((page.data as any)?.channels ?? []).filter((c: any) => c.type === 'text'));
	let notifyChannel = $state('');
	onMount(async () => {
		if (!data.token) return;
		const p = await previewMentions(['g:event:' + data.event.id], data.token);
		const g = p?.groups.find(x => x.key === 'event:' + data.event.id);
		if (g && !g.forbidden) notifyCount = g.count;
	});
	$effect(() => { if (!notifyChannel && textChannels.length) notifyChannel = textChannels[0].id; });

	const ev  = $derived(data.event);
	// Le jeu de l'événement, ou son icône (D66)
	const hasLook = $derived(!!(ev.game_cover || ev.icon));

	// ── Référencement ──
	const seoImage = $derived(absoluteUrl(page.url.origin, ev.cover_url) ?? `${page.url.origin}/og-image.jpg`);
	const seoDescription = $derived(plainText(ev.description, 300) || ev.title);
	const seoEvent = $derived.by(() => {
		const online = !!ev.location && /^https?:\/\//.test(ev.location);
		const place = ev.location && !online
			? { '@type': 'Place', name: ev.location, address: ev.location,
				...(ev.location_lat && ev.location_lng ? { geo: { '@type': 'GeoCoordinates', latitude: Number(ev.location_lat), longitude: Number(ev.location_lng) } } : {}) }
			: null;
		const virtual = online ? { '@type': 'VirtualLocation', url: ev.location } : null;
		const price = ev.ticket_price === null || ev.ticket_price === undefined || ev.ticket_price === '' ? null : Number(ev.ticket_price);
		return {
			'@context': 'https://schema.org',
			'@type': 'Event',
			name: ev.title,
			description: seoDescription,
			startDate: ev.is_all_day ? String(ev.starts_at).slice(0, 10) : ev.starts_at,
			...(ev.ends_at ? { endDate: ev.is_all_day ? String(ev.ends_at).slice(0, 10) : ev.ends_at } : {}),
			eventStatus: ev.is_cancelled ? 'https://schema.org/EventCancelled' : 'https://schema.org/EventScheduled',
			eventAttendanceMode: virtual && !place ? 'https://schema.org/OnlineEventAttendanceMode' : 'https://schema.org/OfflineEventAttendanceMode',
			...(place || virtual ? { location: place ?? virtual } : {}),
			image: [seoImage],
			url: page.url.origin + page.url.pathname,
			organizer: { '@type': 'Organization', name: page.data.communityName ?? 'Nodyx', url: page.url.origin },
			...(price !== null ? { offers: { '@type': 'Offer', price, priceCurrency: ev.ticket_currency || 'EUR', availability: 'https://schema.org/InStock', url: ev.ticket_url || page.url.origin + page.url.pathname } } : {}),
		};
	});
	const me  = $derived(data.event.my_rsvp ?? null);

	let deleting = $state(false);
	// Supprimer et annuler demandent une confirmation (un clic suffisait)
	let confirmDelete = $state(false);
	let confirmCancel = $state(false);

	// ── Formatage dates ────────────────────────────────────────────────────────
	// Nodyx se plie à l'heure du LECTEUR (son navigateur, lib/eventTime). Une journée
	// entière est une date (UTC, la même partout). Avant le chargement de la page, le
	// lecteur est inconnu : heure de l'organisateur, et on le dit (zoneNote).
	const zone = $derived({ timeZone: showZone(ev, $viewerZone) });
	const note = $derived(zoneNote(ev, $viewerZone, $locale, ev.starts_at));
	const orgStart = $derived(organizerTime(ev.starts_at, ev, $viewerZone, $locale));
	function fDate(iso: string) {
		return new Date(iso).toLocaleDateString($locale, {
			weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', ...zone,
		});
	}
	function fTime(iso: string) {
		return new Date(iso).toLocaleTimeString($locale, { hour: '2-digit', minute: '2-digit', ...zone });
	}
	function fDateShort(iso: string) {
		return new Date(iso).toLocaleDateString($locale, { day: 'numeric', month: 'short', ...zone });
	}
	function dayNum(iso: string) { return new Date(iso).toLocaleDateString($locale, { day: 'numeric', ...zone }); }
	function monthShort(iso: string) {
		return new Date(iso).toLocaleDateString($locale, { month: 'short', ...zone }).toUpperCase();
	}
	function isPast(iso: string) { return new Date(iso) < new Date(); }

	// ── OSM embed ─────────────────────────────────────────────────────────────
	const osmEmbedUrl = $derived(() => {
		if (!ev.location_lat || !ev.location_lng) return null;
		const la = ev.location_lat;
		const lo = ev.location_lng;
		const d  = 0.015;
		return `https://www.openstreetmap.org/export/embed.html?bbox=${lo-d},${la-d},${lo+d},${la+d}&layer=mapnik&marker=${la},${lo}`;
	});
	// Un lieu qui est une adresse web ou un salon de la communauté (« Salon vocal « Le comptoir » »)
	// n'a rien à faire sur une carte : pas de recherche OpenStreetMap, et le salon devient un lien.
	const isWebLocation = $derived(!!ev.location?.startsWith('http'));
	const placeChannel = $derived.by(() => findPlaceChannel(ev.location, (page.data as any)?.channels ?? []));
	const osmLinkUrl = $derived(() => {
		if (!ev.location_lat || !ev.location_lng) {
			if (!ev.location || isWebLocation || placeChannel) return null;
			return `https://www.openstreetmap.org/search?query=${encodeURIComponent(ev.location)}`;
		}
		return `https://www.openstreetmap.org/?mlat=${ev.location_lat}&mlon=${ev.location_lng}&zoom=15`;
	});

	// ── Prix ticket ───────────────────────────────────────────────────────────
	// Le prix peut arriver en texte (« 0.00 ») : comparé en nombre, sinon un billet
	// gratuit s'affichait « 0,00 € »
	const price = $derived(ev.ticket_price === null || ev.ticket_price === undefined || ev.ticket_price === '' ? null : Number(ev.ticket_price));
	function formatPrice(p: number | null, currency: string): string {
		if (p === null || !(p > 0)) return tFn('event.free');
		return new Intl.NumberFormat($locale, { style: 'currency', currency }).format(p);
	}

	// ── Statut capacité ───────────────────────────────────────────────────────
	const capacityPct = $derived(() => {
		if (!ev.max_attendees || !ev.going_count) return 0;
		return Math.min(100, Math.round((ev.going_count / ev.max_attendees) * 100));
	});
	const isFull = $derived(() => ev.max_attendees && ev.going_count >= ev.max_attendees);
	// « Participants » : ceux qui viennent, puis ceux qui hésitent. Ceux qui ont répondu
	// « Je ne peux pas » étaient comptés et listés avec eux.
	const coming = $derived((data.attendees ?? []).filter((a: any) => a.status === 'going' || a.status === 'maybe')
		.sort((a: any, b: any) => (a.status === b.status ? 0 : a.status === 'going' ? -1 : 1)));
	// Le compteur ne compte que ceux qui viennent : ceux qui hésitent ont leur propre ligne,
	// sinon « Participants 3 » s'affichait au-dessus de 4 noms (vu au labo, 01/12).
	const goingList = $derived(coming.filter((a: any) => a.status === 'going'));
	const maybeList = $derived(coming.filter((a: any) => a.status === 'maybe'));
</script>

<svelte:head>
	<!-- Référencement (revu le 14/11) : avant, le seul titre, et une image en chemin
	     relatif (aucun aperçu ne l'affichait) ou AUCUNE image sans affiche. Un événement
	     privé n'est jamais indexé ; un public porte ses données schema.org (Event). -->
	<title>{ev.title} · {page.data.communityName ?? 'Nodyx'}</title>
	<meta name="description" content={seoDescription} />
	<meta property="og:title" content={ev.title} />
	<meta property="og:description" content={seoDescription} />
	<meta property="og:type" content="website" />
	<meta property="og:image" content={seoImage} />
	<meta name="twitter:image" content={seoImage} />
	{#if !ev.is_public}
		<meta name="robots" content="noindex, nofollow" />
	{:else}
		{@html jsonLdScript(seoEvent)}
	{/if}
</svelte:head>

<!-- Conteneur de la page. `/calendar` est dans le groupe SANS padding du layout
     (chaque page y gère sa marge, comme la liste avec son .cal-root) : sans ce
     conteneur, le contenu collait aux sidebars. Le padding sert aussi de repère
     au bandeau ci-dessous, qui s'en échappe par des marges négatives. -->
<div class="px-4 sm:px-6 py-8">

<!-- ── HERO IMAGE ──────────────────────────────────────────────────────────── -->
{#if ev.cover_url}
	<!-- Bord-à-bord : les marges négatives DOIVENT correspondre au padding du
	     conteneur, sinon le bandeau déborde sous les sidebars et rogne le titre
	     et le bouton retour (c'était le cas avec un lg:-mx-8 sans lg:px-8 en face).
	     -mt-8 annule le py-8 pour que l'image parte bien du haut. -->
	<div class="relative -mx-4 sm:-mx-6 -mt-8 mb-8 h-72 sm:h-96 overflow-hidden">
		<img src={ev.cover_url} alt="" class="w-full h-full object-cover"/>
		<div class="absolute inset-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent"></div>

		<!-- Titre overlay sur l'image -->
		<div class="nx-on-dark absolute bottom-0 left-0 right-0 p-6">
			<div class="flex items-center gap-2 mb-2 flex-wrap">
				{#if ev.is_cancelled}
					<span class="text-xs px-2.5 py-1 rounded-full bg-[color-mix(in_srgb,var(--nx-bad)_22%,transparent)] text-[var(--nx-bad)] border border-[color-mix(in_srgb,var(--nx-bad)_40%,transparent)] font-medium backdrop-blur-sm">{tFn('event.badge_cancelled')}</span>
				{:else if !isPast(ev.starts_at)}
					<span class="text-xs px-2.5 py-1 rounded-full bg-[color-mix(in_srgb,var(--nx-ok)_22%,transparent)] text-[var(--nx-ok)] border border-[color-mix(in_srgb,var(--nx-ok)_40%,transparent)] font-medium backdrop-blur-sm">{tFn('event.badge_upcoming')}</span>
				{/if}
				{#if !ev.is_public}
					<span class="text-xs px-2.5 py-1 rounded-full bg-[var(--nx-surface-raised)]/80 text-[var(--nx-text)] border border-[var(--nx-border)]/50 font-medium backdrop-blur-sm">{tFn('event.badge_private')}</span>
				{/if}
			</div>
			<div class="flex items-end gap-4">
				{#if hasLook}<EventVisual look={ev} size="lg" shape={ev.game_cover ? 'jaq' : 'tile'} />{/if}
				<div>
					{#if ev.game_name}<p class="text-sm font-semibold text-white/85 drop-shadow">{ev.game_name}</p>{/if}
					<h1 class="text-3xl font-bold text-white drop-shadow-lg {ev.is_cancelled ? 'line-through opacity-70' : ''}">{ev.title}</h1>
				</div>
			</div>
		</div>

		<a href="/calendar" class="absolute top-4 left-4 flex items-center gap-1.5 px-3 py-1.5 rounded-xl
		   bg-black/50 text-white hover:bg-black/70 text-xs backdrop-blur-sm transition-colors">
			<svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
				<path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7"/>
			</svg>
			{tFn('event.back_calendar_short')}
		</a>
	</div>
{:else}
	<div class="flex items-start gap-3 mb-6">
		<a href="/calendar" aria-label={tFn('event.back_to_calendar')} class="text-[var(--nx-text-muted)] hover:text-[var(--nx-text)] text-sm flex items-center gap-1.5 mt-0.5">
			<svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
				<path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7"/>
			</svg>
		</a>
		{#if hasLook}<EventVisual look={ev} size="xl" shape={ev.game_cover ? 'jaq' : 'tile'} />{/if}
		<div>
			<div class="flex items-center gap-2 mb-1 flex-wrap">
				{#if ev.is_cancelled}
					<span class="text-xs px-2 py-0.5 rounded-full bg-[color-mix(in_srgb,var(--nx-bad)_15%,transparent)] text-[var(--nx-bad)] border border-[color-mix(in_srgb,var(--nx-bad)_40%,transparent)] font-medium">{tFn('event.badge_cancelled')}</span>
				{:else if !isPast(ev.starts_at)}
					<span class="text-xs px-2 py-0.5 rounded-full bg-[color-mix(in_srgb,var(--nx-ok)_15%,transparent)] text-[var(--nx-ok)] border border-[color-mix(in_srgb,var(--nx-ok)_40%,transparent)] font-medium">{tFn('event.badge_upcoming')}</span>
				{/if}
			</div>
			{#if ev.game_name}<p class="text-sm font-semibold text-[var(--nx-text-muted)]">{ev.game_name}</p>{/if}
			<h1 class="text-2xl font-bold text-[var(--nx-text)] {ev.is_cancelled ? 'line-through opacity-60' : ''}">{ev.title}</h1>
		</div>
	</div>
{/if}

{#if form?.error}
	<div class="mb-5 rounded-xl border border-[color-mix(in_srgb,var(--nx-bad)_40%,transparent)] bg-red-950/30 px-4 py-3 text-[var(--nx-bad)] text-sm">{form.error}</div>
{/if}

<!-- ── LAYOUT : contenu + sidebar ─────────────────────────────────────────── -->
<div class="grid grid-cols-1 lg:grid-cols-3 gap-6">

	<!-- ── COLONNE PRINCIPALE ─────────────────────────────────────────────── -->
	<div class="lg:col-span-2 space-y-6">

		<!-- Tags -->
		{#if ev.tags?.length > 0}
			<div class="flex flex-wrap gap-1.5">
				{#each ev.tags as tag}
					<span class="px-3 py-1 rounded-full text-xs bg-[var(--nx-surface-raised)] text-[var(--nx-text)] border border-[var(--nx-border)]/60">{tag}</span>
				{/each}
			</div>
		{/if}

		<!-- Description -->
		{#if ev.description && ev.description !== '<p></p>'}
			<div class="rounded-2xl border border-[var(--nx-border)] bg-[var(--nx-surface)]/50 p-6">
				<h2 class="text-sm font-semibold text-[var(--nx-text-muted)] uppercase tracking-wider mb-4">Description</h2>
				<div class="nodyx-prose" use:placeChips={{ html: ev.description, token: data.token ?? null }}>
					{@html ev.description}
				</div>
			</div>
		{/if}

		<!-- Carte OpenStreetMap -->
		{#if osmEmbedUrl()}
			<div class="rounded-2xl border border-[var(--nx-border)] bg-[var(--nx-surface)]/50 overflow-hidden">
				<div class="flex items-center justify-between px-5 py-3 border-b border-[var(--nx-border)]">
					<h2 class="text-sm font-semibold text-[var(--nx-text-muted)] uppercase tracking-wider">{tFn('event.location_heading')}</h2>
					{#if osmLinkUrl()}
						<a href={osmLinkUrl()} target="_blank" rel="noopener"
						   class="text-xs text-[var(--nx-ok)] hover:underline flex items-center gap-1">
							{tFn('event.open_osm')}
							<svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
								<path stroke-linecap="round" stroke-linejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"/>
							</svg>
						</a>
					{/if}
				</div>
				{#if ev.location}
					<div class="px-5 py-2.5 text-sm text-[var(--nx-text-muted)] bg-[var(--nx-surface)]/80 border-b border-[var(--nx-border)] flex items-center gap-2">
						<svg class="w-4 h-4 text-emerald-500 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
							<path stroke-linecap="round" stroke-linejoin="round" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"/>
							<path stroke-linecap="round" stroke-linejoin="round" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"/>
						</svg>
						{ev.location}
					</div>
				{/if}
				<div class="h-64">
					<iframe src={osmEmbedUrl()} class="w-full h-full border-0" title={tFn('event.map_title')} loading="lazy"></iframe>
				</div>
			</div>
		{:else if ev.location}
			<!-- Juste le texte du lieu sans carte -->
			<div class="rounded-2xl border border-[var(--nx-border)] bg-[var(--nx-surface)]/50 px-5 py-4">
				<h2 class="text-sm font-semibold text-[var(--nx-text-muted)] uppercase tracking-wider mb-3">{tFn('event.location_heading')}</h2>
				<div class="flex items-start gap-3 text-sm text-[var(--nx-text)]">
					<svg class="w-4 h-4 text-emerald-500 flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
						<path stroke-linecap="round" stroke-linejoin="round" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"/>
						<path stroke-linecap="round" stroke-linejoin="round" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"/>
					</svg>
					{#if isWebLocation}
						<a href={ev.location} target="_blank" rel="noopener" class="text-[var(--nx-ok)] hover:underline break-all">{ev.location}</a>
					{:else if placeChannel}
						<a href="/chat?channel={placeChannel.id}" class="text-[var(--nx-ok)] hover:underline">{ev.location}</a>
					{:else}
						<span>{ev.location}</span>
					{/if}
				</div>
				{#if osmLinkUrl()}
					<a href={osmLinkUrl()} target="_blank" rel="noopener"
					   class="mt-3 inline-flex items-center gap-1.5 text-xs text-[var(--nx-text-muted)] hover:text-[var(--nx-ok)] transition-colors">
						<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z"/></svg>
						{tFn('event.view_osm')}
					</a>
				{/if}
			</div>
		{/if}

		<!-- Participants -->
		{#if ev.rsvp_enabled && coming.length > 0}
			<div class="rounded-2xl border border-[var(--nx-border)] bg-[var(--nx-surface)]/50 px-5 py-5">
				<h2 class="text-sm font-semibold text-[var(--nx-text-muted)] uppercase tracking-wider mb-4">
					{tFn('event.participants')}
					<span class="ml-2 px-2 py-0.5 rounded-full bg-[var(--nx-surface-raised)] text-[var(--nx-text)] text-xs font-normal">{goingList.length}</span>
				</h2>
				{#snippet chips(list: any[])}
					<div class="flex flex-wrap gap-2">
						{#each list as a (a.id)}
							<a href="/users/{a.username}"
							   class="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[var(--nx-surface-raised)] border border-[var(--nx-border)]/50 hover:border-[var(--nx-border)] transition-colors"
							   title={a.username + ': ' + (a.status === 'going' ? tFn('event.rsvp_going_short') : a.status === 'maybe' ? tFn('event.rsvp_maybe_short') : tFn('event.rsvp_absent_short'))}>
								{#if a.avatar}
									<img src={a.avatar} alt="" class="w-5 h-5 rounded-full object-cover"/>
								{:else}
									<div class="w-5 h-5 rounded-full bg-[var(--nx-border)] flex items-center justify-center text-[10px] text-[var(--nx-text-muted)] font-medium">
										{a.username[0].toUpperCase()}
									</div>
								{/if}
								<span class="text-xs text-[var(--nx-text)]">{a.username}</span>
							</a>
						{/each}
					</div>
				{/snippet}
				{#if goingList.length}{@render chips(goingList)}{/if}
				{#if maybeList.length}
					<h3 class="text-xs font-semibold text-[var(--nx-text-muted)] {goingList.length ? 'mt-4' : ''} mb-2">
						{tFn('event.rsvp_maybe')}
						<span class="ml-1.5 px-2 py-0.5 rounded-full bg-[var(--nx-surface-raised)] text-[var(--nx-text)] font-normal">{maybeList.length}</span>
					</h3>
					{@render chips(maybeList)}
				{/if}
			</div>
		{/if}
	</div>

	<!-- ── SIDEBAR ────────────────────────────────────────────────────────── -->
	<aside class="space-y-4">

		<!-- Carte date + heure -->
		<div class="rounded-2xl border border-[var(--nx-border)] bg-[var(--nx-surface)]/60 overflow-hidden">
			<!-- Pastille date grand format -->
			<div class="bg-emerald-600/20 border-b border-[color-mix(in_srgb,var(--nx-ok)_40%,transparent)] px-5 py-4 flex items-center gap-4">
				<div class="flex-shrink-0 w-14 h-14 rounded-xl bg-emerald-600/30 border border-emerald-500/40 flex flex-col items-center justify-center">
					<span class="text-[var(--nx-ok)] text-[10px] font-bold uppercase tracking-wider">{monthShort(ev.starts_at)}</span>
					<span class="text-[var(--nx-text)] text-2xl font-bold leading-none">{dayNum(ev.starts_at)}</span>
				</div>
				<div>
					<p class="text-[var(--nx-text)] font-semibold text-sm capitalize">{fDate(ev.starts_at)}</p>
					{#if !ev.is_all_day}
						<p class="text-[var(--nx-ok)] text-sm mt-0.5">{fTime(ev.starts_at)}{ev.ends_at ? ` - ${fTime(ev.ends_at)}` : ''}</p>
						<!-- De quelle heure il s'agit : celle de l'organisateur (avant le chargement), ou
						     la tienne quand l'organisateur vit ailleurs, avec la sienne à côté -->
						{#if note}<p class="ev-zone">{note.kind === 'organizer' ? tFn('event.tz_of', { zone: note.name ?? '' }) : tFn('event.tz_utc')}</p>
						{:else if orgStart}<p class="ev-zone" title={tFn('event.tz_help', { mine: orgStart.mine, theirs: orgStart.name })}>{tFn('event.tz_yours', { zone: orgStart.mine })} · {tFn('event.tz_organizer', { time: orgStart.time, zone: orgStart.name })}</p>{/if}
					{:else}
						<p class="text-[var(--nx-ok)] text-xs mt-0.5">{tFn('event.all_day')}</p>
					{/if}
					{#if ev.ends_at && fDateShort(ev.starts_at) !== fDateShort(ev.ends_at)}
						<p class="text-[var(--nx-text-muted)] text-xs mt-1">→ {fDateShort(ev.ends_at)}</p>
					{/if}
				</div>
			</div>

			<!-- Infos rapides -->
			<div class="px-5 py-4 space-y-3">
				{#if ev.author_name}
					<div class="flex items-center gap-2.5 text-sm">
						<svg class="w-4 h-4 text-[var(--nx-text-muted)] flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
							<path stroke-linecap="round" stroke-linejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"/>
						</svg>
						<span class="text-[var(--nx-text-muted)]">{tFn('event.organized_by')}</span>
						<a href="/users/{ev.author_name}" class="text-[var(--nx-text)] hover:text-[var(--nx-ok)] transition-colors font-medium">{ev.author_name}</a>
					</div>
				{/if}

				{#if ev.rsvp_enabled}
					<div class="flex items-center gap-2.5 text-sm">
						<svg class="w-4 h-4 text-[var(--nx-text-muted)] flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
							<path stroke-linecap="round" stroke-linejoin="round" d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path stroke-linecap="round" stroke-linejoin="round" d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>
						</svg>
						<span class="text-[var(--nx-text-muted)]">{tFn(new Intl.PluralRules($locale).select(ev.going_count) === 'one' ? 'event.going_one' : 'event.going_other', { count: String(ev.going_count) })}</span>
						{#if ev.max_attendees}
							<span class="text-[var(--nx-text-muted)] text-xs">/ {ev.max_attendees} max</span>
						{/if}
					</div>

					{#if ev.max_attendees}
						<!-- Barre de capacité -->
						<div class="w-full bg-[var(--nx-surface-raised)] rounded-full h-1.5">
							<div class="h-1.5 rounded-full transition-all {capacityPct() >= 90 ? 'bg-red-500' : capacityPct() >= 60 ? 'bg-amber-500' : 'bg-emerald-500'}"
							     style="width: {capacityPct()}%"></div>
						</div>
						{#if isFull()}
							<p class="text-xs text-[var(--nx-bad)] font-medium">{tFn('event.full')}</p>
						{/if}
					{/if}
				{/if}
			</div>
		</div>

		<!-- Billetterie -->
		{#if price !== null}
			<div class="rounded-2xl border border-[var(--nx-border)] bg-[var(--nx-surface)]/60 px-5 py-4">
				<div class="flex items-center justify-between mb-3">
					<h3 class="text-sm font-semibold text-[var(--nx-text)]">{tFn('event.ticket')}</h3>
					<span class="text-xl font-bold {!(price > 0) ? 'text-[var(--nx-ok)]' : 'text-[var(--nx-text)]'}">
						{formatPrice(price, ev.ticket_currency ?? 'EUR')}
					</span>
				</div>
				{#if ev.ticket_url && /^https:\/\//i.test(ev.ticket_url) && price !== null && price > 0 && !isPast(ev.starts_at) && !ev.is_cancelled}
					<a href={ev.ticket_url} target="_blank" rel="noopener"
					   class="block w-full py-3 text-center rounded-xl bg-emerald-600 hover:bg-emerald-500
					          text-white font-semibold text-sm transition-colors">
						{tFn('event.buy_ticket')} →
					</a>
				{:else if !(price > 0)}
					<p class="text-xs text-[var(--nx-text-muted)]">{tFn('event.free_entry')}</p>
				{/if}
			</div>
		{/if}

		<!-- RSVP -->
		{#if ev.rsvp_enabled && !isPast(ev.starts_at) && !ev.is_cancelled && data.token}
			<div class="rounded-2xl border border-[var(--nx-border)] bg-[var(--nx-surface)]/60 px-5 py-4">
				<h3 class="text-sm font-semibold text-[var(--nx-text)] mb-3">{tFn('event.my_rsvp')}</h3>

				<!-- La réponse se lit sur le bouton choisi (signe + couleur). Complet : plus de
				     boutons, la réponse est alors rappelée ici, seule trace qu'il en reste. -->
				{#if !isFull() || me === 'going'}
					<div class="space-y-2">
						{#each [['going',tFn('event.rsvp_going'),'bg-emerald-600 hover:bg-emerald-500'], ['maybe',tFn('event.rsvp_maybe'),'bg-amber-600/80 hover:bg-amber-500'], ['not_going',tFn('event.rsvp_cant'),'bg-gray-700 hover:bg-gray-600']] as [status, label, cls]}
							<form method="POST" action="?/rsvp" use:enhance>
								<input type="hidden" name="status" value={status}/>
								<button type="submit"
								        class="w-full py-2.5 rounded-xl text-xs font-medium transition-colors text-[var(--nx-text)]
								               {me === status ? `${cls} ring-2 ring-white/20` : 'bg-[var(--nx-surface-raised)] hover:bg-[var(--nx-border)] border border-[var(--nx-border)]'}">
									{me === status ? (status === 'going' ? '✓ ' : status === 'maybe' ? '? ' : '✗ ') : ''}{label}
								</button>
							</form>
						{/each}
					</div>
				{:else}
					{#if me}
						<p class="text-xs font-medium text-center text-[var(--nx-text)]">{me === 'maybe' ? '? ' + tFn('event.rsvp_maybe') : '✗ ' + tFn('event.rsvp_cant')}</p>
					{/if}
					<p class="text-xs text-[var(--nx-bad)] text-center py-2">{tFn('event.full')}</p>
				{/if}

				{#if me}
					<form method="POST" action="?/cancelRsvp" use:enhance class="mt-2">
						<button type="submit" class="w-full py-1.5 text-xs text-[var(--nx-text-muted)] hover:text-[var(--nx-text-muted)] transition-colors">
							{tFn('event.cancel_rsvp')}
						</button>
					</form>
				{/if}
			</div>
		{/if}

		<!-- Prévenir les inscrits (D64) -->
		{#if notifyCount > 0 && textChannels.length}
			<div class="rounded-2xl border border-[var(--nx-border)] bg-[var(--nx-surface)]/60 px-5 py-4">
				<h3 class="text-sm font-semibold text-[var(--nx-text)] mb-1">{tFn('event.notify_title')}</h3>
				<p class="text-xs text-[var(--nx-text-muted)] mb-3">{tFn('event.notify_hint')} <b class="text-[var(--nx-text)]">{tFn(new Intl.PluralRules($locale).select(notifyCount) === 'one' ? 'event.notify_count_one' : 'event.notify_count_other', { count: notifyCount })}</b></p>
				<label class="block text-xs text-[var(--nx-text-muted)] mb-1" for="notify-channel">{tFn('event.notify_in')}</label>
				<select id="notify-channel" bind:value={notifyChannel}
					class="w-full mb-2 bg-[var(--nx-surface-raised)] border border-[var(--nx-border)] rounded-xl px-3 py-2 text-sm text-[var(--nx-text)]">
					{#each textChannels as c, i (c.id ?? i)}<option value={c.id}># {c.name}</option>{/each}
				</select>
				<a href="/chat?channel={notifyChannel}&inscrits={ev.id}" data-notify-attendees
					class="block w-full text-center py-2.5 rounded-xl text-xs font-semibold bg-[var(--nx-header-accent)] text-[var(--nx-on-accent)]">{tFn('event.notify_button')}</a>
			</div>
		{/if}

		<!-- Actions admin (auteur + admin/modo) -->
		{#if ev.can_manage}
			<div class="rounded-2xl border border-[var(--nx-border)] bg-[var(--nx-surface)]/50 px-5 py-4 space-y-2">
				<h3 class="text-xs font-semibold text-[var(--nx-text-muted)] uppercase tracking-wider mb-3">{tFn('event.moderation')}</h3>

				<a href="/calendar/{ev.id}/edit"
				   class="flex items-center justify-center gap-2 w-full py-2 rounded-xl border border-[var(--nx-border)] text-[var(--nx-text)] hover:text-[var(--nx-text)] hover:border-[var(--nx-border)] text-xs transition-colors">
					<svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
						<path stroke-linecap="round" stroke-linejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/>
					</svg>
					{tFn('event.edit_event')}
				</a>

				{#if !ev.is_cancelled}
					{#if !confirmCancel}
						<button type="button" onclick={() => { confirmCancel = true; confirmDelete = false; }}
						        class="w-full py-2 rounded-xl border border-[color-mix(in_srgb,var(--nx-warn)_40%,transparent)] text-[var(--nx-warn)] hover:bg-[color-mix(in_srgb,var(--nx-warn)_10%,transparent)] text-xs transition-colors">
							{tFn('event.cancel_event')}
						</button>
					{:else}
						<div class="ev-confirm" role="alertdialog" aria-labelledby="ev-cancel-q">
							<p id="ev-cancel-q">{tFn('event.confirm_cancel_q')}</p>
							<div class="ev-confirm-acts">
								<form method="POST" action="?/cancelEvent" use:enhance={() => async ({ update }) => { confirmCancel = false; await update(); }}>
									<button type="submit" class="ev-btn warn">{tFn('event.confirm_cancel_yes')}</button>
								</form>
								<button type="button" class="ev-btn" onclick={() => (confirmCancel = false)}>{tFn('event.confirm_keep')}</button>
							</div>
						</div>
					{/if}
				{:else}
					<form method="POST" action="?/uncancelEvent" use:enhance class="w-full">
						<button type="submit"
						        class="w-full py-2 rounded-xl border border-[color-mix(in_srgb,var(--nx-ok)_40%,transparent)] text-[var(--nx-ok)] hover:bg-emerald-950/30 text-xs transition-colors">
							{tFn('event.restore_event')}
						</button>
					</form>
				{/if}

				{#if !confirmDelete}
					<button type="button" onclick={() => { confirmDelete = true; confirmCancel = false; }}
					        class="w-full py-2 rounded-xl border border-[color-mix(in_srgb,var(--nx-bad)_40%,transparent)] text-[var(--nx-bad)] hover:bg-[color-mix(in_srgb,var(--nx-bad)_10%,transparent)] text-xs transition-colors">
						{tFn('event.delete_forever')}
					</button>
				{:else}
					<div class="ev-confirm bad" role="alertdialog" aria-labelledby="ev-delete-q">
						<p id="ev-delete-q">{tFn('event.confirm_delete_q')}</p>
						<div class="ev-confirm-acts">
							<form method="POST" action="?/deleteEvent" use:enhance={() => {
								deleting = true;
								return async () => { await goto('/calendar'); };
							}}>
								<button type="submit" disabled={deleting} class="ev-btn bad">{deleting ? tFn('event.deleting') : tFn('event.confirm_delete_yes')}</button>
							</form>
							<button type="button" class="ev-btn" onclick={() => (confirmDelete = false)}>{tFn('event.confirm_keep')}</button>
						</div>
					</div>
				{/if}
			</div>
		{/if}

	</aside>
</div>

</div>

<style>
	.ev-zone { margin: 3px 0 0; font-size: 11.5px; line-height: 1.35; color: var(--nx-text-muted); }
	.ev-confirm { border-radius: 12px; padding: 10px 12px; border: 1px solid color-mix(in srgb, var(--nx-warn) 40%, transparent); background: color-mix(in srgb, var(--nx-warn) 8%, transparent); }
	.ev-confirm.bad { border-color: color-mix(in srgb, var(--nx-bad) 40%, transparent); background: color-mix(in srgb, var(--nx-bad) 8%, transparent); }
	.ev-confirm p { margin: 0 0 8px; font-size: 12.5px; color: var(--nx-text); }
	.ev-confirm-acts { display: flex; gap: 6px; flex-wrap: wrap; }
	.ev-btn { border-radius: 8px; padding: 5px 10px; font-size: 12px; font-weight: 600; border: 1px solid color-mix(in srgb, var(--nx-text) 15%, transparent); background: var(--nx-surface); color: var(--nx-text); cursor: pointer; }
	.ev-btn.warn { background: var(--nx-warn); border-color: transparent; color: #16120c; }
	.ev-btn.bad { background: var(--nx-bad); border-color: transparent; color: #fff; }
	.ev-btn:disabled { opacity: .6; cursor: default; }
</style>
