<script lang="ts">
	// La page d'une fiche création (lot C2b-2, maquette nodyx.org/fiche-creation-maquette.html,
	// validée le 29/11) : couverture, nom, auteur, phrase, liens (le site toujours écrit à côté),
	// images et vidéo (aucun lecteur tiers chargé, D-C3), ce que la création cherche (« Proposer
	// mon aide » mène au sujet lié, décidé le 29/11), les avancées racontées dans le sujet, et sur
	// le côté : en bref, autres liens, l'auteur ou ses outils.
	import { t, locale } from '$lib/i18n'
	import { thumb } from '$lib/thumb'
	import { goto, invalidateAll } from '$app/navigation'
	import { X, ChevronLeft, ChevronRight } from 'lucide-svelte'
	import { openReport } from '$lib/report'
	import { siteOf, ago } from '$lib/creations/fiche'
	import { STATUSES, type CreationStatus } from '$lib/creations/form'

	let { data } = $props()
	const tFn = $derived($t)
	const loc = $derived($locale)

	const f = $derived(data.fiche as Record<string, any>)
	const author = $derived((f.author ?? {}) as { username?: string; avatar?: string | null })
	const threadHref = $derived(f.thread_id ? `/forum/sujet/${encodeURIComponent(f.thread_id)}` : null)
	const extras = $derived(Object.values((f.extra ?? {}) as Record<string, { name: string; values: string[] }>).filter(e => e?.values?.length))
	const shots = $derived(((f.screenshots ?? []) as string[]).filter(Boolean))
	const links = $derived(((f.links ?? []) as { name: string; url: string }[]).filter(l => l?.url))
	const seeking = $derived([...((f.needs ?? []) as string[]), ...(f.need_other ? [f.need_other as string] : [])])

	// svelte-ignore state_referenced_locally
	let status = $state<CreationStatus>(f.status)
	let busy = $state(false)
	let notice = $state('')
	let lightbox = $state<number | null>(null)
	let lightboxEl = $state<HTMLDialogElement | null>(null)
	let confirmEl = $state<HTMLDialogElement | null>(null)

	const initial = (name = '') => (name.trim()[0] ?? '?').toUpperCase()
	const hue = (name = '') => [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)

	function openShot(i: number) { lightbox = i; lightboxEl?.showModal() }
	function moveShot(d: number) { if (lightbox !== null) lightbox = (lightbox + d + shots.length) % shots.length }

	const auth = () => ({ Authorization: `Bearer ${data.token ?? ''}` })
	async function changeStatus(next: CreationStatus) {
		busy = true; notice = ''
		try {
			const res = await fetch(`/api/v1/creations/${f.id}/status`, { method: 'POST', headers: { ...auth(), 'Content-Type': 'application/json' }, body: JSON.stringify({ status: next }) })
			const json = await res.json().catch(() => ({}))
			if (!res.ok) { notice = tFn('cre.f.error'); status = f.status; return }
			status = json.status
			notice = tFn(json.advanced ? 'cre.f.status_advanced' : 'cre.f.status_saved')
		} catch { notice = tFn('cre.f.error'); status = f.status } finally { busy = false }
	}
	async function publish() {
		busy = true; notice = ''
		try {
			const res = await fetch(`/api/v1/creations/${f.id}/publish`, { method: 'POST', headers: auth() })
			const json = await res.json().catch(() => ({}))
			if (res.ok || res.status === 202) { await invalidateAll(); return }
			const key = `cre.err.${json.code}`
			notice = tFn(key) === key ? tFn('cre.f.error') : tFn(key)
		} catch { notice = tFn('cre.f.error') } finally { busy = false }
	}
	async function remove() {
		busy = true
		try {
			const res = await fetch(`/api/v1/creations/${f.id}`, { method: 'DELETE', headers: auth() })
			if (res.ok) { confirmEl?.close(); await goto('/creations/mine'); return }
			const json = await res.json().catch(() => ({}))
			const key = `cre.err.${json.code}`
			notice = tFn(key) === key ? tFn('cre.f.error') : tFn(key)
			confirmEl?.close()
		} catch { notice = tFn('cre.f.error'); confirmEl?.close() } finally { busy = false }
	}
</script>

