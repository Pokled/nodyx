<script lang="ts">
	// « Le rendez-vous » (12/12/2026) : quatre portes vers ce que la communauté a de vivant, chacune
	// avec ce qui s'y passe en ce moment, et la ligne « ce site tourne sur Nodyx ». Rendu serveur
	// avec l'état chargé par la page (instance.now), rafraîchi toutes les 30 s onglet visible,
	// comme « En ce moment ». Couleurs, police et coins : ceux de la grille (--np, --nt…).
	import { t } from '$lib/i18n'
	import { pauseOffscreen } from '$lib/actions/pauseOffscreen'
	import { nowOf, NOW_REFRESH_MS, type InstanceNow } from '$lib/homepage/now'
	import { rdvDoors, doorLive, DOOR_HREF, K, type Door } from '../plugins/rendezVousSchema'

	let { config = {}, instance = {}, user = null }: { config?: Record<string, unknown>; instance?: Record<string, unknown>; user?: unknown; title?: string } = $props()
	const tFn = $derived($t)

	const str = (k: string) => (typeof config[k] === 'string' ? (config[k] as string).trim() : '')
	const title = $derived(str('title'))
	const text = $derived(str('text'))
	const cta = $derived(str('cta_text'))
	const doors = $derived(rdvDoors(config))
	const showNodyx = $derived(config.show_nodyx !== false)
	const members = $derived(typeof instance.member_count === 'number' ? instance.member_count : 0)
	const online = $derived(typeof instance.online_count === 'number' ? instance.online_count : 0)

	let fresh = $state<InstanceNow | null>(null)
	const now = $derived(fresh ?? nowOf(instance.now))

	$effect(() => {
		let stop = false
		const load = async () => {
			if (document.visibilityState !== 'visible') return
			try {
				const res = await fetch('/api/v1/instance/now')
				if (res.ok && !stop) fresh = nowOf(await res.json())
			} catch { /* on garde le dernier état connu */ }
		}
		const timer = setInterval(load, NOW_REFRESH_MS)
		const onVisible = () => { if (document.visibilityState === 'visible') void load() }
		document.addEventListener('visibilitychange', onVisible)
		return () => { stop = true; clearInterval(timer); document.removeEventListener('visibilitychange', onVisible) }
	})

	const live = (d: Door) => { const l = doorLive(d, now, instance); return { text: tFn(l.key, l.vars), live: l.live } }
</script>

