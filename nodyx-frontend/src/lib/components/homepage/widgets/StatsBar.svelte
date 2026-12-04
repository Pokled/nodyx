<script lang="ts">
	import { onMount, onDestroy, untrack } from 'svelte';
	import { t } from '$lib/i18n';
	import { browser } from '$app/env';
	import { measureValue, type MeasureCtx, type MeasureItem } from '$lib/homepage/measures';
	import { statsVisibles } from '$lib/homepage/statsVisibles';
	const tFn = $derived($t);

	interface Props {
		config:   Record<string, unknown>;
		instance: Record<string, unknown>;
		user:     Record<string, unknown> | null;
		title?:   string | null;
	}

	let { config, instance }: Props = $props();

	// Chiffres choisis par l'admin (lot L4, maquette « Chiffres ») : une config écrite par le
	// nouvel éditeur a une liste `items`. Sans elle, la barre garde son rendu d'avant (instances
	// qui ne l'ont pas modifiée).
	const chosen = $derived(Array.isArray(config.items) ? (config.items as MeasureItem[]).slice(0, 5) : null);
	const shown = $derived(chosen
		? chosen.map(it => ({ it, v: measureValue(it, instance as MeasureCtx) })).filter(x => x.v.n > 0)
		: []);
	const labelOf = (it: MeasureItem, v: ReturnType<typeof measureValue>) =>
		it.label?.trim() || (v.defaultLabel.key ? tFn(v.defaultLabel.key, v.defaultLabel.vars) : v.defaultLabel.text ?? '');

	const statTypes    = $derived((config.stats as string[]) ?? ['members', 'online', 'threads', 'posts']);
	const animated     = $derived((config.animated_count as boolean) ?? true);
	const liveUpdates  = $derived((config.live_updates as boolean) ?? true);

	// Live counters (updated via socket) — untrack: init volontairement depuis les props serveur
	let memberCount  = $state(untrack(() => (instance.member_count as number) ?? 0));
	let onlineCount  = $state(untrack(() => (instance.online_count as number) ?? 0));
	let threadCount  = $state(untrack(() => (instance.thread_count as number) ?? 0));
	let postCount    = $state(untrack(() => (instance.post_count as number) ?? 0));

	// Animated counting state
	let displayed = $state(untrack(() => {
		const anim = (config.animated_count as boolean) ?? true;
		return {
			members: anim ? 0 : ((instance.member_count as number) ?? 0),
			online:  anim ? 0 : ((instance.online_count as number) ?? 0),
			threads: anim ? 0 : ((instance.thread_count as number) ?? 0),
			posts:   anim ? 0 : ((instance.post_count as number) ?? 0),
		};
	}));

	// « En ligne » change après l'affichage (la liste en direct arrive, lib/presence.ts) : on suit.
	$effect(() => {
		const n = (instance.online_count as number) ?? 0;
		untrack(() => { if (n !== onlineCount) { onlineCount = n; animateTo('online', n); } });
	});

	// Une animation par chiffre : une nouvelle cible arrête la précédente, sinon celle du
	// départ (0 → chiffre du serveur) finit après et réécrit l'ancien chiffre.
	const timers: Partial<Record<keyof typeof displayed, ReturnType<typeof setInterval>>> = {};
	function animateTo(key: keyof typeof displayed, target: number) {
		clearInterval(timers[key]);
		if (!animated) { displayed[key] = target; return; }
		const start = displayed[key];
		const diff  = target - start;
		if (!diff) return;
		const steps  = 40;
		const delay  = 25;
		let   step   = 0;
		const timer  = setInterval(() => {
			step++;
			displayed[key] = Math.round(start + diff * (step / steps));
			if (step >= steps) { displayed[key] = target; clearInterval(timer); }
		}, delay);
		timers[key] = timer;
	}
	onDestroy(() => Object.values(timers).forEach(t => clearInterval(t)));

	onMount(() => {
		// Trigger animations
		animateTo('members', memberCount);
		animateTo('online',  onlineCount);
		animateTo('threads', threadCount);
		animateTo('posts',   postCount);

		if (!browser || !liveUpdates) return;

		// Subscribe to live updates via socket /public namespace
		import('$lib/socket').then(({ getSocket }) => {
			// Socket connection is optional — stats work without it
		});
	});

	interface StatDef {
		key:   string;
		value: number;
		label: string;
		color: string;
		pulse: boolean;
		glow:  boolean;
	}

	const allStats: Record<string, () => StatDef> = {
		members: () => ({
			key: 'members', value: displayed.members,
			label: tFn('common.members'), color: 'var(--np)', pulse: false, glow: true,
		}),
		online: () => ({
			// Vert "en ligne" volontairement fixe : couleur de statut sémantique,
			// pas un accent de thème (cohérence avec les autres indicateurs "online" du site).
			key: 'online', value: displayed.online,
			label: tFn('common.online'), color: '#4ade80', pulse: true, glow: false,
		}),
		threads: () => ({
			key: 'threads', value: displayed.threads,
			label: tFn('common.topics'), color: 'var(--na)', pulse: false, glow: false,
		}),
		posts: () => ({
			key: 'posts', value: displayed.posts,
			label: tFn('home.stat_posts'), color: 'var(--ntm)', pulse: false, glow: false,
		}),
	};

	// À zéro, la case ne s'affiche pas (statsVisibles juge sur le vrai chiffre).
	const real = $derived<Record<string, number>>({
		members: memberCount, online: onlineCount, threads: threadCount, posts: postCount,
	});
	const visibleStats = $derived(statsVisibles(statTypes, Object.keys(allStats), real).map(s => allStats[s]()));
