<script lang="ts">
	import { page } from '$app/state'
	import type { LayoutData } from './$types'
	import NodyxVersionBadge from '$lib/components/NodyxVersionBadge.svelte'
	import { t } from '$lib/i18n'
	import { isAdminThemed } from '$lib/adminTheme'
	import { mayOpenAdmin } from '$lib/adminAccess'
	import { OG_NAV, OG_ICON } from '$lib/octoguard/nav'
	import './admin-kit.css'

	const tFn = $derived($t)

	let { children, data }: { children: any; data: LayoutData } = $props()

	// iconPath : SVG outline 24x24 (heroicons/lucide), rendu monochrome via
	// stroke currentColor. Pas d'emoji dans les labels système (référence
	// design admin : Linear / Vercel / Stripe, un seul accent).
	type NavItem = { href: string; labelKey: string; iconPath: string; exact?: boolean; soon?: boolean }
	type NavGroup = { sectionKey: string; items: NavItem[] }

	const nav: NavGroup[] = [
		{
			sectionKey: 'anav.sec_community',
			items: [
				{ href: '/admin',             labelKey: 'anav.lbl_dashboard',    exact: true, iconPath: 'M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z' },
				{ href: '/admin/members',     labelKey: 'anav.lbl_members',      iconPath: 'M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z' },
				{ href: '/admin/octoguard/reports', labelKey: 'anav.lbl_reports',      iconPath: 'M4 21V4m0 0h11l-1.5 4L15 12H4' },
				{ href: '/admin/grades',      labelKey: 'anav.lbl_grades',       iconPath: 'M9 12l2 2 4-4M7.835 4.697a3.42 3.42 0 001.946-.806 3.42 3.42 0 014.438 0 3.42 3.42 0 001.946.806 3.42 3.42 0 013.138 3.138 3.42 3.42 0 00.806 1.946 3.42 3.42 0 010 4.438 3.42 3.42 0 00-.806 1.946 3.42 3.42 0 01-3.138 3.138 3.42 3.42 0 00-1.946.806 3.42 3.42 0 01-4.438 0 3.42 3.42 0 00-1.946-.806 3.42 3.42 0 01-3.138-3.138 3.42 3.42 0 00-.806-1.946 3.42 3.42 0 010-4.438 3.42 3.42 0 00.806-1.946 3.42 3.42 0 013.138-3.138z' },
				{ href: '/admin/categories',  labelKey: 'anav.lbl_categories',   iconPath: 'M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z' },
				{ href: '/admin/moderation',  labelKey: 'anav.lbl_moderation',   iconPath: 'M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z' },
				{ href: '/admin/mentions',    labelKey: 'anav.lbl_mentions',     iconPath: 'M16 12a4 4 0 10-8 0 4 4 0 008 0zm0 0v1.5a2.5 2.5 0 005 0V12a9 9 0 10-9 9m4.5-1.206a8.959 8.959 0 01-4.5 1.207' },
				{ href: '/admin/octoguard',   labelKey: 'anav.lbl_octoguard',    iconPath: 'M15 12a3 3 0 11-6 0 3 3 0 016 0z M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z' },
				{ href: '/admin/tags',        labelKey: 'anav.lbl_tags',         iconPath: 'M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z' },
				{ href: '/admin/audit-log',   labelKey: 'anav.lbl_journal',      iconPath: 'M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z' },
			],
		},
		{
			sectionKey: 'anav.sec_communication',
			items: [
				{ href: '/admin/channels/text',  labelKey: 'anav.lbl_channels_text',  iconPath: 'M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z' },
				{ href: '/admin/channels/voice', labelKey: 'anav.lbl_channels_voice', iconPath: 'M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z' },
			],
		},
		{
			sectionKey: 'anav.sec_content',
			items: [
				{ href: '/admin/appearance',       labelKey: 'anav.lbl_appearance',   iconPath: 'M7 21a4 4 0 01-4-4V5a2 2 0 012-2h4a2 2 0 012 2v12a4 4 0 01-4 4zm0 0h12a2 2 0 002-2v-4a2 2 0 00-2-2h-2.343M11 7.343l1.657-1.657a2 2 0 012.828 0l2.829 2.829a2 2 0 010 2.828l-8.486 8.485M7 17h.01' },
				{ href: '/admin/homepage',         labelKey: 'anav.lbl_homepage',     iconPath: 'M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6' },
				// Le nouvel éditeur (lot L1a) ; l'ancien builder reste jusqu'au lot L1d
				{ href: '/admin/homepage/editeur', labelKey: 'anav.lbl_home_editor', iconPath: 'M3 5a2 2 0 012-2h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V5zM3 9h18M9 21V9' },
				{ href: '/admin/homepage/builder', labelKey: 'anav.lbl_grid_builder', iconPath: 'M4 5a1 1 0 011-1h14a1 1 0 011 1v2a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM4 13a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1v-6zM16 13a1 1 0 011-1h2a1 1 0 011 1v6a1 1 0 01-1 1h-2a1 1 0 01-1-1v-6z' },
				{ href: '/admin/widgets',          labelKey: 'anav.lbl_widgets',      iconPath: 'M11 4a2 2 0 114 0v1a1 1 0 001 1h3a1 1 0 011 1v3a1 1 0 01-1 1h-1a2 2 0 100 4h1a1 1 0 011 1v3a1 1 0 01-1 1h-3a1 1 0 01-1-1v-1a2 2 0 10-4 0v1a1 1 0 01-1 1H7a1 1 0 01-1-1v-3a1 1 0 00-1-1H4a2 2 0 110-4h1a1 1 0 001-1V7a1 1 0 011-1h3a1 1 0 001-1V4z' },
				{ href: '/admin/extensions',       labelKey: 'anav.lbl_extensions',   iconPath: 'M11 4a2 2 0 114 0v1a1 1 0 001 1h3a1 1 0 011 1v3a1 1 0 01-1 1h-1a2 2 0 100 4h1a1 1 0 011 1v3a1 1 0 01-1 1h-3a1 1 0 01-1-1v-1a2 2 0 10-4 0v1a1 1 0 01-1 1H7a1 1 0 01-1-1v-3a1 1 0 00-1-1H4a2 2 0 110-4h1a1 1 0 001-1V7a1 1 0 011-1h3a1 1 0 001-1V4z' },
				{ href: '/admin/creations',        labelKey: 'anav.lbl_creations', iconPath: 'M12 3l1.9 5.8L20 10l-6.1 1.2L12 17l-1.9-5.8L4 10l6.1-1.2zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z' },
				{ href: '/admin/media',            labelKey: 'anav.lbl_media',  iconPath: 'M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z' },
				{ href: '/admin/assets',           labelKey: 'anav.lbl_assets',       iconPath: 'M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4' },
				{ href: '/admin/music',            labelKey: 'anav.lbl_music',        iconPath: 'M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2z' },
				{ href: '/admin/garden',           labelKey: 'anav.lbl_garden',       iconPath: 'M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z' },
			],
		},
		{
			sectionKey: 'anav.sec_platform',
			items: [
				{ href: '/admin/modules', labelKey: 'anav.lbl_modules', iconPath: 'M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4' },
			],
		},
		{
			sectionKey: 'anav.sec_integrations',
			items: [
				{ href: '/admin/streamer-hub', labelKey: 'anav.lbl_streamer_hub', iconPath: 'M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z' },
				{ href: '/admin/webhooks',     labelKey: 'anav.lbl_webhooks',     iconPath: 'M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1 M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1' },
				// Rapports de bug d'un jeu : seulement si la porte est ouverte sur l'instance
				{ href: '/admin/bugs',         labelKey: 'anav.lbl_bug_reports',  iconPath: 'M8 6h8a4 4 0 014 4v4a8 8 0 01-16 0v-4a4 4 0 014-4zM12 6V3M9 3.5L10.5 6M15 3.5L13.5 6M4 12H1M23 12h-3M4.5 18L2 20M19.5 18L22 20M12 11v9' },
			],
		},
		{
			sectionKey: 'anav.sec_instance',
			items: [
				{ href: '/admin/announcements', labelKey: 'anav.lbl_announcements',      iconPath: 'M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z' },
				{ href: '/admin/settings',      labelKey: 'anav.lbl_settings',    iconPath: 'M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z M15 12a3 3 0 11-6 0 3 3 0 016 0z' },
				{ href: '/admin/status',        labelKey: 'anav.lbl_status', iconPath: 'M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H3m9 9a9 9 0 01-9-9m9 9c1.657 0 3-4.03 3-9s-1.343-9-3-9m0 18c-1.657 0-3-4.03-3-9s1.343-9 3-9m-9 9a9 9 0 019-9' },
				{ href: '/admin/backups',       labelKey: 'anav.lbl_backups',   iconPath: 'M4 7v10c0 2 3.582 3 8 3s8-1 8-3V7M4 7c0 2 3.582 3 8 3s8-1 8-3M4 7c0-2 3.582-3 8-3s8 1 8 3' },
				{ href: '/admin/ai',            labelKey: 'anav.lbl_neural', iconPath: 'M9 3v2m6-2v2M9 19v2m6-2v2M5 9H3m2 6H3m18-6h-2m2 6h-2M7 19h10a2 2 0 002-2V7a2 2 0 00-2-2H7a2 2 0 00-2 2v10a2 2 0 002 2zM9 9h6v6H9V9z' },
			],
		},
	]

	// Seulement les pages des droits de l'utilisateur (D3) : un admin voit tout,
	// un modérateur ses pages de modération. OctoGuard : sans manage_octoguard
	// mais avec moderate_members, l'entrée mène directement aux sourdines.
	const visibleNav = $derived.by(() => {
		const access = (data as any).access
		return nav
			.map((g) => ({
				...g,
				items: g.items
					.map((i) =>
						i.href === '/admin/octoguard' && !mayOpenAdmin(i.href, access) && mayOpenAdmin('/admin/octoguard/mutes', access)
							? { ...i, href: '/admin/octoguard/mutes' }
							: i,
					)
					.filter((i) => mayOpenAdmin(i.href, access))
					// Rapports de bug : l'entrée n'existe que si la porte du jeu est ouverte
					.filter((i) => i.href !== '/admin/bugs' || typeof access?.bug_reports_new === 'number'),
			}))
			.filter((g) => g.items.length > 0)
	})

	// OctoGuard a son propre menu : il REMPLACE celui de l'administration (même
	// colonne, même largeur) au lieu de s'y ajouter. « Administration » en tête
	// le fait revenir sans quitter la page en cours.
	const inOctoguard = $derived(page.url.pathname.startsWith('/admin/octoguard'))
	let adminPeek = $state(false)
	$effect(() => {
		void page.url.pathname
		adminPeek = false
	})
	const ogMenu = $derived(inOctoguard && !adminPeek)
	const visibleOgNav = $derived.by(() => {
		const access = (data as any).access
		return OG_NAV
			.map((g) => ({ ...g, items: g.items.filter((i) => mayOpenAdmin(i.href, access)) }))
			.filter((g) => g.items.length > 0)
	})

	// Dossiers de signalement en attente (GET /admin/me) : compteur du menu
	const openReports = $derived(((data as any).access?.open_reports as number | null) ?? 0)
	const newBugs = $derived(((data as any).access?.bug_reports_new as number | null) ?? 0)

	const isActive = (href: string, exact = false) =>
		exact
			? page.url.pathname === href
			: page.url.pathname.startsWith(href)

	// Refonte par lots : page migrée => l'admin suit le thème ; sinon elle reste sombre
	// comme avant (.nx-on-dark force les jetons sombres sur la coque ET le contenu).
	const themed = $derived(isAdminThemed(page.url.pathname))
	// Entrée de navigation de la page courante : titre de la barre mobile.
	const current = $derived(
		(inOctoguard ? visibleOgNav : visibleNav).flatMap((g) => g.items as Array<{ href: string; labelKey: string; exact?: boolean }>)
			.filter((i) => isActive(i.href, i.exact))
			.sort((a, b) => b.href.length - a.href.length)[0]
	)

	// TIROIR MOBILE. Mesure du 17/08 a 390px : la barre laterale `w-56` (224px)
	// restait affichee, il ne restait donc que 166px pour le contenu. Le titre de
	// page etait coupe, et les tableaux amputes (5920 elements hors ecran sur la
	// page Membres, sans aucun defilement possible).
	let menuOuvert = $state(false)

	// Fermer a chaque navigation, sinon le tiroir masque la page qu'on vient
	// d'ouvrir depuis le tiroir lui-meme.
	$effect(() => {
		void page.url.pathname
		menuOuvert = false
	})
