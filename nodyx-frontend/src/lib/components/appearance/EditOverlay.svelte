<script lang="ts">
	/**
	 * Couche du mode « au stylo » (SPECS/NODYX_APPARENCE_CDC.md, volet B) :
	 * barre de publication, panneau ancré au stylo cliqué, Échap. Montée une
	 * fois dans le layout ; inerte tant que le mode édition est fermé.
	 *
	 * Les panneaux utilisent les MÊMES contrôles et le MÊME moteur que l'écran
	 * Apparence : une retouche ici se retrouve là-bas, et inversement.
	 */
	import { page } from '$app/state'
	import { t } from '$lib/i18n'
	import { editMode, editPanel, ZONE_OF, type EditZone } from '$lib/editMode'
	import { isDarkTheme } from '$lib/theme'
	import { appearance, setAppearanceToken } from '$lib/appearanceEngine'
	import { anchoredPopover } from '$lib/actions/anchoredPopover'
	import AmbianceControls from './AmbianceControls.svelte'
	import IdentityControls from './IdentityControls.svelte'
	import ZoneStyleControls from './ZoneStyleControls.svelte'
	import PublishBar from './PublishBar.svelte'

	const tFn = $derived($t)
	const token = $derived((page.data as any).token as string | null)
	const onAppearancePage = $derived(page.url.pathname.startsWith('/admin/appearance'))

	const value = $derived($appearance.hist.present.ambiance)
	const identity = $derived($appearance.hist.present.identity)
	const identityPublished = $derived($appearance.identityPublished)
	const banner = $derived(identity?.banner_url !== undefined ? identity.banner_url ?? null : identityPublished?.banner_url ?? null)

	// Entrer en mode édition : le moteur charge le brouillon et le remontre.
	// En sortir : le site retrouve l'apparence publiée (le brouillon reste).
	let wasOn = false
	$effect(() => {
		const on = $editMode
		if (on && !wasOn) {
			setAppearanceToken(token)
			appearance.load().then(() => appearance.resumePreview())
		}
		if (!on && wasOn) { editPanel.set(null); if (!onAppearancePage) appearance.hidePreview() }
		wasOn = on
	})

	// Zones de gauche (rail, sidebar) : le panneau s'ouvre À CÔTÉ, pour laisser
	// voir la zone qu'on modifie. Les autres : sous le stylo, aligné à droite.
	const sideZones: EditZone[] = ['logo', 'ambiance']

	// Deux portées, un seul panneau (retour de Jonathan du 30/09 : le stylo
	// changeait TOUT le contenant). « Cette zone » d'abord : c'est ce qu'on
	// attend d'un stylo posé sur une zone. « Toute l'instance » : l'ambiance.
	let scope = $state<'zone' | 'all'>('zone')
	$effect(() => { if ($editPanel) scope = 'zone' })
	function scopeKeys(e: KeyboardEvent) {
		if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
			e.preventDefault()
			scope = scope === 'zone' ? 'all' : 'zone'
			;(e.currentTarget as HTMLElement).querySelector<HTMLButtonElement>(`[data-scope="${scope}"]`)?.focus()
		}
	}

	function exit() { editMode.set(false) }
	function onKey(e: KeyboardEvent) {
		if (e.key !== 'Escape' || !$editMode) return
		if ($editPanel) {
			const anchor = $editPanel.anchor
			editPanel.set(null)
			anchor.focus()                      // le focus revient au stylo
		} else exit()
	}

	const titles: Record<EditZone, string> = $derived({
		logo: tFn('zone.name_rail'), ambiance: tFn('zone.name_sidebar'), decor: tFn('zone.name_header'), members: tFn('zone.name_members'),
		home: tFn('edit.zone_home'), sheet: tFn('zone.name_sheet'),
	})

	// ── Page d'accueil : une seule source de couleurs (followAmbiance.ts) ────
	// Plus d'interrupteur ici : il écrivait le thème PUBLIC de la grille sans
	// passer par « Publier ». Ambiance publiée = la grille la suit toujours.
	const homeFollows = $derived(!!(page.data as { shellTheme?: unknown }).shellTheme)
</script>

<svelte:window onkeydown={onKey} />