</script>

{#if chosen}
	<!-- Chacun ouvre la bonne page ; un chiffre à zéro ne s'affiche pas -->
	{#if shown.length}
		<div class="ch">
			{#each shown as { it, v }, i (i)}
				<a class="ch-cell" href={v.href}>
					<b>{v.shown}</b>
					<span>{labelOf(it, v)}</span>
				</a>
			{/each}
		</div>
	{/if}
{:else}
{#if visibleStats.length}
<div class="sb flex flex-wrap items-stretch gap-0.5">
	{#each visibleStats as stat (stat.key)}
		<div class="sb-cell flex flex-col items-center justify-center px-6 py-2 gap-0.5"
		     style="background:var(--nc); border:var(--nbw) solid var(--nborder); border-radius:var(--nr, 0px)">
			<span
				class="sb-value font-black text-xl tabular-nums"
				class:sglow={stat.glow}
				style="font-family:var(--nfont); color:{stat.color}"
			>
				{#if stat.pulse}
					<span class="flex items-center gap-2">
						<span class="sb-dot w-2 h-2 rounded-full opulse" style="background:{stat.color}"></span>
						{stat.value.toLocaleString()}
					</span>
				{:else}
					{stat.value.toLocaleString()}
				{/if}
			</span>
			<span class="sb-label text-[9px] uppercase tracking-[.18em] font-bold" style="color:var(--ntm)">
				{stat.label}
			</span>
		</div>
	{/each}
</div>
{/if}
{/if}

<style>
	@keyframes sglow {
		0%,100% { text-shadow: 0 0 0 rgb(var(--np-rgb) / 0); }
		50%      { text-shadow: 0 0 20px rgb(var(--np-rgb) / .5); }
	}
	.sglow { animation: sglow 4s ease-in-out infinite; }

	@keyframes opulse {
		0%   { box-shadow: 0 0 0 0 rgba(74,222,128,.5); }
		100% { box-shadow: 0 0 0 7px rgba(74,222,128,0); }
	}
	.opulse { animation: opulse 2s ease-out infinite; }

	/* Base de design v2 (maquette « Polygone dans l'application ») : des cases égales sur toute
	   la largeur, chiffre en texte, libellé en casse normale, ni halo ni pulsation ; le vert
	   « en ligne » est celui de la base (lisible en clair comme en sombre). */
	:global(.gr-design) .sb { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 0;
		border: var(--nbw) solid var(--nborder); background: var(--nc); }
	:global(.gr-design) .sb-cell { align-items: flex-start; padding: 16px 20px; border: 0 !important;
		border-left: var(--nbw) solid var(--nborder) !important; border-radius: 0 !important; background: transparent !important; }
	:global(.gr-design) .sb-cell:first-child { border-left: 0 !important; }
	:global(.gr-design) .sb-value { color: var(--nt) !important; font-size: 1.75rem; font-weight: 700; line-height: 1.15; animation: none; }
	:global(.gr-design) .sb-dot { background: var(--nx-ok) !important; animation: none; }
	:global(.gr-design) .sb-label { font-size: .875rem; text-transform: none; letter-spacing: 0; font-weight: 400; }

	/* Chiffres choisis (maquette) : des cases égales, le chiffre en couleur d'action, la phrase
	   en dessous ; chaque case est un lien. */
	.ch { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 1px; background: var(--nborder); border: var(--nbw, 1px) solid var(--nborder); }
	.ch-cell { display: grid; gap: 2px; padding: 16px 18px; background: var(--nc); text-decoration: none; transition: background-color .15s; }
	.ch-cell:hover { background: var(--nx-header-accent-soft, var(--nc)); }
	.ch-cell:focus-visible { outline: 2px solid var(--np); outline-offset: -2px; }
	.ch-cell b { font-size: 28px; line-height: 1; font-weight: 700; color: var(--np); font-variant-numeric: tabular-nums; }
	.ch-cell span { color: var(--ntm); }
</style>