{#snippet icon(d: Door)}
	<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		{#if d === 'voice'}
			<rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8" />
		{:else if d === 'chat'}
			<path d="M4 5h16v11H9l-5 4z" /><path d="M8 9h8M8 12h5" />
		{:else if d === 'forum'}
			<path d="M3 6h12v8H7l-4 3zM9 17h8l4 3v-9h-3" />
		{:else}
			<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 19V5M8 7h7M8 10h5" />
		{/if}
	</svg>
{/snippet}

<section class="rv-c" use:pauseOffscreen>
	<div class="rv">
		<div class="rv-head">
			<div class="rv-intro">
				{#if title}<h2 class="rv-h">{title}</h2>{/if}
				{#if text}<p class="rv-p">{text}</p>{/if}
			</div>
			<div class="rv-join">
				{#if !user && cta}<a class="rv-btn" href="/auth/register">{cta}</a>{/if}
				{#if members}
					<p class="rv-count">
						{members === 1 ? tFn(`${K}members_one`) : tFn(`${K}members_n`, { n: String(members) })}{#if online}<span class="rv-sep"></span><span class="rv-on"><i class="rv-dot rv-dot--live"></i>{tFn(`${K}online_n`, { n: String(online) })}</span>{/if}
					</p>
				{/if}
			</div>
		</div>

		{#if doors.length}
			<div class="rv-doors" style="--n:{doors.length}">
				{#each doors as d (d)}
					{@const l = live(d)}
					<a class="rv-door" href={DOOR_HREF[d]}>
						<span class="rv-ico">{@render icon(d)}</span>
						<span class="rv-name">{tFn(`${K}door_${d}`)}</span>
						<span class="rv-desc">{tFn(`${K}door_${d}_text`)}</span>
						<span class="rv-live" class:rv-live--on={l.live}><i class="rv-dot" class:rv-dot--live={l.live}></i>{l.text}</span>
					</a>
				{/each}
			</div>
		{/if}

		{#if showNodyx}
			<p class="rv-nodyx">
				{tFn(`${K}nodyx_text`)}
				<a href="https://nodyx.org" target="_blank" rel="noopener">{tFn(`${K}nodyx_link`)}</a>
			</p>
		{/if}
	</div>
</section>

<style>
	.rv-c { container-type: inline-size; }
	.rv {
		--cut: var(--nx-coupe, 0px);
		--clip: polygon(0 0, calc(100% - var(--cut)) 0, 100% var(--cut), 100% 100%, 0 100%);
		display: flex; flex-direction: column; gap: 18px; color: var(--nt);
		/* Un panneau légèrement teinté de la couleur du site : c'est la vitrine de la communauté */
		position: relative; overflow: hidden; padding: 24px;
		background:
			radial-gradient(120% 140% at 100% 0%, color-mix(in srgb, var(--np) 14%, transparent), transparent 55%),
			var(--nx-surface, var(--nc));
		border: var(--nbw, 1px) solid var(--nborder); border-radius: var(--nx-r-carte, 12px);
	}
	.rv-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px 32px; flex-wrap: wrap; }
	.rv-intro { max-width: 60ch; }
	/* Le même titre que les autres blocs de l'accueil : une barre de couleur, un titre net */
	.rv-h { display: flex; align-items: center; gap: .75rem; margin: 0 0 6px; font-size: 1.25rem; line-height: 1.2; font-weight: var(--nfwh, 800); letter-spacing: -.01em; }
	.rv-h::before { content: ''; flex: none; width: 4px; height: 22px; background: var(--np); }
	.rv-p { margin: 0 0 0 calc(4px + .75rem); font-size: .9375rem; line-height: 1.55; color: var(--ntm); }
	.rv-join { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
	.rv-btn {
		display: inline-flex; align-items: center; min-height: 44px; padding: 0 22px;
		background: var(--np); color: var(--nx-on-accent, #fff); font-weight: 700; text-decoration: none;
		border-radius: var(--nx-r-controle, 6px); clip-path: var(--clip); transition: background-color .15s;
	}
	.rv-btn:hover { background: var(--nx-header-accent-strong, var(--np)); }
	.rv-btn:focus-visible, .rv-door:focus-visible, .rv-nodyx a:focus-visible { outline: 2px solid var(--np); outline-offset: 2px; }
	.rv-count { margin: 0; display: flex; align-items: center; gap: 8px; font-size: .875rem; color: var(--ntm); }
	.rv-sep { width: 1px; height: 12px; background: var(--nborder); }
	.rv-on { display: inline-flex; align-items: center; gap: 6px; }

	/* Les portes : quatre de front sur un écran large, deux sur un téléphone */
	.rv-doors { display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); gap: 10px; }
	.rv-door {
		/* L'icône au-dessus, le nom et la phrase sur toute la largeur de la carte */
		display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: auto auto 1fr auto; row-gap: 4px;
		padding: 16px 16px 12px; text-decoration: none; color: var(--nt);
		border: var(--nbw, 1px) solid var(--nborder);
		border-radius: var(--nx-r-carte, 10px); transition: border-color .2s, transform .2s var(--ease-out-soft, ease), box-shadow .2s;
		background: color-mix(in srgb, var(--nx-surface, var(--nc)) 70%, var(--nb, #000));
	}
	.rv-door:hover {
		border-color: color-mix(in srgb, var(--np) 70%, transparent); transform: translateY(-2px);
		box-shadow: 0 14px 28px -20px rgb(0 0 0 / .9), 0 0 0 1px color-mix(in srgb, var(--np) 22%, transparent);
	}
	.rv-door:hover .rv-ico { background: var(--np); color: var(--nx-on-accent, #fff); }
	.rv-ico { transition: background-color .2s, color .2s; }
	.rv-ico {
		width: 40px; height: 40px; margin-bottom: 8px; display: grid; place-items: center;
		color: var(--np); background: rgb(var(--np-rgb, 120 90 200) / .14); border-radius: var(--nx-r-controle, 6px);
	}
	.rv-ico svg { width: 22px; height: 22px; }
	.rv-name { font-weight: 700; font-size: 1rem; line-height: 1.25; }
	.rv-desc { font-size: .8125rem; line-height: 1.4; color: var(--ntm); }
	.rv-live {
		grid-column: 1 / -1; margin-top: 8px; padding-top: 8px; border-top: var(--nbw, 1px) solid var(--nborder);
		display: flex; align-items: center; gap: 7px; font-size: .78rem; color: var(--ntm); align-self: end;
	}
	.rv-live--on { color: var(--nt); font-weight: 600; }
	.rv-dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--ntm); opacity: .5; }
	.rv-dot--live { background: #3ecf72; opacity: 1; box-shadow: 0 0 0 3px rgb(62 207 114 / .2); animation: rv-respire 2.4s ease-in-out infinite; }
	@keyframes rv-respire { 50% { box-shadow: 0 0 0 6px rgb(62 207 114 / .05); } }
	:global([data-nx-paused]) .rv-dot--live { animation-play-state: paused; }

	.rv-nodyx { margin: 0; font-size: .8125rem; line-height: 1.5; color: var(--ntm); }
	.rv-nodyx a { color: var(--np); font-weight: 600; text-decoration: none; }
	.rv-nodyx a:hover { text-decoration: underline; }

	@container (max-width: 760px) {
		.rv-doors { grid-template-columns: repeat(2, minmax(0, 1fr)); }
	}
	/* Téléphone : toujours deux portes de front, l'icône au-dessus du nom, sans la phrase */
	@container (max-width: 480px) {
		.rv { padding: 16px; }
		.rv-p { margin-left: 0; }
		.rv-doors { gap: 8px; }
		.rv-door { padding: 12px; }
		.rv-ico { width: 34px; height: 34px; margin-bottom: 4px; }
		.rv-desc { display: none; }
		.rv-live { margin-top: 6px; padding-top: 6px; }
		.rv-btn { width: 100%; justify-content: center; }
	}
	@media (prefers-reduced-motion: reduce) {
		.rv-door { transition: none; }
		.rv-dot--live { animation: none; }
		.rv-door:hover { transform: none; }
	}
</style>