<svelte:head>
	<title>{f.title}</title>
	{#if f.pitch}<meta name="description" content={f.pitch} />{/if}
	{#if f.cover_url}<meta property="og:image" content={f.cover_url} />{/if}
</svelte:head>

<div class="fc">
	<div class="fc-fil"><a href="/creations">{tFn('cre.f.crumb')}</a> › <a href="/creations?type={encodeURIComponent(f.type_key)}">{f.type_label}</a></div>

	{#if data.isAuthor && f.state === 'draft'}
		<div class="fc-bandeau fc-brouillon" role="status">
			<p><b>{tFn('cre.f.draft')}</b> {tFn('cre.f.draft_help')}</p>
			<div class="fc-act"><a class="fc-btn" href="/creations/edit/{encodeURIComponent(f.id)}">{tFn('cre.f.continue')}</a><button type="button" class="fc-btn fc-btn-p" onclick={publish} disabled={busy}>{tFn('cre.f.publish')}</button></div>
		</div>
	{:else if data.isAuthor && f.state === 'held'}
		<div class="fc-bandeau fc-relecture" role="status"><p><b>{tFn('cre.f.held')}</b> {tFn('cre.f.held_help')}</p></div>
	{:else if data.isAuthor && f.state === 'removed'}
		<div class="fc-bandeau fc-relecture" role="status"><p><b>{tFn('cre.f.removed')}</b> {f.removed_category ? tFn(`report.cat_${f.removed_category}`) : ''}{f.removed_reason ? ` : « ${f.removed_reason} »` : ''}</p></div>
	{/if}
	{#if notice}<p class="fc-notice" role="status">{notice}</p>{/if}

	<article>
		<div class="fc-couv" class:fc-couv-sans={!f.cover_url}>
			{#if f.cover_url}<img src={thumb(f.cover_url, 1200)} alt="" />{:else}<span class="fc-vide" aria-hidden="true"></span>{/if}
			<span class="fc-etat fc-{status}">{tFn(`cre.status.${status}`)}</span>
			{#if f.featured_at}<span class="fc-une">{tFn('cre.f.featured')}</span>{/if}
		</div>
		<div class="fc-tete">
			<h1>{f.title}</h1>
			<div class="fc-par">
				{#if author.avatar}<img class="fc-av" src={thumb(author.avatar, 30)} alt="" />{:else}<span class="fc-av" style="--h:{hue(author.username)}" aria-hidden="true">{initial(author.username)}</span>{/if}
				<span><a href="/users/{encodeURIComponent(author.username ?? '')}">{author.username}</a>{#if f.studio}, {f.studio}{/if}</span>
			</div>
			{#if f.pitch}<p class="fc-phrase">{f.pitch}</p>{/if}
			{#if f.steam_url || f.try_url || f.channel_url}
				<div class="fc-liens">
					{#if f.steam_url}<a class="fc-btn fc-btn-p" href={f.steam_url} rel="nofollow ugc noopener" target="_blank">{tFn('cre.f.steam')}</a>{/if}
					{#if f.try_url}<a class="fc-btn" href={f.try_url} rel="nofollow ugc noopener" target="_blank">{tFn('cre.f.try')} <small>{siteOf(f.try_url)}</small></a>{/if}
					{#if f.channel_url}<a class="fc-btn" href={f.channel_url} rel="nofollow ugc noopener" target="_blank">{tFn('cre.f.channel')} <small>{siteOf(f.channel_url)}</small></a>{/if}
				</div>
				<p class="fc-confiance">{tFn('cre.f.trust')}</p>
			{/if}
		</div>

		<div class="fc-corps">
			<div>
				{#if shots.length || f.video_url}
					<section class="fc-bloc">
						<h2>{tFn('cre.f.images')}</h2>
						{#if shots.length}
							<div class="fc-galerie">
								{#each shots as url, i (url)}
									<button type="button" onclick={() => openShot(i)} aria-label={tFn('cre.f.zoom', { n: String(i + 1) })}><img src={thumb(url, 320)} alt="" loading="lazy" /></button>
								{/each}
							</div>
						{/if}
						{#if f.video_url}
							<a class="fc-video" href={f.video_url} rel="nofollow ugc noopener" target="_blank">
								<span class="fc-vig">{#if f.cover_url}<img src={thumb(f.cover_url, 360)} alt="" loading="lazy" />{/if}<i aria-hidden="true"></i></span>
								<span><b>{tFn('cre.f.video', { site: siteOf(f.video_url) })}</b><small>{siteOf(f.video_url)}</small><small>{tFn('cre.f.video_help')}</small></span>
							</a>
						{/if}
					</section>
				{/if}

				{#if seeking.length}
					<section class="fc-bloc">
						<h2>{tFn('cre.f.seeking', { title: f.title })}</h2>
						<div class="fc-puces">{#each seeking as n, i (i)}<span>{n}</span>{/each}</div>
						{#if f.terms}<p class="fc-conditions"><b>{tFn('cre.f.terms')}</b> {tFn(`cre.terms.${f.terms}`)}</p>{/if}
						{#if threadHref}<a class="fc-btn" href={threadHref}>{tFn('cre.f.help')}</a>{/if}
					</section>
				{/if}

				{#if threadHref}
					<section class="fc-bloc">
						<h2>{tFn('cre.f.advances')}</h2>
						{#if data.advances.length}
							<ol class="fc-avancees">
								{#each data.advances as a, i (i)}<li><p>{a.excerpt}</p><small>{author.username}, {ago(a.created_at, loc)}</small></li>{/each}
							</ol>
						{:else}
							<p class="fc-vide-txt">{tFn(data.isAuthor ? 'cre.f.no_advance_author' : 'cre.f.no_advance')}</p>
						{/if}
						<a class="fc-btn" href={threadHref}>{tFn('cre.f.open_thread')} <small>{tFn(data.replies === 1 ? 'cre.f.replies_one' : 'cre.f.replies_n', { n: String(data.replies) })}</small></a>
					</section>
				{/if}
			</div>

			<aside>
				<section class="fc-bloc">
					<h2>{tFn('cre.f.brief')}</h2>
					<dl class="fc-bref">
						<dt>{tFn('cre.f.type')}</dt><dd>{f.type_label}</dd>
						{#if f.tool}<dt>{tFn('cre.f.tool')}</dt><dd>{f.tool}</dd>{/if}
						{#each extras as e (e.name)}<dt>{e.name}</dt><dd>{e.values.join(', ')}</dd>{/each}
						<dt>{tFn('cre.f.status')}</dt><dd>{tFn(`cre.status.${status}`)}</dd>
						{#if f.advanced_at}<dt>{tFn('cre.f.advanced')}</dt><dd>{ago(f.advanced_at, loc)}</dd>{/if}
					</dl>
				</section>

				{#if links.length}
					<section class="fc-bloc">
						<h2>{tFn('cre.f.links')}</h2>
						<ul class="fc-autres">{#each links as l, i (i)}<li><a href={l.url} rel="nofollow ugc noopener" target="_blank">{l.name}<small>{siteOf(l.url)}</small></a></li>{/each}</ul>
					</section>
				{/if}

				{#if data.isAuthor && f.state === 'published'}
					<section class="fc-bloc fc-outils">
						<h2>{tFn('cre.f.yours')}</h2>
						<a class="fc-btn" href="/creations/edit/{encodeURIComponent(f.id)}">{tFn('cre.f.edit')}</a>
						<label for="fc-etat">{tFn('cre.s1.status')}</label>
						<select id="fc-etat" bind:value={status} disabled={busy} onchange={() => changeStatus(status)}>
							{#each STATUSES as st (st)}<option value={st}>{tFn(`cre.status.${st}`)}</option>{/each}
						</select>
						<button type="button" class="fc-btn fc-danger" onclick={() => confirmEl?.showModal()}>{tFn('cre.f.delete')}</button>
					</section>
				{:else if !data.isAuthor}
					<section class="fc-bloc fc-auteur">
						<h2>{tFn('cre.f.author')}</h2>
						<div class="fc-qui">
							{#if author.avatar}<img class="fc-av fc-av-l" src={thumb(author.avatar, 40)} alt="" />{:else}<span class="fc-av fc-av-l" style="--h:{hue(author.username)}" aria-hidden="true">{initial(author.username)}</span>{/if}
							<span><b>{author.username}</b><small>{tFn(data.authorPublished === 1 ? 'cre.f.author_one' : 'cre.f.author_n', { n: String(data.authorPublished) })}</small></span>
						</div>
						{#each data.others as o (o.slug)}
							<a class="fc-mini" href="/creations/{encodeURIComponent(o.slug)}">
								{#if o.cover_url}<img src={thumb(o.cover_url, 64)} alt="" loading="lazy" />{:else}<span class="fc-mini-vide" aria-hidden="true"></span>{/if}
								<span><b>{o.title}</b><small>{o.type_label}</small></span>
							</a>
						{/each}
					</section>
					{#if f.thread_id && data.token}
						<p><button type="button" class="fc-signaler" onclick={() => openReport({ type: 'thread', id: f.thread_id, label: tFn('cre.f.report_label', { title: f.title }) })}>{tFn('cre.f.report')}</button></p>
					{/if}
				{/if}
			</aside>
		</div>
	</article>
</div>

<dialog class="fc-lb" bind:this={lightboxEl} onclose={() => (lightbox = null)} aria-label={tFn('cre.f.images')}>
	{#if lightbox !== null && shots[lightbox]}
		<img src={shots[lightbox]} alt="" />
		<button type="button" class="fc-lb-x" onclick={() => lightboxEl?.close()} aria-label={tFn('cre.f.close')}><X size={20} /></button>
		{#if shots.length > 1}
			<button type="button" class="fc-lb-p" onclick={() => moveShot(-1)} aria-label={tFn('cre.f.prev')}><ChevronLeft size={22} /></button>
			<button type="button" class="fc-lb-n" onclick={() => moveShot(1)} aria-label={tFn('cre.f.next')}><ChevronRight size={22} /></button>
		{/if}
	{/if}
</dialog>

<dialog class="fc-confirm" bind:this={confirmEl} aria-labelledby="fc-confirm-h">
	<h2 id="fc-confirm-h">{tFn('cre.f.delete_title')}</h2>
	<p>{tFn('cre.f.delete_help')}</p>
	<div class="fc-act"><button type="button" class="fc-btn" onclick={() => confirmEl?.close()}>{tFn('cre.f.cancel')}</button><button type="button" class="fc-btn fc-btn-danger" onclick={remove} disabled={busy}>{tFn('cre.f.delete_confirm')}</button></div>
</dialog>

<style>
	.fc { flex: 1 0 auto; width: 100%; max-width: 1100px; margin: 0 auto; padding: 20px 16px 48px; box-sizing: border-box; color: var(--nx-text); container-type: inline-size; }
	.fc-fil { font-size: 14px; color: var(--nx-text-muted); margin: 0 0 12px; }
	.fc-fil a { color: inherit; text-decoration: none; }
	.fc-fil a:hover { color: var(--nx-header-accent); }
	.fc-bandeau { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 16px; padding: 12px 16px; margin-bottom: 14px; border: 1px solid var(--nx-border); background: var(--nx-surface); }
	.fc-bandeau p { margin: 0; }
	.fc-brouillon { background: var(--nx-header-accent-soft, var(--nx-surface)); }
	.fc-relecture { background: color-mix(in oklab, var(--nx-warn, #b58a2e) 14%, var(--nx-surface)); }
	.fc-act { display: flex; flex-wrap: wrap; gap: 8px; }
	.fc-notice { margin: 0 0 14px; padding: 10px 12px; border: 1px solid var(--nx-border); background: var(--nx-surface); }

	.fc-couv { position: relative; aspect-ratio: 16 / 7; background: color-mix(in oklab, var(--nx-text) 12%, var(--nx-surface)); overflow: hidden;
		clip-path: polygon(0 0, calc(100% - var(--nx-coupe, 0px)) 0, 100% var(--nx-coupe, 0px), 100% 100%, 0 100%); }
	.fc-couv img { width: 100%; height: 100%; object-fit: cover; display: block; }
	/* Sans image (un pack de sons, une musique) : un bandeau fin qui porte le statut, pas un grand vide. */
	.fc-couv-sans { aspect-ratio: auto; height: 56px; }
	.fc-vide { position: absolute; inset: 0; background: repeating-linear-gradient(135deg, transparent 0 14px, color-mix(in oklab, var(--nx-text) 6%, transparent) 14px 28px); }
	.fc-etat { position: absolute; top: 14px; left: 14px; font-size: 13px; font-weight: 700; padding: 4px 10px; border-radius: 999px; background: #fff; color: #171a21; }
	.fc-une { position: absolute; top: 14px; right: calc(14px + var(--nx-coupe, 0px)); font-size: 13px; font-weight: 700; padding: 4px 10px; border-radius: 999px; background: var(--nx-header-accent); color: var(--nx-on-accent, #fff); }
	.fc-demo { background: #e3f3ea; color: #0f5a37; }
	.fc-released { background: #e7eefb; color: #1846a8; }
	.fc-dev { background: #fbf1dc; color: #6e4800; }
	.fc-tete { background: var(--nx-surface); border: 1px solid var(--nx-border); border-top: 0; padding: 20px 24px 22px; }
	.fc-tete h1 { margin: 0; font-size: clamp(28px, 4.2cqi, 36px); line-height: 1.1; letter-spacing: -.025em; font-weight: 800; overflow-wrap: anywhere; }
	.fc-par { display: flex; align-items: center; gap: 10px; margin: 10px 0 12px; color: var(--nx-text-muted); font-size: 15px; }
	.fc-par a { font-weight: 700; color: var(--nx-text); text-decoration: none; }
	.fc-par a:hover { color: var(--nx-header-accent); }
	.fc-av { width: 30px; height: 30px; flex: none; border-radius: 50%; object-fit: cover; display: grid; place-items: center; background: oklch(48% .07 var(--h, 150)); color: #fff; font-weight: 700; font-size: 13px; }
	.fc-av-l { width: 40px; height: 40px; font-size: 15px; }
	.fc-phrase { margin: 0; font-size: 19px; line-height: 1.5; max-width: 62ch; overflow-wrap: anywhere; }
	.fc-liens { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 18px; }
	.fc-confiance { margin: 10px 0 0; font-size: 13.5px; color: var(--nx-text-faint, var(--nx-text-muted)); }

	.fc-btn { display: inline-flex; align-items: center; gap: 8px; min-height: 42px; padding: 0 16px; border: 1px solid var(--nx-border); border-radius: var(--nx-r-controle, 0); background: var(--nx-surface); color: var(--nx-text); font: 700 15px var(--nx-font, inherit); text-decoration: none; cursor: pointer; }
	.fc-btn:hover:not(:disabled) { border-color: var(--nx-text-muted); }
	.fc-btn small { font-weight: 500; color: var(--nx-text-faint, var(--nx-text-muted)); font-size: 13px; }
	.fc-btn-p { background: var(--nx-header-accent); border-color: var(--nx-header-accent); color: var(--nx-on-accent, #fff); }
	.fc-btn-p:hover:not(:disabled) { background: var(--nx-header-accent-strong, var(--nx-header-accent)); border-color: var(--nx-header-accent-strong, var(--nx-header-accent)); }
	.fc-btn:disabled { opacity: .55; cursor: not-allowed; }
	.fc-btn:focus-visible { outline: 2px solid var(--nx-header-accent); outline-offset: 2px; }
	.fc-danger { color: var(--nx-bad, #b42318); justify-content: center; }
	.fc-btn-danger { background: var(--nx-bad, #b42318); border-color: var(--nx-bad, #b42318); color: #fff; }

	.fc-corps { display: grid; grid-template-columns: minmax(0, 1fr) 260px; gap: 16px; margin-top: 16px; align-items: start; }
	@container (max-width: 700px) { .fc-corps { grid-template-columns: minmax(0, 1fr); } }
	.fc-bloc { background: var(--nx-surface); border: 1px solid var(--nx-border); padding: 18px 20px; margin-bottom: 16px; }
	.fc-bloc h2 { margin: 0 0 12px; font-size: 19px; letter-spacing: -.01em; font-weight: 750; }
	.fc-galerie { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
	@container (max-width: 520px) { .fc-galerie { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
	.fc-galerie button { padding: 0; border: 0; background: #111; cursor: zoom-in; aspect-ratio: 16 / 10; overflow: hidden; }
	.fc-galerie img { width: 100%; height: 100%; object-fit: cover; display: block; }
	.fc-galerie button:focus-visible { outline: 2px solid var(--nx-header-accent); outline-offset: 2px; }
	.fc-video { display: grid; grid-template-columns: 180px minmax(0, 1fr); gap: 14px; align-items: center; margin-top: 12px; padding: 10px; border: 1px solid var(--nx-border); color: var(--nx-text); text-decoration: none; }
	@container (max-width: 520px) { .fc-video { grid-template-columns: 120px minmax(0, 1fr); } }
	.fc-video:hover { border-color: var(--nx-text-muted); }
	.fc-vig { position: relative; aspect-ratio: 16 / 9; background: #111; overflow: hidden; }
	.fc-vig img { width: 100%; height: 100%; object-fit: cover; opacity: .85; display: block; }
	.fc-vig i { position: absolute; inset: 0; display: grid; place-items: center; }
	.fc-vig i::before { content: ''; border-left: 16px solid #fff; border-top: 10px solid transparent; border-bottom: 10px solid transparent; filter: drop-shadow(0 1px 3px rgba(0, 0, 0, .6)); }
	.fc-video b { display: block; }
	.fc-video small { display: block; color: var(--nx-text-faint, var(--nx-text-muted)); font-size: 13.5px; }
	.fc-puces { display: flex; flex-wrap: wrap; gap: 8px; }
	.fc-puces span { padding: 5px 12px; border: 1px solid var(--nx-border); border-radius: 999px; font-size: 14px; font-weight: 600; background: var(--nx-bg, var(--nx-surface)); }
	.fc-conditions { margin: 12px 0 14px; padding: 10px 12px; background: color-mix(in oklab, var(--nx-warn, #b58a2e) 14%, var(--nx-surface)); font-size: 14.5px; }
	.fc-conditions b { color: color-mix(in oklab, var(--nx-warn, #b58a2e) 80%, var(--nx-text)); }
	.fc-bloc > .fc-btn { margin-top: 14px; }
	.fc-avancees { list-style: none; margin: 0; padding: 0; }
	.fc-avancees li { padding: 10px 0; border-top: 1px solid var(--nx-border); }
	.fc-avancees li:first-child { border-top: 0; padding-top: 0; }
	.fc-avancees p { margin: 0; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
	.fc-avancees small, .fc-vide-txt { color: var(--nx-text-faint, var(--nx-text-muted)); font-size: 13px; }
	.fc-vide-txt { font-size: 14.5px; margin: 0; }
	.fc-bref { margin: 0; display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 7px 12px; font-size: 14.5px; }
	.fc-bref dt { color: var(--nx-text-muted); }
	.fc-bref dd { margin: 0; font-weight: 600; overflow-wrap: anywhere; }
	.fc-autres { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
	.fc-autres a { display: block; color: var(--nx-text); text-decoration: none; font-weight: 600; font-size: 14.5px; padding: 8px 10px; border: 1px solid var(--nx-border); overflow-wrap: anywhere; }
	.fc-autres a small { display: block; color: var(--nx-text-faint, var(--nx-text-muted)); font-weight: 500; font-size: 13px; }
	.fc-autres a:hover { border-color: var(--nx-text-muted); }
	.fc-qui { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; }
	.fc-qui small { display: block; color: var(--nx-text-faint, var(--nx-text-muted)); font-size: 13px; }
	.fc-mini { display: grid; grid-template-columns: 64px minmax(0, 1fr); gap: 10px; align-items: center; color: var(--nx-text); text-decoration: none; margin-top: 8px; }
	.fc-mini img, .fc-mini-vide { width: 64px; height: 40px; object-fit: cover; display: block; background: color-mix(in oklab, var(--nx-text) 10%, var(--nx-surface)); }
	.fc-mini b { display: block; font-size: 14.5px; }
	.fc-mini small { color: var(--nx-text-faint, var(--nx-text-muted)); font-size: 13px; }
	.fc-outils { display: grid; gap: 8px; }
	.fc-outils h2 { margin-bottom: 4px; }
	.fc-outils .fc-btn { justify-content: center; }
	.fc-outils label { font-size: 13.5px; color: var(--nx-text-muted); }
	.fc-outils select { width: 100%; padding: 9px 10px; border: 1px solid var(--nx-border); border-radius: var(--nx-r-controle, 0); background: var(--nx-bg, var(--nx-surface)); color: var(--nx-text); font: inherit; }
	.fc-signaler { background: none; border: 0; padding: 0; color: var(--nx-text-faint, var(--nx-text-muted)); font: 14px var(--nx-font, inherit); text-decoration: underline; cursor: pointer; }

	.fc-lb { margin: auto; padding: 0; border: 0; background: transparent; max-width: min(1200px, 94vw); max-height: 92dvh; overflow: visible; }
	.fc-lb::backdrop { background: rgb(8 10 14 / .86); }
	.fc-lb img { max-width: min(1200px, 94vw); max-height: 88dvh; object-fit: contain; display: block; }
	.fc-lb button { position: absolute; width: 42px; height: 42px; display: grid; place-items: center; border: 0; border-radius: 50%; background: rgb(0 0 0 / .6); color: #fff; cursor: pointer; }
	.fc-lb-x { top: -8px; right: -8px; }
	.fc-lb-p { left: 8px; top: 50%; transform: translateY(-50%); }
	.fc-lb-n { right: 8px; top: 50%; transform: translateY(-50%); }
	.fc-confirm { margin: auto; width: min(440px, calc(100vw - 32px)); border: 1px solid var(--nx-border); background: var(--nx-surface); color: var(--nx-text); padding: 24px; }
	.fc-confirm::backdrop { background: rgb(10 14 22 / .5); }
	.fc-confirm h2 { margin: 0 0 8px; font-size: 20px; font-weight: 700; }
	.fc-confirm p { margin: 0 0 18px; color: var(--nx-text-muted); }
</style>
