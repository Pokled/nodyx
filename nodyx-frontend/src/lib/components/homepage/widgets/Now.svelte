<script lang="ts">
	// « En ce moment » (lot L8, maquette polygone-maquette « En ce moment sur … ») : les salons
	// vocaux où il y a du monde, et les salons du chat où l'on a écrit dans l'heure. Jamais le
	// texte des messages (décision du 21/11). Rendu serveur avec l'état chargé par la page, puis
	// rafraîchi toutes les 30 s tant que l'onglet est visible.
	// Une personne sans compte qui veut entrer dans un salon : une fenêtre l'invite à créer son
	// compte ou à se connecter (la connexion la ramène dans le salon).
	import { t } from '$lib/i18n'
	import { thumb } from '$lib/thumb'
	import { nowOf, channelHref, loginHref, sinceKey, NOW_REFRESH_MS, type InstanceNow, type NowVoice } from '$lib/homepage/now'
	import { nowFlags } from '../plugins/nowSchema'

	let { config = {}, instance = {}, user = null }: { config?: Record<string, unknown>; instance?: Record<string, unknown>; user?: unknown; title?: string } = $props()
	const tFn = $derived($t)

	const title = $derived(typeof config.title === 'string' ? config.title.trim() : '')
	const text = $derived(typeof config.text === 'string' ? config.text.trim() : '')
	const flags = $derived(nowFlags(config))

	let fresh = $state<InstanceNow | null>(null)
	const now = $derived(fresh ?? nowOf(instance.now))
	const voice = $derived(flags.voice ? now.voice : [])
	const chat = $derived(flags.chat ? now.chat : [])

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

	// La fenêtre « il te faut un compte » : <dialog> natif, ouvert dans la couche du dessus
	// (aucun ancêtre en transform ni z-index ne peut la piéger), Échap la ferme.
	let gate = $state<NowVoice | null>(null)
	let dialog = $state<HTMLDialogElement | null>(null)
	function enter(e: MouseEvent, v: NowVoice) {
		if (user) return
		e.preventDefault()
		gate = v
		dialog?.showModal()
	}

	const initial = (name: string) => (name.trim()[0] ?? '?').toUpperCase()
	// Une teinte stable par pseudo, peu saturée : les visages se distinguent sans faire arc-en-ciel
	const hue = (name: string) => [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)
	const peopleLabel = (n: number) => (n === 1 ? tFn('hpw.now.people_one') : tFn('hpw.now.people_n', { n: String(n) }))
	const messagesLabel = (n: number) => (n === 1 ? tFn('hpw.now.messages_one') : tFn('hpw.now.messages_n', { n: String(n) }))
	const since = (m: number) => { const s = sinceKey(m); return tFn(s.key, s.vars) }
</script>

