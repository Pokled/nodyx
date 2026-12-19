<!--
  Badge version Nodyx — logo octopus + "Nodyx vX.Y.Z", cliquable vers la
  release GitHub correspondante. Utilisable en footer, sidebar, panel admin.

  Props :
    - version : string (ex: '2.5.0'). Si 'unknown', le badge se rend en dégradé.
    - variant : 'footer' | 'inline' | 'admin' — contrôle la taille / l'opacité.
      En 'footer' (bas de la colonne des membres, sur chaque instance), le
      badge dit « Propulsé par Nodyx » et garde la version dans sa bulle :
      une mention discrète, pas une obligation de licence (décision du 19/12).
      Un admin reste libre de la masquer par son thème.
    - showLogo : boolean (défaut true)
-->
<script lang="ts">

	import { t } from '$lib/i18n'
	const tFn = $derived($t)
	interface Props {
		version:   string
		variant?: 'footer' | 'inline' | 'admin'
		showLogo?: boolean
	}

	let { version, variant = 'inline', showLogo = true }: Props = $props()

	const sizeClass = $derived(
		variant === 'footer' ? 'text-xs gap-1.5'
		: variant === 'admin'  ? 'text-xs gap-1.5'
		: 'text-sm gap-2'
	)
	// Variante admin : couleur secondaire du thème (la barre de l'admin suit le
	// thème clair/sombre) ; les autres variantes gardent leur style d'origine.
	const colorClass = $derived(
		variant === 'admin'
			? 'text-[var(--nx-text-muted)] hover:text-[var(--nx-text)]'
			// footer : le gris discret du thème. L'ancien zinc-400 à 60 %
			// d'opacité était presque invisible sur le thème clair.
			: variant === 'footer'
				? 'text-[var(--nx-text-faint)] hover:text-[var(--nx-text-muted)]'
				: 'opacity-60 hover:opacity-100 text-zinc-400 hover:text-zinc-200'
	)
	const credit = $derived(variant === 'footer')
	const title = $derived(
		credit && version !== 'unknown'
			? tFn('common.powered_by_nodyx_title', { version })
			: tFn('about.meta_title')
	)
	const logoSizeClass = $derived(
		variant === 'footer' ? 'h-3.5 w-3.5'
		: variant === 'admin'  ? 'h-3.5 w-3.5'
		: 'h-4 w-4'
	)
</script>

<a
	href="/about"
	class="inline-flex items-center {sizeClass} {colorClass} transition-colors"
	{title}
>
	{#if showLogo}
		<img
			src="/nodyx-octopus.png"
			alt=""
			class="nx-mark-octopus {logoSizeClass} object-contain opacity-70"
			loading="lazy"
		/>
	{/if}
	{#if credit}
		<span>{tFn('common.powered_by_nodyx')}</span>
	{:else}
		<span class="font-mono tracking-tight">
			Nodyx v{version}
		</span>
	{/if}
</a>