{#if $editMode}
	{#if !onAppearancePage}
		<PublishBar>
			{#snippet extra()}
				<a class="appr-extra" href="/admin/appearance">{tFn('edit.open_appearance')}</a>
				<button type="button" class="appr-extra" onclick={exit}>{tFn('edit.exit')}</button>
			{/snippet}
		</PublishBar>
	{/if}

	{#if $editPanel}
		{#key $editPanel}
			<div class="edp" role="dialog" aria-label={titles[$editPanel.zone]}
			     use:anchoredPopover={{ anchor: $editPanel.anchor, gap: 12, ...(sideZones.includes($editPanel.zone) ? { placement: 'right' as const } : { align: 'end' as const }) }}>
				<header>
					<h2>{titles[$editPanel.zone]}</h2>
					<button type="button" class="edp-close" aria-label={tFn('common.close')} onclick={() => editPanel.set(null)}>×</button>
					<div class="edp-scope" role="tablist" tabindex="-1" aria-label={tFn('zone.scope')} onkeydown={scopeKeys}>
						<button type="button" role="tab" data-scope="zone" aria-selected={scope === 'zone'} tabindex={scope === 'zone' ? 0 : -1} class:on={scope === 'zone'}
						        onclick={() => scope = 'zone'}>{tFn('zone.scope_zone')}{#if value.zones?.[ZONE_OF[$editPanel.zone]]}<i class="edp-dot" aria-hidden="true"></i>{/if}</button>
						<button type="button" role="tab" data-scope="all" aria-selected={scope === 'all'} tabindex={scope === 'all' ? 0 : -1} class:on={scope === 'all'}
						        onclick={() => scope = 'all'}>{tFn('zone.scope_all')}</button>
					</div>
				</header>
				<div class="edp-body" role="tabpanel">
					{#if scope === 'all'}
						<p class="edp-note">{tFn('zone.scope_all_help')}</p>
						<AmbianceControls {value} {banner} {token} onchange={(v, o) => appearance.setAmbiance(v, o)} />
					{:else}
						{#if $editPanel.zone === 'logo'}
							<IdentityControls only="logo" published={identityPublished} draft={identity} {token} onchange={(n) => appearance.setIdentity(n)} />
							<div class="edp-gap"></div>
						{/if}
						<ZoneStyleControls {value} zone={ZONE_OF[$editPanel.zone]} {token} dark={$isDarkTheme} onchange={(v, o) => appearance.setAmbiance(v, o)} />
					{/if}
					{#if scope === 'zone' && $editPanel.zone === 'home'}
						<div class="edp-gap"></div>
						<IdentityControls only="banner" published={identityPublished} draft={identity} {token} onchange={(n) => appearance.setIdentity(n)} />
						<div class="edp-follow">
							<p class="edp-home">{homeFollows ? tFn('edit.home_follows') : tFn('edit.home_own_colors')}</p>
							<a class="edp-link" href="/admin/homepage/builder">{tFn('edit.open_builder')}</a>
						</div>
					{/if}
				</div>
			</div>
		{/key}
	{/if}
{/if}

<style>
	/* Panneau ancré au stylo : même matière que les plaques du contenant,
	   contenu aux couleurs de l'admin (les contrôles viennent de l'Apparence). */
	.edp {
		/* fixed : anchoredPopover ne pose que left/top, la position vient d'ici. */
		position: fixed; z-index: 80; width: min(460px, calc(100vw - 24px)); max-height: min(72vh, 720px); overflow: auto;
		border-radius: 16px; background: rgb(15 18 24 / .96); backdrop-filter: blur(20px) saturate(1.5);
		box-shadow: 0 0 0 1px rgb(255 255 255 / .09), 0 24px 60px -16px rgb(0 0 0 / .85);
		font-family: var(--font-shell); color: #e5e7eb;
		animation: edp-in .28s var(--ease-spring);
	}
	@keyframes edp-in { from { opacity: 0; transform: translateY(-6px) scale(.98); } to { opacity: 1; transform: none; } }
	@media (prefers-reduced-motion: reduce) { .edp { animation: none; } }
	.edp header { position: sticky; top: 0; z-index: 1; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; padding: 14px 16px 12px; margin-bottom: 4px; background: rgb(15 18 24); box-shadow: 0 1px 0 rgb(255 255 255 / .05); }
	.edp h2 { font: 700 15px var(--font-shell-rounded); color: #f9fafb; }
	.edp-close { width: 28px; height: 28px; border-radius: 8px; border: none; background: transparent; color: #9ca3af; font-size: 18px; cursor: pointer; }
	.edp-close:hover { background: rgb(255 255 255 / .06); color: #fff; }
	.edp-close:focus-visible { outline: 2px solid var(--nx-header-accent); outline-offset: 2px; }
	.edp-body { padding: 4px 16px 18px; }
	.edp-scope { flex-basis: 100%; display: flex; gap: 2px; margin-top: 10px; padding: 3px; border-radius: 10px; background: #0b0e13; border: 1px solid #1f2937; }
	.edp-scope button {
		flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 7px 10px; border-radius: 8px; border: none; cursor: pointer;
		background: transparent; color: #9ca3af; font-size: 13px; font-weight: 600; transition: background-color .15s, color .15s;
	}
	.edp-scope button:hover { color: #f3f4f6; }
	.edp-scope button.on { background: #374151; color: #fff; box-shadow: 0 1px 2px rgb(0 0 0 / .4), inset 0 1px 0 rgb(255 255 255 / .06); }
	.edp-scope button:focus-visible { outline: 2px solid var(--nx-header-accent); outline-offset: 2px; }
	.edp-dot { width: 6px; height: 6px; border-radius: 999px; background: var(--nx-header-accent); }
	.edp-note { font-size: 12.5px; color: #9ca3af; margin-bottom: 16px; line-height: 1.45; }
	.edp-gap { height: 22px; }
	.edp-follow { margin-top: 18px; display: flex; flex-direction: column; gap: 10px; }
	.edp-home { margin: 0; padding: 10px 12px; border-radius: 10px; background: #111827; border: 1px solid #1f2937; font-size: 12px; line-height: 1.4; color: #9ca3af; }
	.edp-link { font-size: 12.5px; color: var(--nx-header-accent); align-self: flex-start; }
</style>