{#snippet faces(v: NowVoice)}
	<span class="nw-faces" role="img" aria-label={peopleLabel(v.count)}>
		{#each v.people as p, i (i)}
			{#if p.avatar}
				<img class="nw-face" src={thumb(p.avatar, 28)} alt="" title={p.username} loading="lazy" />
			{:else}
				<span class="nw-face" style="--h:{hue(p.username)}" title={p.username}>{initial(p.username)}</span>
			{/if}
		{/each}
		{#if v.count > v.people.length}<span class="nw-face nw-more">{tFn('hpw.now.more_n', { n: String(v.count - v.people.length) })}</span>{/if}
	</span>
{/snippet}

<section class="nw-c">
	<div class="nw">
		{#if title || text}
			<div class="nw-head">
				{#if title}<h2 class="nw-h">{title}</h2>{/if}
				{#if text}<p class="nw-p">{text}</p>{/if}
			</div>
		{/if}

		{#if voice.length || chat.length}
			<div class="nw-cols" class:nw-one={!voice.length || !chat.length}>
				{#if voice.length}
					<div class="nw-box">
						<h3>{tFn('hpw.now.voice')}</h3>
						{#each voice as v (v.id)}
							<a class="nw-row" href={channelHref(v.id)} onclick={e => enter(e, v)}>
								<span class="nw-txt"><b>{v.name}</b>{#if v.description}<small>{v.description}</small>{/if}</span>
								{@render faces(v)}
							</a>
						{/each}
					</div>
				{/if}
				{#if chat.length}
					<div class="nw-box">
						<h3>{tFn('hpw.now.chat')}</h3>
						{#each chat as c (c.id)}
							<a class="nw-row" href={channelHref(c.id)}>
								<span class="nw-txt"><b class="nw-salon">#{c.name}</b><small>{messagesLabel(c.messages)}</small></span>
								<span class="nw-since">{since(c.minutes_ago)}</span>
							</a>
						{/each}
					</div>
				{/if}
			</div>
		{:else}
			<!-- R11 : le calme se dit, avec où aller -->
			<p class="nw-calm">{tFn('hpw.now.calm')} <a href="/chat">{tFn('hpw.now.open_chat')}</a></p>
		{/if}
	</div>
</section>

<dialog class="nw-gate" bind:this={dialog} aria-labelledby="nw-gate-h" onclose={() => (gate = null)}>
	{#if gate}
		<h2 id="nw-gate-h">{tFn('hpw.now.gate_title')}</h2>
		<p class="nw-gate-who">{tFn('hpw.now.gate_who', { name: gate.name })} {peopleLabel(gate.count)}</p>
		<div class="nw-gate-faces">{@render faces(gate)}</div>
		<p class="nw-gate-p">{tFn('hpw.now.gate_text')}</p>
		<div class="nw-gate-act">
			<a class="nw-btn nw-btn-p" href="/auth/register">{tFn('hpw.now.gate_register')}</a>
			<a class="nw-btn" href={loginHref(gate.id)}>{tFn('hpw.now.gate_login')}</a>
			<button type="button" class="nw-later" onclick={() => dialog?.close()}>{tFn('hpw.now.gate_later')}</button>
		</div>
	{/if}
</dialog>

<style>
	.nw-c { container-type: inline-size; }
	.nw { padding: 32px 0; color: var(--nt); }
	.nw-head { margin-bottom: 16px; max-width: 68ch; }
	.nw-h { margin: 0; font-size: clamp(22px, 2.6cqi, 30px); line-height: 1.15; letter-spacing: -.01em; font-weight: 700; color: var(--nt); }
	.nw-p { margin: 6px 0 0; color: var(--ntm); line-height: 1.55; }
	.nw-cols { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; align-items: start; }
	.nw-cols.nw-one { grid-template-columns: minmax(0, 1fr); max-width: 640px; }
	.nw-box { background: var(--nc); border: var(--nbw, 1px) solid var(--nborder); border-radius: var(--nr, 10px); padding: 16px 20px; }
	.nw-box h3 { margin: 0 0 4px; font-size: 18px; letter-spacing: -.01em; font-weight: 700; color: var(--nt); }
	.nw-row { display: flex; align-items: center; gap: 12px; padding: 11px 0; border-top: 1px solid var(--nborder); color: var(--nt); text-decoration: none; }
	.nw-box h3 + .nw-row { border-top: 0; }
	.nw-row:hover b { color: var(--np); }
	.nw-row:focus-visible { outline: 2px solid var(--np); outline-offset: 2px; border-radius: 4px; }
	.nw-txt { min-width: 0; flex: 1; }
	.nw-txt b { display: block; font-size: 15.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; transition: color .15s; }
	.nw-txt small { display: block; color: var(--ntm); font-size: 13.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.nw-salon { color: var(--np); }
	.nw-since { flex: none; color: var(--ntm); font-size: 13px; white-space: nowrap; }
	.nw-faces { display: flex; flex: none; margin-left: auto; padding-left: 8px; }
	.nw-face {
		width: 28px; height: 28px; border-radius: 50%; margin-left: -8px; object-fit: cover;
		display: grid; place-items: center; font-size: 12px; font-weight: 700; color: #fff;
		background: oklch(50% .07 var(--h, 250)); border: 2px solid var(--nc);
	}
	.nw-more { background: var(--nx-surface-2, var(--nborder)); color: var(--ntm); font-size: 11.5px; }
	.nw-calm { margin: 0; color: var(--ntm); }
	.nw-calm a { color: var(--np); }
	@container (max-width: 640px) { .nw-cols { grid-template-columns: minmax(0, 1fr); } }

	.nw-gate {
		/* La remise à zéro du site (margin: 0) annule le centrage natif d'un <dialog> modal */
		margin: auto; max-height: calc(100dvh - 32px); overflow: auto;
		width: min(440px, calc(100vw - 32px)); border: var(--nbw, 1px) solid var(--nborder); border-radius: var(--nr, 10px);
		background: var(--nc, #fff); color: var(--nt, #111); padding: 24px; box-shadow: 0 18px 50px rgb(0 0 0 / .22);
	}
	.nw-gate::backdrop { background: rgb(10 14 22 / .5); }
	.nw-gate h2 { margin: 0 0 8px; font-size: 20px; line-height: 1.25; font-weight: 700; }
	.nw-gate-who { margin: 0; color: var(--ntm); }
	.nw-gate-faces { display: flex; padding: 10px 0 2px 8px; }
	.nw-gate-faces .nw-faces { margin-left: 0; padding-left: 0; }
	.nw-gate-p { margin: 10px 0 18px; color: var(--ntm); line-height: 1.5; }
	.nw-gate-act { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
	.nw-btn { display: inline-flex; align-items: center; min-height: 40px; padding: 0 16px; border-radius: var(--nx-r-controle, 6px); border: 1px solid var(--nborder); color: var(--nt); font-weight: 600; text-decoration: none; }
	.nw-btn-p { background: var(--np); border-color: var(--np); color: var(--nx-on-accent, #fff); }
	.nw-btn:focus-visible, .nw-later:focus-visible { outline: 2px solid var(--np); outline-offset: 2px; }
	.nw-later { margin-left: auto; background: none; border: 0; color: var(--ntm); font: inherit; cursor: pointer; padding: 8px; }
	.nw-later:hover { color: var(--nt); }
</style>
