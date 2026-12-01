<script lang="ts">
	// Réglages du module Créations (lot C4a, maquette polygone-maquette, écran « Réglages de la
	// fiche (admin) ») : allumer le module, partir d'un point de départ, puis ce que les membres
	// peuvent présenter, les moteurs et logiciels, ce qu'ils peuvent chercher, les champs en plus,
	// et où naissent les sujets liés. Rien n'est enregistré avant « Enregistrer » ; le cœur valide.
	import { t } from '$lib/i18n'
	import { invalidateAll } from '$app/navigation'
	import { ChevronUp, ChevronDown, X, Plus } from 'lucide-svelte'
	import { typeIcon } from '$lib/creations/icons'
	import { PRESET_IDS, presetConfig, type PresetId } from '$lib/creations/presets'
	import { keyFrom, moveItem, addChip, cannotEnable, fieldPlace } from '$lib/creations/settings'

	let { data } = $props()
	const tFn = $derived($t)

	type Cfg = {
		types: { key: string; name: string; short: string; icon: string; needs_tool: boolean; enabled: boolean }[]
		tools: { quick: string[]; all: string[]; free: boolean }
		needs: { families: { name: string; items: string[]; terms: boolean }[]; other: boolean }
		fields: { id: string; name: string; multi: boolean; options: string[]; types: string[]; allow_add: boolean }[]
		thread_category: string
		max_per_member: number
	}
	const ICONS = ['manette', 'cube', 'note', 'cle', 'etincelle', 'camera', 'pinceau', 'livre', 'micro', 'film', 'code', 'globe']

	// svelte-ignore state_referenced_locally
	let saved = $state<Cfg | null>(data.failed ? null : structuredClone(data.config))
	// svelte-ignore state_referenced_locally
	let c = $state<Cfg | null>(data.failed ? null : structuredClone(data.config))
	let saving = $state(false)
	let toggling = $state(false)
	let msg = $state<{ ok: boolean; text: string } | null>(null)
	let presetOpen = $state(false)
	let adds = $state<Record<string, string>>({})

	const dirty = $derived(!!c && JSON.stringify(c) !== JSON.stringify(saved))
	const missing = $derived(saved ? cannotEnable(saved) : ['no_type', 'no_category'])
	const auth = () => ({ Authorization: `Bearer ${data.token ?? ''}`, 'Content-Type': 'application/json' })

	function applyPreset(id: PresetId) {
		if (!c) return
		const p = presetConfig(id, k => tFn(k))
		c = { ...c, types: p.types, tools: p.tools, needs: p.needs, fields: p.fields }
		presetOpen = false
		msg = { ok: true, text: tFn('cre.a.preset_applied') }
	}
	function addType() {
		if (!c) return
		const name = (adds.type ?? '').trim()
		if (!name || c.types.length >= 12) return
		c.types = [...c.types, { key: keyFrom(name, c.types.map(x => x.key)), name, short: '', icon: 'globe', needs_tool: false, enabled: true }]
		adds = { ...adds, type: '' }
	}
	function removeType(i: number) {
		if (!c) return
		const key = c.types[i].key
		c.types = c.types.filter((_, j) => j !== i)
		// Un champ en plus qui ne visait que ce type n'a plus de raison d'être (le cœur le refuserait)
		c.fields = c.fields.map(f => ({ ...f, types: f.types.filter(k => k !== key) }))
	}
	function chip(path: string, list: string[], max: number, set: (l: string[]) => void, maxLen = 40) {
		set(addChip(list, adds[path] ?? '', max, maxLen))
		adds = { ...adds, [path]: '' }
	}
	function addFamily() {
		if (!c || c.needs.families.length >= 6) return
		c.needs.families = [...c.needs.families, { name: tFn('cre.a.new_family'), items: [], terms: false }]
	}
	function addField() {
		if (!c || c.fields.length >= 8) return
		const name = (adds.field ?? '').trim() || tFn('cre.a.new_field')
		c.fields = [...c.fields, { id: keyFrom(name, c.fields.map(f => f.id), 'champ'), name, multi: true, options: [], types: c.types.slice(0, 1).map(x => x.key), allow_add: true }]
		adds = { ...adds, field: '' }
	}

	async function save() {
		if (!c) return
		saving = true; msg = null
		try {
			const res = await fetch('/api/v1/admin/creations/config', { method: 'PUT', headers: auth(), body: JSON.stringify({ config: c }) })
			const json = await res.json().catch(() => ({}))
			if (!res.ok) {
				const key = `cre.a.err.${json.code}`
				const txt = tFn(key) === key ? tFn('cre.a.err.UNKNOWN') : tFn(key)
				const place = json.field ? fieldPlace(json.field) : null
				const where = place ? (place.n ? tFn('cre.a.place_line', { place: tFn(place.key), n: String(place.n) }) : tFn(place.key)) : ''
				msg = { ok: false, text: where ? `${txt} ${tFn('cre.a.place_at', { where })}` : txt }
				return
			}
			saved = structuredClone(json.config); c = structuredClone(json.config)
			msg = { ok: true, text: tFn('cre.a.saved') }
		} catch { msg = { ok: false, text: tFn('cre.a.err.UNKNOWN') } } finally { saving = false }
	}
	async function toggle(on: boolean) {
		toggling = true; msg = null
		try {
			const res = await fetch('/api/v1/admin/modules/creations', { method: 'PATCH', headers: auth(), body: JSON.stringify({ enabled: on }) })
			if (!res.ok) { msg = { ok: false, text: tFn('cre.a.err.UNKNOWN') }; return }
			await invalidateAll()
			msg = { ok: true, text: tFn(on ? 'cre.a.enabled_now' : 'cre.a.disabled_now') }
		} catch { msg = { ok: false, text: tFn('cre.a.err.UNKNOWN') } } finally { toggling = false }
	}