</script>

{#if (data as { teamCharter?: boolean }).teamCharter}
	<!-- La charte de l'équipe (lot 7e) : ni menu ni outils tant qu'elle n'est pas signée -->
	<div class="flex flex-1 min-h-0 flex-col">{@render children()}</div>
{:else if page.url.pathname === '/admin/homepage/editeur'}
	<!-- Le nouvel éditeur de page d'accueil : plein écran, hors du cadre de l'admin (lot L1a) -->
	{@render children()}
{:else}
<div class="adm-shell flex flex-1 min-h-0 {themed ? '' : 'nx-on-dark'}">

	<!-- Voile, sous `lg` uniquement : le tiroir se ferme au clic a cote. -->
	{#if menuOuvert}
		<div class="lg:hidden fixed inset-0 z-30 bg-black/60 backdrop-blur-sm"
		     role="button" tabindex="-1"
		     onclick={() => (menuOuvert = false)}
		     onkeydown={(e) => e.key === 'Escape' && (menuOuvert = false)}
		     aria-label={tFn('anav.close_menu')}></div>
	{/if}

	<!-- ── Navigation ───────────────────────────────────────────────────────── -->
	<aside class="adm-side w-60 shrink-0 flex flex-col
	               max-lg:fixed max-lg:inset-y-0 max-lg:left-0 max-lg:z-40 max-lg:overflow-y-auto
	               max-lg:transition-transform max-lg:duration-200
	               {menuOuvert ? 'max-lg:translate-x-0' : 'max-lg:-translate-x-full'}">

		{#if ogMenu}
			<!-- OctoGuard : son menu prend la place de celui de l'administration. -->
			<div class="adm-side-head">
				<div class="adm-side-logo" aria-hidden="true">
					<svg fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><path d={OG_ICON}/></svg>
				</div>
				<div class="min-w-0">
					<div class="adm-side-title">OctoGuard</div>
					{#if (page.data as any).ogStatus}
						{@const st = (page.data as any).ogStatus}
						<div class="adm-side-sub"><span class="adm-og-dot" style="background:{st.enabled ? 'var(--nx-ok)' : 'var(--nx-text-muted)'}"></span>{tFn(st.enabled ? 'og2.side_on' : 'og2.side_off', { n: st.active })}</div>
					{:else}
						<div class="adm-side-sub">{tFn('og2.side_sub')}</div>
					{/if}
				</div>
			</div>
			<button type="button" class="adm-side-back" onclick={() => (adminPeek = true)}>
				<svg fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24" aria-hidden="true">
					<path d="M10 19l-7-7m0 0l7-7m-7 7h18"/>
				</svg>
				<span>{tFn('anav.admin_title')}</span>
			</button>
			<nav class="flex-1 overflow-y-auto px-2.5 pb-3" aria-label={tFn('og2.nav_aria')}>
				{#each visibleOgNav as group}
					{#if group.sectionKey}<p class="adm-side-group">{tFn(group.sectionKey)}</p>{:else}<div class="h-1"></div>{/if}
					{#each group.items as item}
						{@const active = isActive(item.href, item.exact) && current?.href === item.href}
						<a href={item.href} class="adm-side-link" aria-current={active ? 'page' : undefined}>
							<svg fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24" aria-hidden="true">
								<path d={item.iconPath}/>
							</svg>
							<span class="adm-side-label">{tFn(item.labelKey)}</span>
							{#if item.reports && openReports > 0}
								<span class="adm-side-badge" aria-label={tFn('areports.badge_label', { n: openReports })}>{openReports}</span>
							{/if}
						</a>
					{/each}
				{/each}
			</nav>
		{:else}
		<div class="adm-side-head">
				<div class="adm-side-logo" aria-hidden="true">
					<svg fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24">
						<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/>
					</svg>
				</div>
				<div class="min-w-0">
					<div class="adm-side-title">{tFn('anav.admin_title')}</div>
					<div class="adm-side-sub">{data.communityName ?? 'Nodyx'}</div>
				</div>
			</div>
	
			<!-- Retour au forum : en tête de sidebar, pas en pied. Une sidebar longue
			     (beaucoup de sections) pousse le pied de page hors champ, il faut
			     dérouler toute la page pour l'atteindre (retour Jonathan, 2026-08-08). -->
			<a href="/" class="adm-side-back">
				<svg fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24" aria-hidden="true">
					<path d="M10 19l-7-7m0 0l7-7m-7 7h18"/>
				</svg>
				<span>{tFn('anav.back_to_forum')}</span>
			</a>
	
			<nav class="flex-1 overflow-y-auto px-2.5 pb-3" aria-label={tFn('anav.admin_title')}>
				{#each visibleNav as group}
					<p class="adm-side-group">{tFn(group.sectionKey)}</p>
					{#each group.items as item}
						{@const active = isActive(item.href, item.exact) && current?.href === item.href}
						<a
							href={item.href}
							onclick={() => { if (item.href.startsWith('/admin/octoguard')) adminPeek = false }}
							class="adm-side-link {item.soon ? 'opacity-60 pointer-events-none' : ''}"
							aria-current={active ? 'page' : undefined}
						>
							<svg fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24" aria-hidden="true">
								<path d={item.iconPath}/>
							</svg>
							<span class="adm-side-label">{tFn(item.labelKey)}</span>
							{#if item.href === '/admin/octoguard'}
								<svg class="adm-side-chev" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
							{/if}
							{#if item.href === '/admin/octoguard/reports' && openReports > 0}
								<span class="adm-side-badge" aria-label={tFn('areports.badge_label', { n: openReports })}>{openReports}</span>
							{/if}
							{#if item.href === '/admin/bugs' && newBugs > 0}
								<span class="adm-side-badge" aria-label={tFn('abugs.badge_label', { n: newBugs })}>{newBugs}</span>
							{/if}
							{#if item.soon}
								<span class="adm-side-soon">{tFn('anav.soon')}</span>
							{/if}
						</a>
					{/each}
				{/each}
			</nav>
		{/if}

		<div class="adm-side-foot">
			<NodyxVersionBadge
				version={data.updateCheck?.current_version ?? (data as any).nodyxVersion ?? 'unknown'}
				variant="admin"
			/>
		</div>
	</aside>

	<!-- ── Contenu ──────────────────────────────────────────────────────────── -->
	<div class="flex-1 flex flex-col min-w-0">

		{#if data.updateCheck?.has_update}
			<div class="adm-update">
				<div class="flex items-center gap-2.5 min-w-0">
					<span class="adm-update-dot" aria-hidden="true"></span>
					<span class="font-medium">{tFn('anav.update_available')}</span>
					<span class="adm-muted tabular-nums">v{data.updateCheck.current_version} → v{data.updateCheck.latest_version}</span>
				</div>
				{#if data.updateCheck.release_url}
					<a href={data.updateCheck.release_url} target="_blank" rel="noopener noreferrer" class="adm-btn adm-btn--sm">
						{tFn('anav.release_notes')}
					</a>
				{/if}
			</div>
		{/if}

		<!-- Barre mobile seulement : le fil d'Ariane du bureau est déjà dans la barre
		     du haut de l'app (il était affiché deux fois, l'un sous l'autre). -->
		<div class="adm-mobilebar lg:hidden">
			<button type="button" onclick={() => (menuOuvert = true)} class="adm-btn adm-btn--icon"
			        aria-label={tFn('anav.open_menu')} aria-expanded={menuOuvert}>
				<svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" viewBox="0 0 24 24" aria-hidden="true">
					<path d="M4 6h16M4 12h16M4 18h16"/>
				</svg>
			</button>
			<span class="adm-mobilebar-title">{current ? tFn(current.labelKey) : tFn('anav.admin_title')}</span>
		</div>

		<div class="adm-main flex-1 overflow-auto">
			{@render children()}
		</div>
	</div>
</div>
{/if}

<style>
	.adm-shell { color: var(--nx-text); }
	/* Les pages pas encore migrées comptent sur le fond sombre d'autrefois. */
	.adm-shell.nx-on-dark { background: var(--nx-bg); }
	.adm-side {
		border-right: 1px solid var(--nx-border);
		background: color-mix(in srgb, var(--nx-text) 2.5%, var(--nx-surface));
	}
	.adm-side-head { display: flex; align-items: center; gap: 0.65rem; padding: 1rem 1rem 0.75rem; }
	.adm-side-logo {
		width: 1.75rem; height: 1.75rem; flex: none; border-radius: 8px;
		display: flex; align-items: center; justify-content: center;
		background: var(--nx-header-accent); color: var(--nx-on-accent, #fff);
	}
	.adm-side-logo svg { width: 0.95rem; height: 0.95rem; }
	.adm-side-title { font-size: 0.8125rem; font-weight: 650; line-height: 1.2; }
	.adm-side-sub { font-size: 0.6875rem; color: var(--nx-text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	.adm-side-back {
		display: flex; align-items: center; gap: 0.55rem; margin: 0 0.6rem 0.5rem;
		padding: 0.45rem 0.6rem; border-radius: 8px; font-size: 0.8125rem;
		color: var(--nx-text-muted); text-decoration: none;
		border: 1px solid var(--nx-border);
	}
	.adm-side-back:hover { color: var(--nx-text); background: color-mix(in srgb, var(--nx-text) 5%, transparent); }
	.adm-side-back svg { width: 0.95rem; height: 0.95rem; }
	.adm-side-group {
		margin: 1rem 0.6rem 0.3rem; font-size: 0.625rem; font-weight: 650;
		letter-spacing: 0.08em; text-transform: uppercase; color: var(--nx-text-muted);
	}
	.adm-side-link {
		position: relative; display: flex; align-items: center; gap: 0.6rem;
		padding: 0.42rem 0.6rem; margin-bottom: 1px; border-radius: 8px;
		font-size: 0.8125rem; color: var(--nx-text-muted); text-decoration: none;
		transition: background-color 0.12s, color 0.12s;
	}
	.adm-side-link svg { width: 1rem; height: 1rem; flex: none; }
	/* Une langue longue passe sur deux lignes plutôt que d'être coupée (test +40 %). */
	.adm-og-dot { display: inline-block; width: 0.45rem; height: 0.45rem; border-radius: 99px; margin-right: 0.35rem; vertical-align: 1px; }
	.adm-side-label { flex: 1; min-width: 0; line-height: 1.3; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
	.adm-side-link svg.adm-side-chev { width: 0.85rem; height: 0.85rem; color: var(--nx-text-muted); opacity: .7; }
	button.adm-side-back { width: calc(100% - 1.2rem); text-align: left; background: transparent; cursor: pointer; font: inherit; }
	.adm-side-link:hover { color: var(--nx-text); background: color-mix(in srgb, var(--nx-text) 5%, transparent); }
	.adm-side-link[aria-current='page'] {
		color: var(--nx-text); font-weight: 550;
		background: color-mix(in srgb, var(--nx-header-accent) 12%, transparent);
	}
	.adm-side-link[aria-current='page'] svg { color: var(--nx-header-accent); }
	.adm-side-link[aria-current='page']::before {
		content: ''; position: absolute; left: -0.45rem; top: 50%; translate: 0 -50%;
		width: 3px; height: 1rem; border-radius: 999px; background: var(--nx-header-accent);
	}
	.adm-side-soon { font-size: 0.625rem; color: var(--nx-text-muted); }
	.adm-side-foot { border-top: 1px solid var(--nx-border); padding: 0.5rem; }
	.adm-update {
		display: flex; align-items: center; justify-content: space-between; gap: 1rem;
		padding: 0.5rem 1.5rem; font-size: 0.8125rem;
		border-bottom: 1px solid var(--nx-border);
		background: color-mix(in srgb, var(--nx-header-accent) 8%, transparent);
	}
	.adm-update-dot { width: 0.4rem; height: 0.4rem; border-radius: 999px; background: var(--nx-header-accent); flex: none; }
	.adm-mobilebar {
		/* display: none au-delà de 1024px : posé ici (la règle display: flex écrasait lg:hidden) */
		display: flex; align-items: center; gap: 0.75rem; padding: 0.5rem 1rem;
		border-bottom: 1px solid var(--nx-border);
	}
	.adm-mobilebar-title { font-size: 0.9375rem; font-weight: 600; }
	@media (min-width: 1024px) { .adm-mobilebar { display: none; } }
	.adm-main { padding: 1.75rem 2rem 2.5rem; }
	@media (max-width: 1023px) { .adm-main { padding: 1.25rem 1rem 2rem; } }
</style>
