<script lang="ts">
	// Les fiches, pour l'équipe (lot C4b) : publiées ou retirées. Choisir la création de la
	// semaine (une seule à la fois), retirer une fiche avec un motif de la liste fermée des
	// signalements (précision facultative, confirmation), la remettre en ligne en un clic.
	// L'auteur est prévenu ; chaque décision est inscrite au journal.
	import { t } from '$lib/i18n'
	import { thumb } from '$lib/thumb'
	import { invalidateAll } from '$app/navigation'
	import { Star } from 'lucide-svelte'

	let { data } = $props()
	const tFn = $derived($t)
	type Item = Record<string, any>
	const items = $derived(data.items as Item[])
	const CATEGORIES = ['spam', 'harassment', 'hate', 'illegal', 'other'] as const

	let busy = $state(false)
	let msg = $state<{ ok: boolean; text: string } | null>(null)
	let removing = $state<Item | null>(null)
	let category = $state<string>('')
	let note = $state('')
	let dialogEl = $state<HTMLDialogElement | null>(null)

	const auth = () => ({ Authorization: `Bearer ${data.token ?? ''}`, 'Content-Type': 'application/json' })
	function errText(code?: string) {
		const key = `cre.m.err.${code}`
		return tFn(key) === key ? tFn('cre.m.err.UNKNOWN') : tFn(key)
	}
	async function act(c: Item, path: 'remove' | 'restore' | 'feature', body: Record<string, unknown> = {}, okKey: string) {
		busy = true; msg = null
		try {
			const res = await fetch(`/api/v1/admin/creations/${c.id}/${path}`, { method: 'POST', headers: auth(), body: JSON.stringify(body) })
			const json = await res.json().catch(() => ({}))
			if (!res.ok) { msg = { ok: false, text: errText(json.code) }; return false }
			msg = { ok: true, text: tFn(okKey, { title: c.title }) }
			await invalidateAll()
			return true
		} catch { msg = { ok: false, text: errText() }; return false } finally { busy = false }
	}
	function askRemove(c: Item) { removing = c; category = ''; note = ''; dialogEl?.showModal() }
	async function confirmRemove() {
		if (!removing || !category) return
		if (await act(removing, 'remove', { category, note }, 'cre.m.removed')) dialogEl?.close()
	}
	const date = (iso?: string) => (iso ? new Date(iso).toLocaleDateString() : '')
</script>

<svelte:head><title>{tFn('cre.m.title')}</title></svelte:head>