</script>

<svelte:head><title>{tFn('cre.a.title')}</title></svelte:head>

<div class="ca">
	<header class="ca-tete">
		<h1>{tFn('cre.a.title')}</h1>
		<p>{tFn('cre.a.intro')}</p>
		<p><a class="ca-lien" href="/admin/creations/fiches">{tFn('cre.a.manage')}</a></p>
	</header>

	{#if data.failed || !c}
		<p class="ca-msg ca-bad" role="alert">{tFn('cre.a.load_failed')}</p>
	{:else}
		<section class="ca-bloc ca-etat">
			<div>
				<h2>{tFn(data.enabled ? 'cre.a.on' : 'cre.a.off')}</h2>
				<p>{tFn(data.enabled ? 'cre.a.on_help' : 'cre.a.off_help')}</p>
				{#if !data.enabled && missing.length}
					<ul class="ca-manque">{#each missing as m (m)}<li>{tFn(`cre.a.missing_${m}`)}</li>{/each}</ul>
				{/if}
				{#if data.enabled}<p class="ca-liens"><a href="/creations">{tFn('cre.a.see_page')}</a> <a href="/creations/new">{tFn('cre.a.see_form')}</a></p>{/if}
			</div>
			{#if data.enabled}
				<button type="button" class="ca-btn" onclick={() => toggle(false)} disabled={toggling}>{tFn('cre.a.disable')}</button>
			{:else}
				<button type="button" class="ca-btn ca-btn-p" onclick={() => toggle(true)} disabled={toggling || missing.length > 0 || dirty} title={dirty ? tFn('cre.a.save_first') : ''}>{tFn('cre.a.enable')}</button>
			{/if}
		</section>

		{#if !c.types.length || presetOpen}
			<section class="ca-bloc">
				<h2>{tFn('cre.a.preset_title')}</h2>
				<p class="ca-sous">{tFn(c.types.length ? 'cre.a.preset_replace' : 'cre.a.preset_help')}</p>
				<div class="ca-presets">
					{#each PRESET_IDS as id (id)}
						<button type="button" class="ca-preset" onclick={() => applyPreset(id)}><b>{tFn(`cre.a.preset.${id}`)}</b><small>{tFn(`cre.a.preset.${id}_help`)}</small></button>
					{/each}
				</div>
				{#if presetOpen}<button type="button" class="ca-lien" onclick={() => (presetOpen = false)}>{tFn('cre.a.cancel')}</button>{/if}
			</section>
		{:else}
			<p class="ca-info">{tFn('cre.a.live_info')} <button type="button" class="ca-lien" onclick={() => (presetOpen = true)}>{tFn('cre.a.preset_again')}</button></p>
		{/if}

		<section class="ca-bloc">
			<h2>{tFn('cre.a.types')}</h2>
			<p class="ca-sous">{tFn('cre.a.types_help')}</p>
			{#each c.types as ty, i (ty.key)}
				{@const Icon = typeIcon(ty.icon)}
				<div class="ca-ligne" class:eteint={!ty.enabled}>
					<span class="ca-ico" aria-hidden="true"><Icon size={18} /></span>
					<select bind:value={ty.icon} aria-label={tFn('cre.a.icon')}>{#each ICONS as ic (ic)}<option value={ic}>{tFn(`cre.a.ic.${ic}`)}</option>{/each}</select>
					<input type="text" bind:value={ty.name} maxlength="40" aria-label={tFn('cre.a.type_name')} />
					<input type="text" class="ca-court" bind:value={ty.short} maxlength="24" placeholder={tFn('cre.a.type_short')} aria-label={tFn('cre.a.type_short')} />
					<span class="ca-act">
						<button type="button" onclick={() => c && (c.types = moveItem(c.types, i, -1))} disabled={i === 0} aria-label={tFn('cre.a.up')} title={tFn('cre.a.up')}><ChevronUp size={16} /></button>
						<button type="button" onclick={() => c && (c.types = moveItem(c.types, i, 1))} disabled={i === c.types.length - 1} aria-label={tFn('cre.a.down')} title={tFn('cre.a.down')}><ChevronDown size={16} /></button>
						<button type="button" onclick={() => removeType(i)} aria-label={tFn('cre.a.remove')} title={tFn('cre.a.remove')}><X size={16} /></button>
					</span>
					<span class="ca-opts">
						<label class="ca-case"><input type="checkbox" bind:checked={ty.enabled} />{tFn('cre.a.type_on')}</label>
						<label class="ca-case"><input type="checkbox" bind:checked={ty.needs_tool} />{tFn('cre.a.needs_tool')}</label>
					</span>
				</div>
			{/each}
			{#if c.types.length < 12}
				<div class="ca-ajout"><input type="text" bind:value={adds.type} maxlength="40" placeholder={tFn('cre.a.type_add_ph')} onkeydown={e => { if (e.key === 'Enter') { e.preventDefault(); addType() } }} /><button type="button" class="ca-btn" onclick={addType}><Plus size={15} aria-hidden="true" />{tFn('cre.a.add')}</button></div>
			{/if}
		</section>

		<section class="ca-bloc">
			<h2>{tFn('cre.a.tools')}</h2>
			<p class="ca-sous">{tFn('cre.a.tools_help')}</p>
			<div class="ca-champ">
				<b>{tFn('cre.a.quick')}</b><small>{tFn('cre.a.quick_help')}</small>
				<div class="ca-puces">
					{#each c.tools.quick as v, i (v)}<span class="ca-puce">{v}<button type="button" onclick={() => c && (c.tools.quick = c.tools.quick.filter((_, j) => j !== i))} aria-label={tFn('cre.a.remove_x', { x: v })}><X size={13} /></button></span>{/each}
					{#if c.tools.quick.length < 4}<input class="ca-ajout-p" bind:value={adds.quick} placeholder={tFn('cre.a.chip_add')} onkeydown={e => { if (e.key === 'Enter') { e.preventDefault(); chip('quick', c!.tools.quick, 4, l => (c!.tools.quick = l)) } }} />{/if}
				</div>
			</div>
			<div class="ca-champ">
				<b>{tFn('cre.a.all')}</b><small>{tFn('cre.a.all_help')}</small>
				<div class="ca-puces">
					{#each c.tools.all as v, i (v)}<span class="ca-puce">{v}<button type="button" onclick={() => c && (c.tools.all = c.tools.all.filter((_, j) => j !== i))} aria-label={tFn('cre.a.remove_x', { x: v })}><X size={13} /></button></span>{/each}
					<input class="ca-ajout-p" bind:value={adds.all} placeholder={tFn('cre.a.chip_add')} onkeydown={e => { if (e.key === 'Enter') { e.preventDefault(); chip('all', c!.tools.all, 200, l => (c!.tools.all = l)) } }} />
				</div>
			</div>
			<label class="ca-case"><input type="checkbox" bind:checked={c.tools.free} />{tFn('cre.a.tools_free')}</label>
		</section>

		<section class="ca-bloc">
			<h2>{tFn('cre.a.needs')}</h2>
			<p class="ca-sous">{tFn('cre.a.needs_help')}</p>
			{#each c.needs.families as fam, i (i)}
				<div class="ca-famille">
					<div class="ca-famille-t">
						<input type="text" bind:value={fam.name} maxlength="40" aria-label={tFn('cre.a.family_name')} />
						<button type="button" class="ca-lien" onclick={() => c && (c.needs.families = c.needs.families.filter((_, j) => j !== i))}>{tFn('cre.a.remove_family')}</button>
					</div>
					<div class="ca-puces">
						{#each fam.items as v, k (v)}<span class="ca-puce">{v}<button type="button" onclick={() => (fam.items = fam.items.filter((_, j) => j !== k))} aria-label={tFn('cre.a.remove_x', { x: v })}><X size={13} /></button></span>{/each}
						<input class="ca-ajout-p" bind:value={adds[`fam${i}`]} placeholder={tFn('cre.a.chip_add')} onkeydown={e => { if (e.key === 'Enter') { e.preventDefault(); chip(`fam${i}`, fam.items, 20, l => (fam.items = l)) } }} />
					</div>
					<label class="ca-case"><input type="checkbox" bind:checked={fam.terms} />{tFn('cre.a.family_terms')}</label>
				</div>
			{/each}
			{#if c.needs.families.length < 6}<button type="button" class="ca-btn" onclick={addFamily}><Plus size={15} aria-hidden="true" />{tFn('cre.a.add_family')}</button>{/if}
			<label class="ca-case ca-bas"><input type="checkbox" bind:checked={c.needs.other} />{tFn('cre.a.needs_other')}</label>
		</section>

		<section class="ca-bloc">
			<h2>{tFn('cre.a.fields')}</h2>
			<p class="ca-sous">{tFn('cre.a.fields_help')}</p>
			{#each c.fields as f, i (f.id)}
				<div class="ca-famille">
					<div class="ca-champ-t">
						<input type="text" bind:value={f.name} maxlength="40" aria-label={tFn('cre.a.field_name')} />
						<select bind:value={f.multi} aria-label={tFn('cre.a.field_kind')}><option value={false}>{tFn('cre.a.field_one')}</option><option value={true}>{tFn('cre.a.field_many')}</option></select>
						<button type="button" class="ca-icone" onclick={() => c && (c.fields = c.fields.filter((_, j) => j !== i))} aria-label={tFn('cre.a.remove')} title={tFn('cre.a.remove')}><X size={16} /></button>
					</div>
					<div class="ca-puces">
						{#each f.options as v, k (v)}<span class="ca-puce">{v}<button type="button" onclick={() => (f.options = f.options.filter((_, j) => j !== k))} aria-label={tFn('cre.a.remove_x', { x: v })}><X size={13} /></button></span>{/each}
						<input class="ca-ajout-p" bind:value={adds[`f${i}`]} placeholder={tFn('cre.a.chip_add')} onkeydown={e => { if (e.key === 'Enter') { e.preventDefault(); chip(`f${i}`, f.options, 30, l => (f.options = l)) } }} />
					</div>
					<div class="ca-pour">
						<span>{tFn('cre.a.field_for')}</span>
						{#each c.types as ty (ty.key)}<button type="button" aria-pressed={f.types.includes(ty.key)} onclick={() => (f.types = f.types.includes(ty.key) ? f.types.filter(k => k !== ty.key) : [...f.types, ty.key])}>{ty.short || ty.name}</button>{/each}
					</div>
					<label class="ca-case"><input type="checkbox" bind:checked={f.allow_add} />{tFn('cre.a.field_add')}</label>
				</div>
			{/each}
			{#if c.fields.length < 8}
				<div class="ca-ajout"><input type="text" bind:value={adds.field} maxlength="40" placeholder={tFn('cre.a.field_add_ph')} onkeydown={e => { if (e.key === 'Enter') { e.preventDefault(); addField() } }} /><button type="button" class="ca-btn" onclick={addField}><Plus size={15} aria-hidden="true" />{tFn('cre.a.add')}</button></div>
			{/if}
		</section>

		<section class="ca-bloc">
			<h2>{tFn('cre.a.topics')}</h2>
			<p class="ca-sous">{tFn('cre.a.topics_help')}</p>
			<select class="ca-select" bind:value={c.thread_category} aria-label={tFn('cre.a.topics')}>
				<option value="">{tFn('cre.a.topics_none')}</option>
				{#each data.categories as cat (cat.id)}<option value={cat.id}>{'  '.repeat(cat.depth)}{cat.name}</option>{/each}
			</select>
			<label class="ca-limite">{tFn('cre.a.limit')}
				<input type="number" min="1" max="100" bind:value={c.max_per_member} />
			</label>
		</section>

		<div class="ca-pied">
			{#if msg}<p class="ca-msg" class:ca-bad={!msg.ok} role="status">{msg.text}</p>{:else if dirty}<p class="ca-msg">{tFn('cre.a.unsaved')}</p>{:else}<span></span>{/if}
			<button type="button" class="ca-btn ca-btn-p" onclick={save} disabled={saving || !dirty}>{saving ? tFn('cre.a.saving') : tFn('cre.a.save')}</button>
		</div>
	{/if}
</div>

<style>
	.ca { max-width: 980px; margin: 0 auto; padding: 24px 16px 96px; color: var(--nx-text); }
	.ca-tete h1 { margin: 0; font-size: 28px; font-weight: 800; letter-spacing: -.02em; }
	.ca-tete p { margin: 6px 0 18px; color: var(--nx-text-muted); max-width: 70ch; }
	.ca-bloc { background: var(--nx-surface); border: 1px solid var(--nx-border); padding: 18px 20px; margin-bottom: 16px; }
	.ca-bloc h2 { margin: 0 0 4px; font-size: 18px; font-weight: 750; }
	.ca-sous { margin: 0 0 14px; color: var(--nx-text-muted); font-size: 14.5px; }
	.ca-etat { display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap; }
	.ca-etat p { margin: 4px 0 0; color: var(--nx-text-muted); font-size: 14.5px; }
	.ca-manque { margin: 8px 0 0; padding-left: 20px; color: var(--nx-text); font-size: 14.5px; }
	.ca-liens { display: flex; gap: 14px; }
	.ca-liens a, .ca-lien { color: var(--nx-header-accent); font: 600 14.5px var(--nx-font, inherit); background: none; border: 0; padding: 0; cursor: pointer; text-decoration: underline; }
	.ca-info { margin: 0 0 16px; padding: 10px 14px; border: 1px solid var(--nx-border); background: var(--nx-header-accent-soft, var(--nx-surface)); font-size: 14.5px; }
	.ca-presets { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 10px; margin-bottom: 10px; }
	.ca-preset { text-align: left; padding: 14px; border: 1px solid var(--nx-border); background: var(--nx-bg, var(--nx-surface)); color: var(--nx-text); cursor: pointer; font: inherit; }
	.ca-preset:hover { border-color: var(--nx-header-accent); }
	.ca-preset b { display: block; font-size: 16px; }
	.ca-preset small { display: block; color: var(--nx-text-muted); font-size: 13.5px; margin-top: 4px; }
	.ca-ligne { display: grid; grid-template-columns: 24px 176px minmax(0, 1.6fr) minmax(0, 1fr) auto; gap: 6px 8px; align-items: center; padding: 10px 0; border-top: 1px solid var(--nx-border); }
	.ca-opts { grid-column: 3 / -1; display: flex; flex-wrap: wrap; gap: 4px 18px; }
	.ca-ligne:first-of-type { border-top: 0; }
	.ca-ligne.eteint > input, .ca-ligne.eteint .ca-ico { opacity: .5; }
	.ca-ico { color: var(--nx-text-muted); display: grid; place-items: center; }
	.ca input[type='text'], .ca input[type='number'], .ca select, .ca-ajout-p {
		padding: 8px 10px; border: 1px solid var(--nx-border); border-radius: var(--nx-r-controle, 0); background: var(--nx-bg, var(--nx-surface)); color: var(--nx-text); font: inherit; font-size: 14.5px; min-width: 0;
	}
	.ca input:focus-visible, .ca select:focus-visible, .ca button:focus-visible { outline: 2px solid var(--nx-header-accent); outline-offset: 1px; }
	.ca-case { display: inline-flex; align-items: center; gap: 6px; font-size: 14px; white-space: nowrap; }
	.ca-case input { accent-color: var(--nx-header-accent); }
	.ca-bas { display: flex; margin-top: 12px; }
	.ca-act { display: inline-flex; gap: 2px; }
	.ca-act button, .ca-icone { width: 32px; height: 32px; display: grid; place-items: center; border: 1px solid transparent; background: none; color: var(--nx-text-muted); cursor: pointer; }
	.ca-act button:hover:not(:disabled), .ca-icone:hover { border-color: var(--nx-border); color: var(--nx-text); }
	.ca-act button:disabled { opacity: .3; cursor: default; }
	.ca-ajout { display: flex; gap: 8px; margin-top: 10px; }
	.ca-ajout input { flex: 1; max-width: 420px; }
	.ca-champ { margin-bottom: 14px; }
	.ca-champ b { display: block; }
	.ca-champ small { display: block; color: var(--nx-text-muted); font-size: 13.5px; margin-bottom: 8px; }
	.ca-puces { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
	.ca-puce { display: inline-flex; align-items: center; gap: 2px; padding: 3px 4px 3px 12px; border: 1px solid var(--nx-border); border-radius: 99px; font-size: 14px; font-weight: 600; background: var(--nx-surface); }
	.ca-puce button { width: 24px; height: 24px; display: grid; place-items: center; border: 0; border-radius: 50%; background: none; color: var(--nx-text-muted); cursor: pointer; }
	.ca-puce button:hover { color: var(--nx-text); background: var(--nx-bg, transparent); }
	.ca-ajout-p { width: 200px; padding: 5px 10px !important; border-style: dashed !important; border-radius: 99px !important; background: none !important; }
	.ca-famille { border: 1px solid var(--nx-border); padding: 12px; margin-bottom: 10px; display: grid; gap: 10px; }
	.ca-famille-t { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: center; }
	.ca-champ-t { display: grid; grid-template-columns: minmax(0, 1fr) 170px auto; gap: 8px; align-items: center; }
	.ca-pour { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: 13.5px; color: var(--nx-text-muted); }
	.ca-pour button { border: 1px solid var(--nx-border); background: var(--nx-surface); border-radius: 99px; padding: 3px 10px; cursor: pointer; font: 600 13px var(--nx-font, inherit); color: var(--nx-text-muted); }
	.ca-pour button[aria-pressed='true'] { border-color: var(--nx-header-accent); background: var(--nx-header-accent-soft, transparent); color: var(--nx-header-accent); }
	.ca-select { width: 100%; max-width: 420px; }
	.ca-limite { display: flex; align-items: center; gap: 10px; margin-top: 14px; font-size: 14.5px; }
	.ca-limite input { width: 90px; }
	.ca-btn { display: inline-flex; align-items: center; gap: 6px; min-height: 40px; padding: 0 16px; border: 1px solid var(--nx-border); border-radius: var(--nx-r-controle, 0); background: var(--nx-surface); color: var(--nx-text); font: 700 14.5px var(--nx-font, inherit); cursor: pointer; }
	.ca-btn:hover:not(:disabled) { border-color: var(--nx-text-muted); }
	.ca-btn:disabled { opacity: .5; cursor: not-allowed; }
	.ca-btn-p { background: var(--nx-header-accent); border-color: var(--nx-header-accent); color: var(--nx-on-accent, #fff); }
	.ca-pied { position: sticky; bottom: 0; display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 12px 16px; background: var(--nx-surface); border: 1px solid var(--nx-border); box-shadow: var(--nx-ombre-flotte, 0 -6px 20px rgb(0 0 0 / .08)); }
	.ca-msg { margin: 0; font-size: 14.5px; color: var(--nx-text-muted); }
	.ca-msg.ca-bad { color: var(--nx-bad, #b42318); }
	@media (max-width: 760px) {
		.ca-ligne { grid-template-columns: 24px minmax(0, 1fr) auto; }
		.ca-ligne select, .ca-ligne .ca-court, .ca-opts { grid-column: 2 / -1; }
		.ca-champ-t { grid-template-columns: minmax(0, 1fr) auto; }
		.ca-champ-t select { grid-column: 1 / -1; grid-row: 2; }
	}
</style>
