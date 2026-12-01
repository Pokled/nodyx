<script lang="ts">
	import { t } from '$lib/i18n';
	import { apiFetch } from '$lib/api';
	import { browser } from '$app/env';
	import { onMount } from 'svelte';
	const tFn = $derived($t);

	interface Props {
		config:   Record<string, unknown>;
		instance: Record<string, unknown>;
		user:     Record<string, unknown> | null;
		title?:   string | null;
	}

	let { config, instance, user }: Props = $props();

	const showAvatars     = $derived((config.show_recent_avatars as boolean) ?? true);
	const showOnlineCount = $derived((config.show_online_count as boolean) ?? true);
	const cardTitle       = $derived((config.title as string) ?? null);
	const cardSubtitle    = $derived((config.subtitle as string) ?? null);
	const ctaText         = $derived((config.cta_text as string) ?? null);

	const memberCount = $derived((instance.member_count as number) ?? 0);
	const onlineCount = $derived((instance.online_count as number) ?? 0);
	const instanceName = $derived((instance.name as string) ?? 'Nodyx');

	// Recent joiners avatars
	let recentAvatars: { username: string; avatar_url: string | null }[] = $state([]);

	onMount(async () => {
		if (!browser || !showAvatars) return;
		try {
			// Les derniers inscrits viennent du pouls de la communauté (route publique) :
			// l'ancienne adresse /users?order=created_at n'a jamais existé (404).
			const res = await apiFetch(fetch, '/members/pulse');
			if (res.ok) {
				const json = await res.json();
				recentAvatars = ((json.newcomers ?? []) as { username: string; avatar: string | null }[])
					.map(m => ({ username: m.username, avatar_url: m.avatar }));
			}
		} catch {
			// silent — not critical
		}
	});
</script>

<div class="p-5 flex flex-col gap-4"
     style="background:var(--nc); border:var(--nbw) solid var(--nborder); border-radius:var(--nr, 0px); overflow:hidden">

	<!-- Title -->
	<div>
		<h3 class="font-extrabold text-base mb-0.5"
		    style="font-family:var(--nfont); color:var(--nt)">
			{cardTitle || tFn('home.join_community')}
		</h3>
		{#if cardSubtitle}
			<p class="text-xs leading-relaxed" style="color:var(--ntm)">{cardSubtitle}</p>
		{/if}
	</div>

	<!-- Social proof: recent avatars + counts -->
	<div class="flex items-center gap-3">
		{#if showAvatars && recentAvatars.length > 0}
			<div class="flex -space-x-2">
				{#each recentAvatars.slice(0, 5) as u}
					<div class="w-7 h-7 rounded-full overflow-hidden shrink-0"
					     style="background:rgb(var(--np-rgb) / .3); border:2px solid var(--nb); outline:1px solid rgb(var(--np-rgb) / .25)">
						{#if u.avatar_url}
							<img src={u.avatar_url} alt={u.username} class="w-full h-full object-cover" />
						{:else}
							<span class="w-full h-full flex items-center justify-center text-[10px] font-bold text-white">
								{u.username.charAt(0).toUpperCase()}
							</span>
						{/if}
					</div>
				{/each}
			</div>
		{/if}

		<div class="text-xs leading-tight" style="color:var(--ntm)">
			<span style="color:var(--np); font-weight:700">{memberCount.toLocaleString()}</span>
			{tFn('common.members')}
			{#if showOnlineCount}
				<span class="mx-1" style="color:var(--ntm)">·</span>
				<span class="jc-online" style="color:#4ade80; font-weight:700">{onlineCount}</span>
				{tFn('common.online')}
			{/if}
		</div>
	</div>

	<!-- CTA : texte blanc volontairement fixe (contraste garanti sur le dégradé
	     primary/accent, pas de couleur de lien --nl ici : un bouton plein, pas
	     un lien texte). -->
	<a href="/auth/register"
	   class="jc-cta w-full flex items-center justify-center gap-2 py-2.5 text-sm font-bold uppercase tracking-wider text-white transition-all"
	   style="font-family:var(--nfont); background:linear-gradient(135deg,var(--np),var(--na)); border:1px solid rgb(var(--np-rgb) / .4)">
		{ctaText || tFn('common.join')}
		<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
			<path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/>
		</svg>
	</a>
</div>

<style>
	/* Base de design v2 : un bouton plein de la couleur d'action, en casse normale, avec le
	   texte prévu pour elle (lisible en clair comme en sombre) ; le vert d'état de la base. */
	:global(.gr-design) .jc-cta { background: var(--np) !important; color: var(--nx-on-accent) !important;
		text-transform: none; letter-spacing: 0; border: 0 !important; clip-path: polygon(0 0, calc(100% - var(--nx-coupe, 0px)) 0, 100% var(--nx-coupe, 0px), 100% 100%, 0 100%); }
	:global(.gr-design) .jc-cta:hover { background: var(--nx-header-accent-strong) !important; }
	:global(.gr-design) .jc-online { color: var(--nx-ok) !important; }
</style>