<div class="cm">
	<header class="cm-tete">
		<div><h1>{tFn('cre.m.title')}</h1><p>{tFn('cre.m.intro')}</p></div>
		<a class="cm-btn" href="/admin/creations">{tFn('cre.m.settings')}</a>
	</header>

	<nav class="cm-onglets" aria-label={tFn('cre.m.title')}>
		<a href="/admin/creations/fiches" aria-current={data.state === 'published' ? 'page' : undefined}>{tFn('cre.m.published')}</a>
		<a href="/admin/creations/fiches?state=removed" aria-current={data.state === 'removed' ? 'page' : undefined}>{tFn('cre.m.removed_tab')}</a>
	</nav>

	{#if msg}<p class="cm-msg" class:cm-bad={!msg.ok} role="status">{msg.text}</p>{/if}

	{#if data.failed}
		<p class="cm-msg cm-bad" role="alert">{tFn('cre.m.load_failed')}</p>
	{:else if !items.length}
		<p class="cm-vide">{tFn(data.state === 'removed' ? 'cre.m.none_removed' : 'cre.m.none_published')}</p>
	{:else}
		<ul class="cm-liste">
			{#each items as c (c.id)}
				<li class="cm-ligne">
					{#if c.cover_url}<img src={thumb(c.cover_url, 96)} alt="" loading="lazy" />{:else}<span class="cm-vig" aria-hidden="true"></span>{/if}
					<div class="cm-txt">
						<a href="/creations/{encodeURIComponent(c.slug)}"><b>{c.title}</b></a>
						<small>{c.author?.username}, {c.type_label}, {date(c.published_at ?? c.updated_at)}</small>
						{#if c.featured_at}<span class="cm-une"><Star size={13} aria-hidden="true" />{tFn('cre.m.featured')}</span>{/if}
						{#if c.state === 'removed'}<small class="cm-motif">{tFn(`report.cat_${c.removed_category}`)}{c.removed_reason ? ` : « ${c.removed_reason} »` : ''}</small>{/if}
					</div>
					<div class="cm-act">
						{#if c.state === 'published'}
							{#if c.featured_at}
								<button type="button" class="cm-btn" disabled={busy} onclick={() => act(c, 'feature', { on: false }, 'cre.m.unfeatured')}>{tFn('cre.m.unfeature')}</button>
							{:else}
								<button type="button" class="cm-btn" disabled={busy} onclick={() => act(c, 'feature', { on: true }, 'cre.m.featured_now')}>{tFn('cre.m.feature')}</button>
							{/if}
							<button type="button" class="cm-btn cm-danger" disabled={busy} onclick={() => askRemove(c)}>{tFn('cre.m.remove')}</button>
						{:else}
							<button type="button" class="cm-btn" disabled={busy} onclick={() => act(c, 'restore', {}, 'cre.m.restored')}>{tFn('cre.m.restore')}</button>
						{/if}
					</div>
				</li>
			{/each}
		</ul>
	{/if}
</div>

<dialog class="cm-dialog" bind:this={dialogEl} aria-labelledby="cm-dialog-h" onclose={() => (removing = null)}>
	{#if removing}
		<h2 id="cm-dialog-h">{tFn('cre.m.remove_title', { title: removing.title })}</h2>
		<p>{tFn('cre.m.remove_help')}</p>
		<fieldset class="cm-cats">
			<legend>{tFn('cre.m.reason')}</legend>
			{#each CATEGORIES as cat (cat)}
				<label><input type="radio" name="cm-cat" value={cat} bind:group={category} /><span><b>{tFn(`report.cat_${cat}`)}</b><small>{tFn(`report.cat_${cat}_desc`)}</small></span></label>
			{/each}
		</fieldset>
		<label class="cm-note">{tFn('cre.m.note')}<input type="text" bind:value={note} maxlength="200" /></label>
		<div class="cm-dialog-act">
			<button type="button" class="cm-btn" onclick={() => dialogEl?.close()}>{tFn('cre.m.cancel')}</button>
			<button type="button" class="cm-btn cm-btn-danger" disabled={busy || !category} onclick={confirmRemove}>{tFn('cre.m.remove_confirm')}</button>
		</div>
	{/if}
</dialog>

<style>
	.cm { max-width: 980px; margin: 0 auto; padding: 24px 16px 64px; color: var(--nx-text); }
	.cm-tete { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px 24px; flex-wrap: wrap; margin-bottom: 14px; }
	.cm-tete h1 { margin: 0; font-size: 28px; font-weight: 800; letter-spacing: -.02em; }
	.cm-tete p { margin: 6px 0 0; color: var(--nx-text-muted); max-width: 70ch; }
	.cm-onglets { display: flex; gap: 4px; border-bottom: 1px solid var(--nx-border); margin-bottom: 14px; }
	.cm-onglets a { padding: 9px 14px; color: var(--nx-text-muted); text-decoration: none; font-weight: 600; border-bottom: 2px solid transparent; margin-bottom: -1px; }
	.cm-onglets a[aria-current='page'] { color: var(--nx-text); border-bottom-color: var(--nx-header-accent); }
	.cm-liste { list-style: none; margin: 0; padding: 0; background: var(--nx-surface); border: 1px solid var(--nx-border); }
	.cm-ligne { display: grid; grid-template-columns: 72px minmax(0, 1fr) auto; gap: 14px; align-items: center; padding: 12px 14px; border-top: 1px solid var(--nx-border); }
	.cm-ligne:first-child { border-top: 0; }
	.cm-ligne img, .cm-vig { width: 72px; height: 45px; object-fit: cover; display: block; background: color-mix(in oklab, var(--nx-text) 10%, var(--nx-surface)); }
	.cm-txt { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
	.cm-txt a { color: var(--nx-text); text-decoration: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.cm-txt a:hover { color: var(--nx-header-accent); }
	.cm-txt small { color: var(--nx-text-muted); font-size: 13.5px; }
	.cm-motif { color: var(--nx-bad, #b42318) !important; }
	.cm-une { display: inline-flex; align-items: center; gap: 4px; font-size: 13px; font-weight: 700; color: var(--nx-header-accent); }
	.cm-act { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
	.cm-btn { display: inline-flex; align-items: center; min-height: 36px; padding: 0 12px; border: 1px solid var(--nx-border); border-radius: var(--nx-r-controle, 0); background: var(--nx-surface); color: var(--nx-text); font: 600 14px var(--nx-font, inherit); text-decoration: none; cursor: pointer; }
	.cm-btn:hover:not(:disabled) { border-color: var(--nx-text-muted); }
	.cm-btn:disabled { opacity: .5; cursor: not-allowed; }
	.cm-btn:focus-visible { outline: 2px solid var(--nx-header-accent); outline-offset: 2px; }
	.cm-danger { color: var(--nx-bad, #b42318); }
	.cm-btn-danger { background: var(--nx-bad, #b42318); border-color: var(--nx-bad, #b42318); color: #fff; }
	.cm-msg { margin: 0 0 12px; padding: 10px 12px; border: 1px solid var(--nx-border); background: var(--nx-surface); }
	.cm-bad { color: var(--nx-bad, #b42318); }
	.cm-vide { color: var(--nx-text-muted); }
	.cm-dialog { margin: auto; width: min(520px, calc(100vw - 32px)); border: 1px solid var(--nx-border); background: var(--nx-surface); color: var(--nx-text); padding: 22px; }
	.cm-dialog::backdrop { background: rgb(10 14 22 / .5); }
	.cm-dialog h2 { margin: 0 0 6px; font-size: 20px; font-weight: 700; }
	.cm-dialog > p { margin: 0 0 14px; color: var(--nx-text-muted); }
	.cm-cats { border: 0; margin: 0 0 12px; padding: 0; display: grid; gap: 6px; }
	.cm-cats legend { font-weight: 700; margin-bottom: 6px; }
	.cm-cats label { display: flex; gap: 10px; align-items: flex-start; padding: 8px 10px; border: 1px solid var(--nx-border); cursor: pointer; }
	.cm-cats label:has(input:checked) { border-color: var(--nx-header-accent); }
	.cm-cats input { margin-top: 3px; accent-color: var(--nx-header-accent); }
	.cm-cats b { display: block; font-size: 14.5px; }
	.cm-cats small { display: block; color: var(--nx-text-muted); font-size: 13px; }
	.cm-note { display: grid; gap: 6px; font-size: 14px; font-weight: 600; margin-bottom: 16px; }
	.cm-note input { padding: 9px 10px; border: 1px solid var(--nx-border); background: var(--nx-bg, var(--nx-surface)); color: var(--nx-text); font: inherit; font-weight: 400; }
	.cm-dialog-act { display: flex; justify-content: flex-end; gap: 8px; }
	@media (max-width: 640px) { .cm-ligne { grid-template-columns: 56px minmax(0, 1fr); } .cm-act { grid-column: 1 / -1; justify-content: flex-start; } .cm-ligne img, .cm-vig { width: 56px; height: 35px; } }
</style>
