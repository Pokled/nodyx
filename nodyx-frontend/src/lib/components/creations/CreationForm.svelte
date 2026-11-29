<script lang="ts">
	// « Présenter mon projet » (lot C2b-1, maquette polygone-maquette, écran « Présenter mon
	// projet ») : 4 étapes à gauche, le formulaire au centre, l'aperçu de la carte à droite qui suit
	// chaque frappe. « Continuer » enregistre le brouillon (privé) ; la dernière étape publie. Rien
	// n'est public avant. Le cœur revérifie tout ; une erreur ramène à l'étape du champ fautif.
	import { t } from '$lib/i18n'
	import { replaceState } from '$app/navigation'
	import { thumb } from '$lib/thumb'
	import { X, Plus, ImagePlus } from 'lucide-svelte'
	import MediaPicker from '$lib/components/homepage/editor/MediaPicker.svelte'
	import CreationCard from './CreationCard.svelte'
	import { typeIcon } from '$lib/creations/icons'
	import {
		STATUSES, TERMS, MAX_SCREENSHOTS, MAX_LINKS, toPayload, guessLinkName, needsTerms, typeNeedsTool,
		fieldsFor, stepOfField, stepReady, type FormState, type PublicConfig,
	} from '$lib/creations/form'

	let { config, token, userId, initial, ficheId = null, published = false }: {
		config: PublicConfig; token: string; userId: string; initial: FormState
		ficheId?: string | null; published?: boolean
	} = $props()
	const tFn = $derived($t)

	// svelte-ignore state_referenced_locally
	let s = $state<FormState>(structuredClone(initial))
	// svelte-ignore state_referenced_locally
	let id = $state<string | null>(ficheId)
	let step = $state(1)
	let reached = $state(1)
	let saving = $state(false)
	let error = $state<{ code: string; field?: string } | null>(null)
	let done = $state<null | { kind: 'published' | 'held' | 'saved'; threadId?: string; slug?: string }>(null)
	let picker = $state<null | 'cover' | 'shot'>(null)
	let toolOther = $state(false)
	let addValue = $state<Record<string, string>>({})

	$effect.pre(() => {
		// Un outil hors des « en un clic » : la case « Un autre… » est cochée d'emblée
		if (s.tool && !config.tools.quick.some(q => q.toLowerCase() === s.tool.toLowerCase())) toolOther = true
	})

	// Le message « il manque un type ou un nom » disparaît dès que c'est corrigé
	$effect(() => { if (error?.code === 'STEP1_INCOMPLETE' && stepReady(s, 1)) error = null })

	const STEPS = [1, 2, 3, 4] as const
	const stepKey = (n: number) => `cre.step${n}`
	const needsTool = $derived(typeNeedsTool(config, s.type_key))
	const fields = $derived(fieldsFor(config, s.type_key))
	const termsRequired = $derived(needsTerms(config, s.needs))
	const previewTags = $derived([...(needsTool && s.tool ? [s.tool] : []), ...fields.flatMap(f => s.extra[f.id] ?? [])].slice(0, 6))
	const previewSeeking = $derived([...s.needs, ...(s.need_other.trim() ? [s.need_other.trim()] : [])])

	function toggle(list: string[], v: string): string[] {
		return list.includes(v) ? list.filter(x => x !== v) : [...list, v]
	}
	function setExtra(fid: string, multi: boolean, v: string) {
		const cur = s.extra[fid] ?? []
		s.extra = { ...s.extra, [fid]: multi ? toggle(cur, v) : (cur[0] === v ? [] : [v]) }
	}
	function addExtra(fid: string, multi: boolean) {
		const v = (addValue[fid] ?? '').trim()
		if (!v) return
		const cur = s.extra[fid] ?? []
		if (!cur.some(x => x.toLowerCase() === v.toLowerCase())) s.extra = { ...s.extra, [fid]: multi ? [...cur, v] : [v] }
		addValue = { ...addValue, [fid]: '' }
	}

	async function upload(file: File): Promise<string | null> {
		if (!file.type.startsWith('image/')) { error = { code: 'IMAGE_NOT_IMAGE' }; return null }
		const form = new FormData()
		form.append('name', file.name.replace(/\.[^.]+$/, '').slice(0, 60) || 'image')
		form.append('asset_type', 'image')
		form.append('file', file)
		try {
			const res = await fetch('/api/v1/assets', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form })
			const json = await res.json().catch(() => ({}))
			if (!res.ok || !json.asset?.file_path) { error = { code: 'IMAGE_UPLOAD_FAILED' }; return null }
			return '/uploads/' + String(json.asset.file_path).replace(/^\/+/, '')
		} catch { error = { code: 'IMAGE_UPLOAD_FAILED' }; return null }
	}
	async function dropOn(e: DragEvent, target: 'cover' | 'shot') {
		e.preventDefault()
		const files = [...(e.dataTransfer?.files ?? [])]
		for (const f of target === 'cover' ? files.slice(0, 1) : files) {
			if (target === 'shot' && s.screenshots.length >= MAX_SCREENSHOTS) break
			const url = await upload(f)
			if (!url) break
			if (target === 'cover') s.cover_url = url
			else s.screenshots = [...s.screenshots, url]
		}
	}
	function picked(url: string) {
		if (picker === 'cover') s.cover_url = url
		else if (picker === 'shot' && s.screenshots.length < MAX_SCREENSHOTS && !s.screenshots.includes(url)) s.screenshots = [...s.screenshots, url]
		picker = null
	}

	/** Enregistre (brouillon, ou fiche publiée), puis publie si demandé. */
	async function send(publish: boolean): Promise<boolean> {
		error = null
		saving = true
		try {
			const body = JSON.stringify(toPayload(s, config))
			const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
			const res = await fetch(id ? `/api/v1/creations/${id}` : '/api/v1/creations', { method: id ? 'PATCH' : 'POST', headers, body })
			const json = await res.json().catch(() => ({}))
			if (res.status === 202) { done = { kind: 'held' }; return true }
			if (!res.ok) return fail(json)
			if (!id && json.creation?.id) {
				id = json.creation.id
				// Le brouillon existe : l'adresse devient la sienne, sans recharger. Un rechargement le
				// reprend au lieu d'ouvrir un formulaire vide (qui créerait un second brouillon).
				try { replaceState(`/creations/edit/${encodeURIComponent(id!)}`, {}) } catch { /* routeur pas prêt : sans gravité */ }
			}
			if (published) { done = { kind: 'saved', slug: json.creation?.slug }; return true }
			if (!publish) return true
			const pub = await fetch(`/api/v1/creations/${id}/publish`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
			const pj = await pub.json().catch(() => ({}))
			if (pub.status === 202) { done = { kind: 'held' }; return true }
			if (!pub.ok) return fail(pj)
			done = { kind: 'published', threadId: pj.creation?.thread_id, slug: pj.creation?.slug }
			return true
		} catch {
			error = { code: 'NETWORK' }
			return false
		} finally {
			saving = false
		}
	}
	function fail(json: { code?: string; field?: string }): false {
		error = { code: json.code ?? 'UNKNOWN', field: json.field }
		if (json.field) step = stepOfField(json.field)
		return false
	}
	const errorText = $derived.by(() => {
		if (!error) return ''
		const key = `cre.err.${error.code}`
		const txt = tFn(key)
		return txt === key ? tFn('cre.err.UNKNOWN') : txt
	})

	async function next() {
		if (!stepReady(s, step)) { error = { code: 'STEP1_INCOMPLETE' }; return }
		if (step < 4) {
			if (published) { step++; reached = Math.max(reached, step); error = null; return }
			if (await send(false)) { step++; reached = Math.max(reached, step) }
			return
		}
		await send(!published)
	}
	function goTo(n: number) {
		if (n <= reached || stepReady(s, 1)) { step = n; reached = Math.max(reached, n); error = null }
	}
</script>

{#if done}
	<div class="pf-done" role="status">
		<h2>{tFn(`cre.done.${done.kind}`)}</h2>
		<p>{tFn(`cre.done.${done.kind}_help`)}</p>
		<div class="pf-done-act">
			{#if done.slug}<a class="pf-btn pf-btn-p" href="/creations/{encodeURIComponent(done.slug)}">{tFn('cre.done.open_fiche')}</a>{/if}
			{#if done.threadId}<a class="pf-btn" href="/forum/sujet/{encodeURIComponent(done.threadId)}">{tFn('cre.done.open_thread')}</a>{/if}
		</div>
	</div>
{:else}
<div class="pf-c">
<div class="pf">
	<ol class="pf-steps">
		{#each STEPS as n (n)}
			<li><button type="button" aria-current={step === n ? 'step' : undefined} class:fait={n < reached && n !== step} onclick={() => goTo(n)}><i>{n}</i>{tFn(stepKey(n))}</button></li>
		{/each}
	</ol>

	<div class="pf-form">
		{#if step === 1}
			<h2>{tFn('cre.step1')}</h2>
			<p class="pf-intro">{tFn('cre.s1.intro')}</p>
			<div class="pf-champ">
				<span class="pf-lb" id="pf-type-l">{tFn('cre.s1.type')}</span>
				{#if config.types.length}
					<div class="pf-choix pf-icones" role="radiogroup" aria-labelledby="pf-type-l">
						{#each config.types as ty (ty.key)}
							{@const Icon = typeIcon(ty.icon)}
							<label><input type="radio" name="pf-type" value={ty.key} bind:group={s.type_key} /><Icon size={17} aria-hidden="true" />{ty.name}</label>
						{/each}
					</div>
				{:else}
					<p class="pf-aide">{tFn('cre.s1.no_type')}</p>
				{/if}
				<div class="pf-aide">{tFn('cre.s1.type_help')}</div>
			</div>
			<div class="pf-champ">
				<label for="pf-titre">{tFn('cre.s1.title')}</label>
				<input type="text" id="pf-titre" bind:value={s.title} maxlength="80" autocomplete="off" />
				<div class="pf-aide">{tFn('cre.s1.title_help')}</div>
			</div>
			<div class="pf-champ">
				<label for="pf-studio">{tFn('cre.s1.studio')}</label>
				<input type="text" id="pf-studio" bind:value={s.studio} maxlength="60" autocomplete="off" />
			</div>
			<div class="pf-champ">
				<label for="pf-pitch">{tFn('cre.s1.pitch')}</label>
				<textarea id="pf-pitch" bind:value={s.pitch} maxlength="160"></textarea>
				<div class="pf-exemple">{tFn('cre.s1.pitch_example')}</div>
			</div>
			{#if needsTool}
				<div class="pf-champ">
					<span class="pf-lb" id="pf-tool-l">{tFn('cre.s1.tool')}</span>
					<div class="pf-choix" role="radiogroup" aria-labelledby="pf-tool-l">
						{#each config.tools.quick as q (q)}
							<label><input type="radio" name="pf-tool" checked={!toolOther && s.tool.toLowerCase() === q.toLowerCase()} onchange={() => { toolOther = false; s.tool = q }} />{q}</label>
						{/each}
						<label><input type="radio" name="pf-tool" checked={toolOther} onchange={() => { toolOther = true; s.tool = '' }} />{tFn('cre.s1.tool_other')}</label>
					</div>
					{#if toolOther}
						<input class="pf-sous" type="text" bind:value={s.tool} maxlength="40" list="pf-tools" aria-label={tFn('cre.s1.tool')} placeholder={tFn('cre.s1.tool_type')} />
						<datalist id="pf-tools">{#each config.tools.all as o (o)}<option value={o}></option>{/each}</datalist>
					{/if}
					<div class="pf-aide">{tFn(config.tools.free ? 'cre.s1.tool_free' : 'cre.s1.tool_list')}</div>
				</div>
			{/if}
			<div class="pf-champ">
				<span class="pf-lb" id="pf-etat-l">{tFn('cre.s1.status')}</span>
				<div class="pf-choix" role="radiogroup" aria-labelledby="pf-etat-l">
					{#each STATUSES as st (st)}<label><input type="radio" name="pf-etat" value={st} bind:group={s.status} />{tFn(`cre.status.${st}`)}</label>{/each}
				</div>
				<div class="pf-aide">{tFn('cre.s1.status_help')}</div>
			</div>
			{#each fields as f (f.id)}
				<div class="pf-champ">
					<span class="pf-lb" id="pf-f-{f.id}">{f.name}</span>
					<div class="pf-choix" role={f.multi ? 'group' : 'radiogroup'} aria-labelledby="pf-f-{f.id}">
						{#each [...f.options, ...(s.extra[f.id] ?? []).filter(v => !f.options.some(o => o.toLowerCase() === v.toLowerCase()))] as v (v)}
							<label><input type={f.multi ? 'checkbox' : 'radio'} name="pf-f-{f.id}" checked={(s.extra[f.id] ?? []).includes(v)} onchange={() => setExtra(f.id, f.multi, v)} />{v}</label>
						{/each}
					</div>
					{#if f.allow_add}
						<input class="pf-sous pf-court" type="text" maxlength="40" bind:value={addValue[f.id]} placeholder={tFn('cre.s1.add_value')}
							onkeydown={e => { if (e.key === 'Enter') { e.preventDefault(); addExtra(f.id, f.multi) } }} />
					{/if}
				</div>
			{/each}
		{:else if step === 2}
			<h2>{tFn('cre.step2')}</h2>
			<p class="pf-intro">{tFn('cre.s2.intro')}</p>
			<div class="pf-champ">
				<span class="pf-lb">{tFn('cre.s2.cover')}</span>
				{#if s.cover_url}
					<div class="pf-cover"><img src={thumb(s.cover_url, 640)} alt="" />
						<div class="pf-cover-act"><button type="button" class="pf-btn" onclick={() => (picker = 'cover')}>{tFn('cre.s2.change')}</button><button type="button" class="pf-btn" onclick={() => (s.cover_url = '')}>{tFn('cre.s2.remove')}</button></div>
					</div>
				{:else}
					<button type="button" class="pf-depot" ondragover={e => e.preventDefault()} ondrop={e => dropOn(e, 'cover')} onclick={() => (picker = 'cover')}>
						<b>{tFn('cre.s2.drop')}</b>{tFn('cre.s2.cover_hint')}
					</button>
				{/if}
				<div class="pf-aide">{tFn('cre.s2.cover_help')}</div>
			</div>
			<div class="pf-champ">
				<span class="pf-lb">{tFn('cre.s2.shots', { n: String(MAX_SCREENSHOTS) })}</span>
				{#if s.screenshots.length}
					<ul class="pf-shots">
						{#each s.screenshots as url, i (url)}
							<li><img src={thumb(url, 200)} alt="" /><button type="button" onclick={() => (s.screenshots = s.screenshots.filter((_, j) => j !== i))} aria-label={tFn('cre.s2.remove')} title={tFn('cre.s2.remove')}><X size={14} /></button></li>
						{/each}
					</ul>
				{/if}
				{#if s.screenshots.length < MAX_SCREENSHOTS}
					<button type="button" class="pf-depot pf-depot-petit" ondragover={e => e.preventDefault()} ondrop={e => dropOn(e, 'shot')} onclick={() => (picker = 'shot')}>
						<b><ImagePlus size={16} aria-hidden="true" /> {tFn('cre.s2.shots_add')}</b>{tFn('cre.s2.shots_hint')}
					</button>
				{/if}
			</div>
			<div class="pf-champ">
				<label for="pf-video">{tFn('cre.s2.video')}</label>
				<input type="text" id="pf-video" bind:value={s.video_url} placeholder={tFn('cre.s2.video_ph')} autocomplete="off" />
				<div class="pf-aide">{tFn('cre.s2.video_help')}</div>
			</div>
		{:else if step === 3}
			<h2>{tFn('cre.step3')}</h2>
			<p class="pf-intro">{tFn('cre.s3.intro')}</p>
			<div class="pf-champ">
				<label for="pf-dl">{tFn('cre.s3.try')}</label>
				<input type="text" id="pf-dl" bind:value={s.try_url} autocomplete="off" inputmode="url" />
				<div class="pf-aide">{tFn('cre.s3.try_help')}</div>
			</div>
			<div class="pf-champ">
				<label for="pf-steam">{tFn('cre.s3.steam')}</label>
				<input type="text" id="pf-steam" bind:value={s.steam_url} placeholder={tFn('cre.s3.steam_ph')} autocomplete="off" inputmode="url" />
				<div class="pf-aide">{tFn('cre.s3.steam_help')}</div>
			</div>
			<div class="pf-champ">
				<label for="pf-chaine">{tFn('cre.s3.channel')}</label>
				<input type="text" id="pf-chaine" bind:value={s.channel_url} placeholder={tFn('cre.s3.channel_ph')} autocomplete="off" inputmode="url" />
				<div class="pf-aide">{tFn('cre.s3.channel_help')}</div>
			</div>
			<div class="pf-champ">
				<span class="pf-lb">{tFn('cre.s3.links')}</span>
				<div class="pf-liens">
					{#each s.links as l, i (i)}
						<div class="pf-lien">
							<input type="text" bind:value={l.name} maxlength="40" placeholder={tFn('cre.s3.link_name')} aria-label={tFn('cre.s3.link_name')} />
							<input type="text" bind:value={l.url} placeholder={tFn('cre.s3.link_url')} aria-label={tFn('cre.s3.link_url')} inputmode="url"
								onblur={() => { if (!l.name.trim()) l.name = guessLinkName(l.url) }} />
							<button type="button" onclick={() => (s.links = s.links.filter((_, j) => j !== i))} aria-label={tFn('cre.s3.link_remove')} title={tFn('cre.s3.link_remove')}><X size={16} /></button>
						</div>
					{/each}
				</div>
				{#if s.links.length < MAX_LINKS}<button type="button" class="pf-ajout" onclick={() => (s.links = [...s.links, { name: '', url: '' }])}><Plus size={15} aria-hidden="true" />{tFn('cre.s3.link_add')}</button>{/if}
				<div class="pf-aide">{tFn('cre.s3.links_help')}</div>
			</div>
		{:else}
			<h2>{tFn('cre.step4')}</h2>
			<p class="pf-intro">{tFn('cre.s4.intro')}</p>
			<div class="pf-champ">
				<span class="pf-lb">{tFn('cre.s4.needs')}</span>
				{#each config.needs.families as fam (fam.name)}
					<div class="pf-famille">
						<span class="pf-famille-t" id="pf-fam-{fam.name}">{fam.name}</span>
						<div class="pf-choix" role="group" aria-label={fam.name}>
							{#each fam.items as it (it)}<label><input type="checkbox" checked={s.needs.includes(it)} onchange={() => (s.needs = toggle(s.needs, it))} />{it}</label>{/each}
						</div>
					</div>
				{/each}
				{#if config.needs.other}
					<label class="pf-sous-lb" for="pf-autre">{tFn('cre.s4.other')}</label>
					<input type="text" id="pf-autre" class="pf-court" bind:value={s.need_other} maxlength="80" />
				{/if}
			</div>
			<div class="pf-champ">
				<label for="pf-cond">{tFn('cre.s4.terms')}</label>
				{#if termsRequired}<p class="pf-requis">{tFn('cre.s4.required')}</p>{/if}
				<select id="pf-cond" bind:value={s.terms}>
					<option value="">{tFn('cre.s4.terms_none')}</option>
					{#each TERMS as tm (tm)}<option value={tm}>{tFn(`cre.terms.${tm}`)}</option>{/each}
				</select>
				<div class="pf-aide">{tFn('cre.s4.terms_help')}</div>
			</div>
		{/if}

		{#if error}<p class="pf-erreur" role="alert">{errorText}</p>{/if}
		<div class="pf-nav">
			{#if step > 1}<button type="button" class="pf-btn" onclick={() => { step--; error = null }} disabled={saving}>{tFn('cre.back')}</button>{:else}<span></span>{/if}
			<button type="button" class="pf-btn pf-btn-p" onclick={next} disabled={saving || (step === 4 && termsRequired && !s.terms)}>
				{saving ? tFn('cre.saving') : step < 4 ? tFn('cre.next') : published ? tFn('cre.save') : tFn('cre.publish')}
			</button>
		</div>
	</div>

	<aside class="pf-apercu">
		<p>{tFn('cre.preview')}</p>
		<CreationCard title={s.title} pitch={s.pitch} status={s.status} studio={s.studio} cover={s.cover_url} tags={previewTags} seeking={previewSeeking} />
		<div class="pf-note">{tFn(published ? 'cre.preview_note_published' : 'cre.preview_note')}</div>
	</aside>
</div>
</div>
{/if}

{#if picker}
	<MediaPicker t={(k, v) => tFn(k, v)} {token} listUrl="/api/v1/assets/user/{encodeURIComponent(userId)}" onpick={picked} onclose={() => (picker = null)} />
{/if}

<style>
	.pf-c { container-type: inline-size; }
	/* L'accueil et ses pages vivent DANS l'application (décision du 21/11) : la bande centrale fait
	   souvent ~860 px. Les étapes passent en barre au-dessus, le formulaire et l'aperçu restent côte
	   à côte ; la grille à 3 colonnes de la maquette revient dès qu'il y a la place. */
	.pf { display: grid; grid-template-columns: minmax(0, 1fr) 300px; grid-template-areas: 'steps steps' 'form apercu'; gap: 20px 24px; align-items: start; color: var(--nx-text); }
	.pf-steps { grid-area: steps; display: flex; flex-wrap: wrap; gap: 4px; list-style: none; margin: 0; padding: 0; }
	.pf-form { grid-area: form; }
	.pf-apercu { grid-area: apercu; }
	.pf-steps button { text-align: left; display: flex; gap: 10px; align-items: center; padding: 10px 12px; border: 0; border-radius: var(--nx-r-controle, 8px); background: none; cursor: pointer; font: 600 15px var(--nx-font, inherit); color: var(--nx-text-muted); }
	.pf-steps button i { font-style: normal; width: 26px; height: 26px; flex: none; display: grid; place-items: center; font-size: 13px; font-weight: 800; border: 1.5px solid var(--nx-border); border-radius: var(--nx-r-etiquette, 4px); }
	.pf-steps button[aria-current='step'] { background: var(--nx-surface); color: var(--nx-text); box-shadow: inset 0 0 0 1px var(--nx-border); }
	.pf-steps button[aria-current='step'] i { background: var(--nx-header-accent); border-color: var(--nx-header-accent); color: var(--nx-on-accent, #fff); }
	.pf-steps button.fait i { background: var(--nx-ok, #2e7d4f); border-color: var(--nx-ok, #2e7d4f); color: #fff; }
	.pf-steps button:focus-visible { outline: 2px solid var(--nx-header-accent); outline-offset: 2px; }

	.pf-form { background: var(--nx-surface); border: 1px solid var(--nx-border); border-radius: var(--nx-r-panneau, 10px); padding: 26px 28px; min-width: 0; }
	.pf-form h2 { margin: 0; font-size: 26px; font-weight: 700; letter-spacing: -.02em; }
	.pf-intro { margin: 6px 0 20px; color: var(--nx-text-muted); }
	.pf-champ { margin-bottom: 18px; }
	.pf-champ > label, .pf-lb, .pf-sous-lb { display: block; font-weight: 700; margin-bottom: 6px; }
	.pf-sous-lb { margin-top: 12px; font-size: 14.5px; }
	.pf-champ input[type='text'], .pf-champ textarea, .pf-champ select {
		width: 100%; padding: 11px 12px; border: 1px solid var(--nx-border); border-radius: var(--nx-r-controle, 6px);
		background: var(--nx-bg, var(--nx-surface)); color: var(--nx-text); font: inherit;
	}
	.pf-champ input:focus-visible, .pf-champ textarea:focus-visible, .pf-champ select:focus-visible { outline: 2px solid var(--nx-header-accent); outline-offset: 1px; }
	.pf-champ textarea { min-height: 84px; resize: vertical; }
	.pf-sous { margin-top: 8px; }
	input.pf-court { max-width: 480px; }
	.pf-aide { font-size: 13.5px; color: var(--nx-text-faint, var(--nx-text-muted)); margin-top: 5px; }
	.pf-exemple { font-size: 13.5px; color: var(--nx-text-muted); margin-top: 5px; padding: 8px 10px; background: var(--nx-bg, var(--nx-surface)); border-radius: var(--nx-r-etiquette, 6px); }
	.pf-choix { display: flex; flex-wrap: wrap; gap: 8px; }
	.pf-choix label { position: relative; display: inline-flex; align-items: center; gap: 7px; padding: 8px 13px; border: 1px solid var(--nx-border); border-radius: 999px; cursor: pointer; font-weight: 600; font-size: 14.5px; }
	.pf-choix label:has(input:checked) { border-color: var(--nx-header-accent); background: var(--nx-header-accent-soft, transparent); color: var(--nx-header-accent); }
	.pf-choix input { accent-color: var(--nx-header-accent); margin: 0; }
	.pf-icones input { position: absolute; opacity: 0; pointer-events: none; }
	.pf-choix label:has(input:focus-visible) { outline: 2px solid var(--nx-header-accent); outline-offset: 2px; }
	.pf-famille { margin-bottom: 12px; }
	.pf-famille-t { display: block; font-size: 13.5px; color: var(--nx-text-muted); font-weight: 600; margin-bottom: 6px; }
	.pf-requis { margin: -2px 0 6px; color: var(--nx-warn, #b58a2e); font-weight: 600; font-size: 13.5px; }

	.pf-depot { width: 100%; display: grid; place-items: center; text-align: center; gap: 4px; padding: 26px; border: 2px dashed var(--nx-border); border-radius: var(--nx-r-panneau, 10px); background: none; color: var(--nx-text-muted); font: 14.5px var(--nx-font, inherit); cursor: pointer; }
	.pf-depot b { color: var(--nx-text); display: inline-flex; align-items: center; gap: 6px; }
	.pf-depot:hover, .pf-depot:focus-visible { border-color: var(--nx-header-accent); outline: none; }
	.pf-depot-petit { padding: 16px; }
	.pf-cover img { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; display: block; border-radius: var(--nx-r-panneau, 10px); }
	.pf-cover-act { display: flex; gap: 8px; margin-top: 8px; }
	.pf-shots { list-style: none; margin: 0 0 10px; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 8px; }
	.pf-shots li { position: relative; }
	.pf-shots img { width: 100%; aspect-ratio: 16 / 10; object-fit: cover; display: block; border-radius: var(--nx-r-etiquette, 6px); }
	.pf-shots button { position: absolute; top: 4px; right: 4px; width: 26px; height: 26px; display: grid; place-items: center; border: 0; border-radius: 50%; background: rgb(0 0 0 / .6); color: #fff; cursor: pointer; }

	.pf-liens { display: grid; gap: 8px; }
	.pf-lien { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr) auto; gap: 8px; align-items: center; }
	.pf-lien button { border: 0; background: none; color: var(--nx-text-faint, var(--nx-text-muted)); width: 34px; height: 34px; border-radius: var(--nx-r-controle, 6px); cursor: pointer; display: grid; place-items: center; }
	.pf-lien button:hover { background: var(--nx-bg, var(--nx-surface)); color: var(--nx-text); }
	.pf-ajout { margin-top: 8px; display: inline-flex; align-items: center; gap: 6px; border: 1px dashed var(--nx-border); background: none; border-radius: 999px; padding: 6px 12px; color: var(--nx-text); font: 600 14px var(--nx-font, inherit); cursor: pointer; }
	.pf-ajout:hover { border-color: var(--nx-header-accent); }

	.pf-erreur { margin: 0 0 12px; padding: 10px 12px; border-radius: var(--nx-r-controle, 6px); background: color-mix(in oklab, var(--nx-bad, #c0392b) 12%, var(--nx-surface)); color: var(--nx-text); }
	.pf-nav { display: flex; justify-content: space-between; gap: 8px; margin-top: 8px; }
	.pf-btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 42px; padding: 0 18px; border-radius: var(--nx-r-controle, 6px); border: 1px solid var(--nx-border); background: var(--nx-surface); color: var(--nx-text); font: 700 15px var(--nx-font, inherit); cursor: pointer; text-decoration: none; }
	.pf-btn:hover:not(:disabled) { border-color: var(--nx-text-muted); }
	.pf-btn-p { background: var(--nx-header-accent); border-color: var(--nx-header-accent); color: var(--nx-on-accent, #fff); }
	.pf-btn-p:hover:not(:disabled) { background: var(--nx-header-accent-strong, var(--nx-header-accent)); border-color: var(--nx-header-accent-strong, var(--nx-header-accent)); }
	.pf-btn:disabled { opacity: .55; cursor: not-allowed; }
	.pf-btn:focus-visible { outline: 2px solid var(--nx-header-accent); outline-offset: 2px; }

	.pf-apercu { position: sticky; top: 16px; }
	.pf-apercu > p { margin: 0 0 8px; font-weight: 700; font-size: 14px; color: var(--nx-text-muted); }
	.pf-note { margin-top: 10px; font-size: 13.5px; color: var(--nx-text-muted); }

	.pf-done { max-width: 620px; background: var(--nx-surface); border: 1px solid var(--nx-border); border-radius: var(--nx-r-panneau, 10px); padding: 28px; color: var(--nx-text); }
	.pf-done h2 { margin: 0 0 8px; font-size: 24px; font-weight: 700; }
	.pf-done p { margin: 0 0 18px; color: var(--nx-text-muted); line-height: 1.55; }
	.pf-done-act { display: flex; flex-wrap: wrap; gap: 8px; }

	@container (min-width: 1180px) {
		.pf { grid-template-columns: 200px minmax(0, 1fr) 340px; grid-template-areas: 'steps form apercu'; }
		.pf-steps { display: block; position: sticky; top: 16px; }
		.pf-steps li { margin-bottom: 4px; }
		.pf-steps button { width: 100%; }
	}
	@container (max-width: 760px) {
		.pf { grid-template-columns: minmax(0, 1fr); grid-template-areas: 'steps' 'form' 'apercu'; }
		.pf-steps { flex-wrap: nowrap; overflow-x: auto; }
		.pf-steps li { flex: none; }
		.pf-apercu { position: static; }
	}
	@container (max-width: 520px) {
		.pf-form { padding: 20px 16px; }
		.pf-lien { grid-template-columns: minmax(0, 1fr) auto; }
		.pf-lien input:first-child { grid-column: 1 / -1; }
	}
</style>
