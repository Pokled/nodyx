<script lang="ts">
	// Rapports de bug envoyés par un jeu (maquette validée le 16/12/2026, contrat v1.2).
	// Les rapports s'empilent comme des dossiers ; un clic en ouvre un. Tout ce que le
	// joueur a écrit est affiché en TEXTE (jamais en HTML) : il vient d'Internet.
	import { page } from '$app/state'
	import { untrack, onDestroy } from 'svelte'
	import { t, locale } from '$lib/i18n'
	import { apiFetch } from '$lib/api'
	import {
		BUG_CATEGORIES, BUG_STATUSES, type BugCategory, type BugStatus, type BugGame,
		logLineKind, formatDuration, formatMb, fpsIsBad, placeOf, filled, reportAsText,
	} from '$lib/bugReports'
	import type { PageData } from './$types'

	let { data }: { data: PageData } = $props()
	const tFn = $derived($t)
	const token = $derived(((page.data as any).token as string | null) ?? null)
	const auth = () => (token ? { Authorization: `Bearer ${token}` } : {}) as Record<string, string>

	type Row = {
		id: string; code: string; status: BugStatus; category: BugCategory; frequency: 'always' | 'sometimes' | 'once'
		title: string; game_version: string; game: BugGame; gpu: string | null; fixed_in: string | null
		created_at: string; has_screenshot: boolean; has_log: boolean; duplicate_code: string | null; players: number
	}
	type Detail = Row & {
		description: string; steps: string | null; contact: string | null; system: Record<string, string | number>
		log: string | null; note: string | null; duplicate_of: string | null
	}
	type Counts = Record<BugStatus | 'all', number>

	const init = untrack(() => (data.data ?? { reports: [], counts: { new: 0, seen: 0, fixed: 0, duplicate: 0, all: 0 }, versions: [] }) as any)
	let reports = $state<Row[]>(init.reports)
	let counts = $state<Counts>(init.counts)
	let versions = $state<string[]>(init.versions)

	let tab = $state<BugStatus | 'all'>('new')
	let search = $state('')
	let version = $state('')
	let party = $state<'' | 'solo' | 'coop'>('')
	let contract = $state<'' | 'guild' | 'devil'>('')
	let cats = $state<Set<BugCategory>>(new Set())
	let pageNo = $state(0)
	let more = $state(untrack(() => init.reports.length === 50))
	let loading = $state(false)
	let failed = $state(untrack(() => !!data.failed))
	let helpOpen = $state(false)

	let openId = $state<string | null>(null)
	let detail = $state<Detail | null>(null)
	let duplicates = $state<Array<{ id: string; code: string }>>([])
	let shotUrl = $state<string | null>(null)
	let zoom = $state(false)
	let saving = $state<'' | 'saving' | 'saved' | 'error'>('')
	let actionError = $state('')
	let dupCode = $state('')
	let fixedIn = $state('')
	let note = $state('')
	let copied = $state<'' | 'log' | 'all'>('')

	const CAT_COLOR: Record<BugCategory, string> = {
		crash: 'var(--nx-bad)', graphics: 'var(--nx-info)', sound: '#b07cf0', performance: 'var(--nx-warn)',
		gameplay: 'var(--nx-ok)', text: '#c9b23c', other: 'var(--nx-text-muted)',
	}
	const CAT_ICON: Record<BugCategory, string> = {
		crash: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
		graphics: 'M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8 21h8M12 17v4',
		sound: 'M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14',
		performance: 'M12 14l4-4M3.3 19a10 10 0 1 1 17.4 0',
		gameplay: 'M7 7h10a5 5 0 0 1 0 10H7A5 5 0 0 1 7 7zM7 11v3M5.5 12.5h3M15 12h.01M18 13h.01',
		text: 'M4 7V4h16v3M9 20h6M12 4v16',
		other: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01',
	}
	const STATUS_COLOR: Record<BugStatus, string> = {
		new: 'var(--nx-header-accent)', seen: 'var(--nx-info)', fixed: 'var(--nx-ok)', duplicate: 'var(--nx-text-muted)',
	}
	const units = $derived({ h: tFn('abugs.unit_h'), min: tFn('abugs.unit_min'), s: tFn('abugs.unit_s'), mb: tFn('abugs.unit_mb'), gb: tFn('abugs.unit_gb') })

	// ── La liste ──────────────────────────────────────────────────────────────
	function query(p: number): string {
		const u = new URLSearchParams({ status: tab, page: String(p) })
		if (search.trim()) u.set('q', search.trim())
		if (version) u.set('version', version)
		if (cats.size) u.set('category', [...cats].join(','))
		if (party) u.set('party', party)
		if (contract) u.set('contract', contract)
		return u.toString()
	}

	async function load(append = false) {
		loading = true
		const p = append ? pageNo + 1 : 0
		try {
			const res = await apiFetch(fetch, `/admin/bug-reports?${query(p)}`, { headers: auth() })
			if (!res.ok) { failed = true; return }
			const j = await res.json()
			reports = append ? [...reports, ...j.reports] : j.reports
			counts = j.counts
			versions = j.versions
			pageNo = p
			more = j.reports.length === 50
			failed = false
		} catch { failed = true } finally { loading = false }
	}

	let searchTimer: ReturnType<typeof setTimeout> | undefined
	function onSearch() { clearTimeout(searchTimer); searchTimer = setTimeout(() => load(), 300) }
	function setTab(s: BugStatus | 'all') { tab = s; closeDetail(); load() }
	function toggleCat(c: BugCategory) { const n = new Set(cats); if (n.has(c)) n.delete(c); else n.add(c); cats = n; load() }

	// ── Un rapport ouvert ─────────────────────────────────────────────────────
	function closeDetail() {
		openId = null; detail = null; duplicates = []; actionError = ''; saving = ''
		if (shotUrl) { URL.revokeObjectURL(shotUrl); shotUrl = null }
	}
	onDestroy(() => { if (shotUrl) URL.revokeObjectURL(shotUrl) })

	async function toggle(id: string) {
		if (openId === id) { closeDetail(); return }
		closeDetail()
		openId = id
		const res = await apiFetch(fetch, `/admin/bug-reports/${id}`, { headers: auth() }).catch(() => null)
		if (!res?.ok || openId !== id) { if (openId === id) actionError = tFn('abugs.load_error'); return }
		const j = await res.json()
		detail = j.report; duplicates = j.duplicates
		fixedIn = detail?.fixed_in ?? ''; note = detail?.note ?? ''; dupCode = detail?.duplicate_code ?? ''
		if (detail?.has_screenshot) {
			const img = await apiFetch(fetch, `/admin/bug-reports/${id}/screenshot`, { headers: auth() }).catch(() => null)
			if (img?.ok && openId === id) shotUrl = URL.createObjectURL(await img.blob())
		}
	}

	async function patch(body: Record<string, unknown>): Promise<boolean> {
		if (!detail) return false
		saving = 'saving'; actionError = ''
		const res = await apiFetch(fetch, `/admin/bug-reports/${detail.id}`, {
			method: 'PATCH', headers: { ...auth(), 'Content-Type': 'application/json' }, body: JSON.stringify(body),
		}).catch(() => null)
		if (!res?.ok) {
			saving = 'error'
			const j = await res?.json().catch(() => null)
			actionError = j?.code === 'BUG_REPORT_BAD_DUPLICATE' ? tFn('abugs.dup_error') : tFn('abugs.save_error')
			return false
		}
		const j = await res.json()
		const before = detail.status
		detail = { ...detail, status: j.status, fixed_in: j.fixed_in, duplicate_of: j.duplicate_of, note: j.note }
		saving = 'saved'
		if (before !== j.status) await load()
		return true
	}

	function setStatus(s: BugStatus) {
		if (!detail || s === detail.status) return
		if (s === 'duplicate') { detail = { ...detail, status: 'duplicate' }; return } // attend le numéro de l'original
		void patch({ status: s, ...(s === 'fixed' ? { fixed_in: fixedIn } : {}) })
	}

	async function remove() {
		if (!detail || !confirm(tFn('abugs.delete_confirm', { code: detail.code }))) return
		const res = await apiFetch(fetch, `/admin/bug-reports/${detail.id}`, { method: 'DELETE', headers: auth() }).catch(() => null)
		if (!res?.ok) { actionError = tFn('abugs.save_error'); return }
		closeDetail(); await load()
	}

	// ── Ce qu'on montre ───────────────────────────────────────────────────────
	function ago(iso: string): string {
		const diff = (Date.now() - new Date(iso).getTime()) / 1000
		const rtf = new Intl.RelativeTimeFormat($locale, { numeric: 'auto' })
		if (diff < 60) return rtf.format(0, 'second')
		if (diff < 3600) return rtf.format(-Math.floor(diff / 60), 'minute')
		if (diff < 86400) return rtf.format(-Math.floor(diff / 3600), 'hour')
		if (diff < 30 * 86400) return rtf.format(-Math.floor(diff / 86400), 'day')
		return new Date(iso).toLocaleDateString($locale, { day: 'numeric', month: 'short', year: 'numeric' })
	}
	const contractLabel = (c?: string) => (c === 'devil' ? tFn('abugs.contract_devil') : c === 'guild' ? tFn('abugs.contract_guild') : c ?? '')

	function gameRows(g: BugGame): Array<[string, string]> {
		return filled([
			[tFn('abugs.f_version'), detail?.game_version],
			[tFn('abugs.f_place'), g.place],
			[tFn('abugs.f_scene'), g.scene],
			[tFn('abugs.f_hero'), g.hero ? (g.level ? tFn('abugs.hero_level', { hero: g.hero, level: g.level }) : g.hero) : undefined],
			[tFn('abugs.f_hp'), g.hp],
			[tFn('abugs.f_contract'), g.contract ? contractLabel(g.contract) : undefined],
			[tFn('abugs.f_mode'), g.mode],
			[tFn('abugs.f_players'), g.players && g.players > 1 ? String(g.players) : undefined],
			[tFn('abugs.f_ping'), g.ping_ms ? `${g.ping_ms} ms` : undefined],
			[tFn('abugs.f_cycle'), g.wave],
			[tFn('abugs.f_playtime'), formatDuration(g.playtime_s, units)],
			[tFn('abugs.f_seed'), g.seed],
			[tFn('abugs.f_position'), g.position],
			[tFn('abugs.f_build'), g.build],
		])
	}
	function perfRows(g: BugGame): Array<[string, string]> {
		return filled([
			[tFn('abugs.f_fps'), g.fps],
			[tFn('abugs.f_fps_low'), g.fps_low],
			[tFn('abugs.f_enemies'), g.enemies],
			[tFn('abugs.f_mem'), formatMb(g.mem_mb, $locale, units)],
			[tFn('abugs.f_uptime'), formatDuration(g.uptime_s, units)],
		])
	}
	function machineRows(s: Record<string, string | number>): Array<[string, string]> {
		const n = (k: string) => (typeof s[k] === 'number' ? (s[k] as number) : undefined)
		const str = (k: string) => (typeof s[k] === 'string' ? (s[k] as string) : undefined)
		const join = (...p: Array<string | undefined>) => p.filter(Boolean).join(', ') || undefined
		return filled([
			[tFn('abugs.f_os'), str('os')],
			[tFn('abugs.f_cpu'), join(str('cpu'), n('cpu_cores') ? tFn('abugs.cores', { n: n('cpu_cores')! }) : undefined)],
			[tFn('abugs.f_ram'), formatMb(n('ram_mb'), $locale, units)],
			[tFn('abugs.f_gpu'), join(str('gpu'), formatMb(n('vram_mb'), $locale, units) || undefined)],
			[tFn('abugs.f_gpu_vendor'), str('gpu_vendor')],
			[tFn('abugs.f_gpu_api'), str('gpu_api')],
			[tFn('abugs.f_screen'), join(str('resolution'), n('refresh_hz') ? `${n('refresh_hz')} Hz` : undefined, str('fullscreen'))],
			[tFn('abugs.f_quality'), str('quality')],
			[tFn('abugs.f_language'), str('language')],
		])
	}

	async function copy(text: string, what: 'log' | 'all') {
		try { await navigator.clipboard.writeText(text); copied = what; setTimeout(() => (copied = ''), 1800) } catch { /* presse-papiers refusé */ }
	}
	function downloadLog() {
		if (!detail?.log) return
		const url = URL.createObjectURL(new Blob([detail.log], { type: 'text/plain;charset=utf-8' }))
		const a = document.createElement('a'); a.href = url; a.download = `${detail.code}-journal.txt`; a.click()
		setTimeout(() => URL.revokeObjectURL(url), 1000)
	}
	function copyAll() {
		if (!detail) return
		const text = reportAsText(detail, [
			[tFn('abugs.sec_game'), gameRows(detail.game)],
			[tFn('abugs.sec_perf'), perfRows(detail.game)],
			[tFn('abugs.sec_machine'), machineRows(detail.system)],
		], { description: tFn('abugs.sec_what'), steps: tFn('abugs.sec_before'), log: tFn('abugs.sec_log') })
		void copy(text, 'all')
	}

	const TABS: Array<BugStatus | 'all'> = [...BUG_STATUSES, 'all']
	const knownCodes = $derived(reports.filter((r) => r.id !== detail?.id && r.status !== 'duplicate').map((r) => r.code))
</script>

<svelte:head><title>{tFn('abugs.title')}</title></svelte:head>

<div class="bg">
	<header class="bg-head">
		<div>
			<h1>{tFn('abugs.title')}</h1>
			<p>{tFn('abugs.lead')}</p>
		</div>
		{#if !data.disabled}
			<button class="bg-help-btn" aria-expanded={helpOpen} onclick={() => (helpOpen = !helpOpen)}>
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/></svg>
				{tFn('abugs.help_btn')}
			</button>
		{/if}
	</header>

	{#if data.disabled}
		<div class="bg-empty">
			<strong>{tFn('abugs.disabled_title')}</strong>
			<p>{tFn('abugs.disabled_text')}</p>
		</div>
	{:else}
		{#if helpOpen}
			<ol class="bg-help">
				<li><h2>{tFn('abugs.help_1_title')}</h2><p>{tFn('abugs.help_1_text')}</p></li>
				<li><h2>{tFn('abugs.help_2_title')}</h2><p>{tFn('abugs.help_2_text')}</p></li>
				<li><h2>{tFn('abugs.help_3_title')}</h2><p>{tFn('abugs.help_3_text')}</p></li>
			</ol>
		{/if}

		<div class="bg-tabs" role="tablist">
			{#each TABS as s (s)}
				<button role="tab" aria-selected={tab === s} class:on={tab === s} onclick={() => setTab(s)}>
					{tFn(`abugs.tab_${s}`)}<b>{counts[s] ?? 0}</b>
				</button>
			{/each}
		</div>

		<div class="bg-filters">
			<label class="bg-search">
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
				<span class="sr-only">{tFn('abugs.search_label')}</span>
				<input type="search" bind:value={search} oninput={onSearch} placeholder={tFn('abugs.search_ph')} />
			</label>
			<select bind:value={version} onchange={() => load()} aria-label={tFn('abugs.version_label')}>
				<option value="">{tFn('abugs.version_all')}</option>
				{#each versions as v (v)}<option value={v}>{v}</option>{/each}
			</select>
			<select bind:value={party} onchange={() => load()} aria-label={tFn('abugs.party_label')}>
				<option value="">{tFn('abugs.party_all')}</option>
				<option value="solo">{tFn('abugs.party_solo')}</option>
				<option value="coop">{tFn('abugs.party_coop')}</option>
			</select>
			<select bind:value={contract} onchange={() => load()} aria-label={tFn('abugs.contract_label')}>
				<option value="">{tFn('abugs.contract_all')}</option>
				<option value="guild">{tFn('abugs.contract_guild')}</option>
				<option value="devil">{tFn('abugs.contract_devil')}</option>
			</select>
			<div class="bg-chips">
				{#each BUG_CATEGORIES as c (c)}
					<button class="bg-chip" class:on={cats.has(c)} aria-pressed={cats.has(c)} style="--c:{CAT_COLOR[c]}" onclick={() => toggleCat(c)}><i></i>{tFn(`abugs.cat_${c}`)}</button>
				{/each}
			</div>
		</div>

		{#if failed}
			<p class="bg-error" role="alert">{tFn('abugs.load_error')} <button onclick={() => load()}>{tFn('abugs.retry')}</button></p>
		{/if}

		<div class="bg-list" aria-busy={loading}>
			{#each reports as r (r.id)}
				{@const place = placeOf(r.game)}
				<article class="bg-rep" class:open={openId === r.id} style="--c:{CAT_COLOR[r.category]}">
					<button class="bg-row" aria-expanded={openId === r.id} onclick={() => toggle(r.id)}>
						<span class="bg-ico" title={tFn(`abugs.cat_${r.category}`)}>
							<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={CAT_ICON[r.category]}/></svg>
							<span class="sr-only">{tFn(`abugs.cat_${r.category}`)}</span>
						</span>
						<span class="bg-main">
							<span class="bg-t1">
								{#if r.status === 'new'}<span class="bg-new" title={tFn('abugs.status_new')}></span>{/if}
								<strong>{r.title}</strong>
							</span>
							<span class="bg-t2">
								<span class="bg-tag bg-id">{r.code}</span>
								<span class="bg-tag">{r.game_version}</span>
								{#if place}<span class="bg-tag">{place}</span>{/if}
								{#if r.game.wave}<span class="bg-tag" title={tFn('abugs.cycle_hint')}>{tFn('abugs.cycle', { n: r.game.wave })}</span>{/if}
								{#if r.game.players && r.game.players > 1}<span class="bg-tag">{tFn('abugs.coop_of', { n: r.game.players })}</span>{/if}
								{#if r.game.contract === 'devil'}<span class="bg-tag bg-devil">{tFn('abugs.contract_devil')}</span>{/if}
								{#if r.gpu}<span class="bg-tag">{r.gpu}</span>{/if}
								{#if r.status === 'fixed'}<span class="bg-tag bg-fixed">{r.fixed_in ? tFn('abugs.fixed_in', { v: r.fixed_in }) : tFn('abugs.status_fixed')}</span>{/if}
								{#if r.status === 'duplicate' && r.duplicate_code}<span class="bg-tag">{tFn('abugs.dup_of', { code: r.duplicate_code })}</span>{/if}
							</span>
						</span>
						<span class="bg-side">
							{#if r.players > 1}<span class="bg-many">{tFn('abugs.reported_by', { n: r.players })}</span>{/if}
							<span class="bg-freq bg-freq--{r.frequency}">{tFn(`abugs.freq_${r.frequency}`)}</span>
							<span class="bg-att">
								{#if r.has_screenshot}<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" role="img" aria-label={tFn('abugs.has_shot')}><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 8"/></svg>{/if}
								{#if r.has_log}<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" role="img" aria-label={tFn('abugs.has_log')}><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/></svg>{/if}
							</span>
							<time datetime={r.created_at}>{ago(r.created_at)}</time>
							<svg class="bg-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
						</span>
					</button>

					{#if openId === r.id}
						<div class="bg-body">
							{#if !detail}
								<p class="bg-muted">{actionError || tFn('abugs.loading')}</p>
							{:else}
								{@const g = detail.game}
								<div class="bg-left">
									<section><h3>{tFn('abugs.sec_what')}</h3><p class="bg-text">{detail.description}</p></section>
									<section><h3>{tFn('abugs.sec_before')}</h3>
										{#if detail.steps}<p class="bg-text">{detail.steps}</p>{:else}<p class="bg-muted">{tFn('abugs.not_given')}</p>{/if}
									</section>
									<section><h3>{tFn('abugs.sec_shot')}</h3>
										{#if shotUrl}
											<button class="bg-shot-btn" onclick={() => (zoom = true)} aria-label={tFn('abugs.shot_zoom')}><img class="bg-shot" src={shotUrl} alt={tFn('abugs.shot_alt')} /></button>
										{:else if detail.has_screenshot}<p class="bg-muted">{tFn('abugs.loading')}</p>
										{:else}<p class="bg-muted">{tFn('abugs.no_shot')}</p>{/if}
									</section>
									<section><h3>{tFn('abugs.sec_log')}</h3>
										{#if detail.log}
											<!-- Une zone qui défile doit se joindre au clavier (sinon le journal est illisible sans souris) -->
											<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
											<div class="bg-log" tabindex="0" role="region" aria-label={tFn('abugs.sec_log')}>
												{#each detail.log.split('\n') as line, i (i)}<div class={logLineKind(line)}>{line || ' '}</div>{/each}
											</div>
											<div class="bg-log-bar">
												<button class="bg-btn" onclick={() => copy(detail!.log!, 'log')}>{copied === 'log' ? tFn('abugs.copied') : tFn('abugs.copy_log')}</button>
												<button class="bg-btn" onclick={downloadLog}>{tFn('abugs.download_log')}</button>
												<span class="bg-hint">{tFn('abugs.log_hint')}</span>
											</div>
										{:else}<p class="bg-muted">{tFn('abugs.no_log')}</p>{/if}
									</section>
								</div>

								<aside class="bg-aside">
									<div class="bg-card">
										<h3>{tFn('abugs.sec_status')}</h3>
										<div class="bg-seg">
											{#each BUG_STATUSES as s (s)}
												<button class:on={detail.status === s} aria-pressed={detail.status === s} style="--s:{STATUS_COLOR[s]}" onclick={() => setStatus(s)}><i></i>{tFn(`abugs.status_${s}`)}</button>
											{/each}
										</div>
										{#if detail.status === 'fixed'}
											<label class="bg-extra">{tFn('abugs.fixed_in_label')}
												<input bind:value={fixedIn} maxlength="32" placeholder={detail.game_version} onchange={() => patch({ status: 'fixed', fixed_in: fixedIn })} />
											</label>
										{/if}
										{#if detail.status === 'duplicate'}
											<form class="bg-extra" onsubmit={(e) => { e.preventDefault(); void patch({ status: 'duplicate', duplicate_code: dupCode }) }}>
												<label for="bg-dup">{tFn('abugs.dup_label')}</label>
												<div class="bg-inline">
													<input id="bg-dup" bind:value={dupCode} list="bg-codes" maxlength="16" placeholder={tFn('abugs.dup_ph')} />
													<button class="bg-btn" type="submit">{tFn('abugs.dup_save')}</button>
												</div>
												<datalist id="bg-codes">{#each knownCodes as c (c)}<option value={c}></option>{/each}</datalist>
											</form>
										{/if}
										{#if duplicates.length}
											<p class="bg-hint">{tFn('abugs.dups_here', { list: duplicates.map((d) => d.code).join(', ') })}</p>
										{/if}
										<p class="bg-save" aria-live="polite">
											{#if saving === 'saving'}{tFn('abugs.saving')}{:else if saving === 'saved'}{tFn('abugs.saved')}{/if}
											{#if actionError}<span class="bg-bad">{actionError}</span>{/if}
										</p>
									</div>

									{#if gameRows(g).length}
										<div class="bg-card"><h3>{tFn('abugs.sec_game')}</h3>
											<dl>{#each gameRows(g) as [k, v] (k)}<dt>{k}</dt><dd class:bg-devil-t={k === tFn('abugs.f_contract') && g.contract === 'devil'} title={k === tFn('abugs.f_cycle') ? tFn('abugs.cycle_hint') : undefined}>{v}</dd>{/each}</dl>
										</div>
									{/if}
									{#if perfRows(g).length}
										<div class="bg-card"><h3>{tFn('abugs.sec_perf')}</h3>
											<dl>{#each perfRows(g) as [k, v] (k)}<dt>{k}</dt><dd class:bg-bad={(k === tFn('abugs.f_fps') && fpsIsBad(g.fps)) || (k === tFn('abugs.f_fps_low') && fpsIsBad(g.fps_low))}>{v}</dd>{/each}</dl>
										</div>
									{/if}
									<div class="bg-card"><h3>{tFn('abugs.sec_machine')}</h3>
										{#if machineRows(detail.system).length}
											<dl>{#each machineRows(detail.system) as [k, v] (k)}<dt>{k}</dt><dd>{v}</dd>{/each}</dl>
										{:else}<p class="bg-muted">{tFn('abugs.no_machine')}</p>{/if}
									</div>
									<div class="bg-card"><h3>{tFn('abugs.sec_player')}</h3>
										{#if detail.contact}<p class="bg-contact">{tFn('abugs.contact_left')} <strong>{detail.contact}</strong></p>{/if}
										<p class="bg-anon">{detail.contact ? tFn('abugs.contact_yes') : tFn('abugs.contact_no')}</p>
									</div>
									<div class="bg-card"><h3><label for="bg-note">{tFn('abugs.sec_note')}</label></h3>
										<textarea id="bg-note" bind:value={note} maxlength="4000" placeholder={tFn('abugs.note_ph')} onchange={() => patch({ note })}></textarea>
									</div>
									<div class="bg-actions">
										<button class="bg-btn" onclick={copyAll}>{copied === 'all' ? tFn('abugs.copied') : tFn('abugs.copy_all')}</button>
										<button class="bg-btn bg-btn--danger" onclick={remove}>{tFn('abugs.delete')}</button>
									</div>
								</aside>
							{/if}
						</div>
					{/if}
				</article>
			{:else}
				{#if !failed && !loading}
					<div class="bg-empty">
						<strong>{counts.all === 0 ? tFn('abugs.empty_title') : tFn('abugs.empty_filtered_title')}</strong>
						<p>{counts.all === 0 ? tFn('abugs.empty_text') : tFn('abugs.empty_filtered_text')}</p>
					</div>
				{/if}
			{/each}
		</div>
		{#if more}
			<button class="bg-btn bg-more" disabled={loading} onclick={() => load(true)}>{tFn('abugs.more')}</button>
		{/if}
	{/if}
</div>

<svelte:window onkeydown={(e) => { if (zoom && e.key === 'Escape') zoom = false }} />

{#if zoom && shotUrl}
	<button class="bg-zoom" onclick={() => (zoom = false)} aria-label={tFn('abugs.shot_close')}><img src={shotUrl} alt={tFn('abugs.shot_alt')} /></button>
{/if}

<style>
	.bg { max-width: 1240px; color: var(--nx-text); }
	.bg-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 20px; flex-wrap: wrap; }
	.bg-head h1 { margin: 0; font-size: 1.5rem; font-weight: 750; letter-spacing: -.02em; display: flex; align-items: center; gap: 12px; }
	.bg-head h1::before { content: ''; width: 4px; height: 24px; background: var(--nx-header-accent); }
	.bg-head p { margin: 6px 0 0 16px; color: var(--nx-text-muted); max-width: 64ch; }
	.bg-help-btn { display: inline-flex; align-items: center; gap: 8px; padding: 8px 14px; border-radius: 8px; border: 1px solid var(--nx-border); background: none; color: var(--nx-text); cursor: pointer; }
	.bg-help-btn svg { width: 16px; height: 16px; }
	.bg-help-btn:hover { border-color: var(--nx-header-accent); }
	.bg-help { list-style: none; counter-reset: s; margin: 18px 0 0; padding: 18px 20px; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px; background: var(--nx-surface); border: 1px solid var(--nx-border); border-radius: 10px; }
	.bg-help li { counter-increment: s; }
	.bg-help li::before { content: counter(s); display: inline-grid; place-items: center; width: 24px; height: 24px; border-radius: 50%; background: var(--nx-header-accent); color: var(--nx-on-accent, #111); font-weight: 800; font-size: .8rem; margin-bottom: 8px; }
	.bg-help h2 { margin: 0 0 4px; font-size: .95rem; }
	.bg-help p { margin: 0; font-size: .875rem; color: var(--nx-text-muted); }

	.bg-tabs { display: flex; gap: 4px; margin-top: 24px; border-bottom: 1px solid var(--nx-border); overflow-x: auto; }
	.bg-tabs button { background: none; border: 0; border-bottom: 2px solid transparent; padding: 10px 14px; color: var(--nx-text-muted); cursor: pointer; white-space: nowrap; font-weight: 500; }
	.bg-tabs b { margin-left: 6px; font-size: .8rem; padding: 1px 7px; border-radius: 999px; background: color-mix(in srgb, var(--nx-text) 10%, transparent); color: var(--nx-text); }
	.bg-tabs button.on { color: var(--nx-text); border-bottom-color: var(--nx-header-accent); }
	.bg-tabs button.on b { background: var(--nx-header-accent); color: var(--nx-on-accent, #111); }

	.bg-filters { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin: 16px 0 14px; }
	.bg-search { flex: 1 1 260px; display: flex; align-items: center; gap: 8px; padding: 0 12px; border: 1px solid var(--nx-border); border-radius: 8px; background: var(--nx-surface); }
	.bg-search svg { width: 16px; height: 16px; color: var(--nx-text-muted); flex: none; }
	.bg-search input { flex: 1; border: 0; background: none; color: var(--nx-text); padding: 9px 0; outline: none; min-width: 0; }
	.bg-search:focus-within { border-color: var(--nx-header-accent); }
	.bg-filters select { padding: 9px 10px; border: 1px solid var(--nx-border); border-radius: 8px; background: var(--nx-surface); color: var(--nx-text); }
	.bg-chips { display: flex; flex-wrap: wrap; gap: 6px; }
	.bg-chip { display: inline-flex; align-items: center; gap: 6px; padding: 5px 11px; border-radius: 999px; border: 1px solid var(--nx-border); background: var(--nx-surface); color: var(--nx-text-muted); font-size: .8125rem; cursor: pointer; }
	.bg-chip i { width: 8px; height: 8px; border-radius: 50%; background: var(--c); }
	.bg-chip.on { color: var(--nx-text); border-color: var(--c); background: color-mix(in srgb, var(--c) 12%, var(--nx-surface)); }

	.bg-error { color: var(--nx-bad); }
	.bg-error button { margin-left: 8px; text-decoration: underline; background: none; border: 0; color: inherit; cursor: pointer; }

	.bg-list { display: flex; flex-direction: column; gap: 8px; }
	.bg-rep { background: var(--nx-surface); border: 1px solid var(--nx-border); border-radius: 10px; overflow: hidden; }
	.bg-rep.open { border-color: color-mix(in srgb, var(--nx-header-accent) 55%, var(--nx-border)); }
	.bg-row { width: 100%; display: grid; grid-template-columns: 42px minmax(0, 1fr) auto; gap: 14px; align-items: center; padding: 12px 16px; background: none; border: 0; color: inherit; text-align: left; cursor: pointer; }
	.bg-row:focus-visible { outline: 2px solid var(--nx-header-accent); outline-offset: -2px; }
	.bg-ico { width: 42px; height: 42px; border-radius: 8px; display: grid; place-items: center; color: var(--c); background: color-mix(in srgb, var(--c) 16%, transparent); }
	.bg-ico svg { width: 20px; height: 20px; }
	.bg-main { min-width: 0; }
	.bg-t1 { display: flex; align-items: center; gap: 10px; min-width: 0; }
	.bg-t1 strong { font-weight: 650; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
	.bg-new { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--nx-header-accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--nx-header-accent) 25%, transparent); }
	.bg-t2 { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 5px; }
	.bg-tag { font-size: .75rem; color: var(--nx-text-muted); background: color-mix(in srgb, var(--nx-text) 7%, transparent); border-radius: 4px; padding: 1px 7px; white-space: nowrap; max-width: 260px; overflow: hidden; text-overflow: ellipsis; }
	.bg-id { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--nx-text); }
	.bg-devil, .bg-devil-t { color: var(--nx-bad) !important; }
	.bg-fixed { color: var(--nx-ok); }
	.bg-side { display: flex; align-items: center; gap: 14px; font-size: .8125rem; color: var(--nx-text-muted); white-space: nowrap; }
	.bg-many { color: var(--nx-header-accent); font-weight: 600; }
	.bg-freq { padding: 2px 9px; border-radius: 999px; border: 1px solid var(--nx-border); }
	.bg-freq--always { border-color: color-mix(in srgb, var(--nx-bad) 60%, transparent); color: var(--nx-bad); }
	.bg-att { display: flex; gap: 6px; }
	.bg-att svg { width: 16px; height: 16px; opacity: .75; }
	.bg-chev { width: 18px; height: 18px; transition: transform .2s; }
	.bg-rep.open .bg-chev { transform: rotate(90deg); color: var(--nx-header-accent); }

	.bg-body { border-top: 1px solid var(--nx-border); padding: 20px; display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 24px; }
	.bg-left section { margin-bottom: 20px; }
	.bg-body h3 { margin: 0 0 6px; font-size: .8125rem; font-weight: 600; color: var(--nx-text-muted); }
	.bg-text { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
	.bg-muted { margin: 0; color: var(--nx-text-muted); font-size: .875rem; }
	.bg-shot-btn { padding: 0; border: 0; background: none; cursor: zoom-in; display: block; max-width: 560px; width: 100%; }
	.bg-shot { display: block; width: 100%; border-radius: 8px; border: 1px solid var(--nx-border); }
	.bg-log { background: #0b0812; color: #cfc8de; border: 1px solid var(--nx-border); border-radius: 8px; font: 12.5px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace; max-height: 300px; overflow: auto; padding: 10px 0; }
	.bg-log div { padding: 0 12px; white-space: pre; }
	.bg-log :global(.err) { background: rgb(255 107 107 / .12); color: #ffc2c2; box-shadow: inset 3px 0 0 #ff6b6b; }
	.bg-log :global(.warn) { color: #ffd98f; }
	.bg-log-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 8px; }
	.bg-hint { color: var(--nx-text-muted); font-size: .78rem; margin: 8px 0 0; }
	.bg-btn { display: inline-flex; align-items: center; gap: 6px; padding: 7px 12px; border-radius: 6px; border: 1px solid var(--nx-border); background: color-mix(in srgb, var(--nx-text) 5%, var(--nx-surface)); color: var(--nx-text); font-size: .8125rem; cursor: pointer; }
	.bg-btn:hover { border-color: var(--nx-header-accent); }
	.bg-btn--danger { color: var(--nx-bad); }
	.bg-btn--danger:hover { border-color: var(--nx-bad); }
	.bg-more { margin: 14px auto 0; display: flex; }

	.bg-card { background: color-mix(in srgb, var(--nx-text) 4%, var(--nx-surface)); border: 1px solid var(--nx-border); border-radius: 10px; padding: 14px; margin-bottom: 12px; }
	.bg-card h3 { margin-bottom: 10px; }
	.bg-seg { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; }
	.bg-seg button { display: flex; align-items: center; justify-content: center; gap: 7px; padding: 8px; border-radius: 6px; border: 1px solid var(--nx-border); background: var(--nx-surface); color: var(--nx-text); font-size: .85rem; cursor: pointer; }
	.bg-seg i { width: 8px; height: 8px; border-radius: 50%; background: var(--s); }
	.bg-seg button.on { border-color: var(--s); background: color-mix(in srgb, var(--s) 15%, var(--nx-surface)); font-weight: 600; }
	.bg-extra { display: block; margin-top: 10px; font-size: .8rem; color: var(--nx-text-muted); }
	.bg-extra input { display: block; width: 100%; margin-top: 4px; padding: 7px 10px; border: 1px solid var(--nx-border); border-radius: 6px; background: var(--nx-surface); color: var(--nx-text); }
	.bg-inline { display: flex; gap: 6px; margin-top: 4px; }
	.bg-inline input { margin-top: 0; }
	.bg-save { margin: 8px 0 0; font-size: .78rem; color: var(--nx-text-muted); min-height: 1em; }
	.bg-bad { color: var(--nx-bad); }
	.bg-card dl { margin: 0; display: grid; grid-template-columns: 104px minmax(0, 1fr); gap: 7px 12px; font-size: .85rem; }
	.bg-card dt { color: var(--nx-text-muted); }
	.bg-card dd { margin: 0; overflow-wrap: anywhere; }
	.bg-contact { margin: 0 0 6px; }
	.bg-anon { margin: 0; font-size: .8125rem; color: var(--nx-text-muted); }
	.bg-card textarea { width: 100%; min-height: 76px; padding: 8px 10px; border: 1px solid var(--nx-border); border-radius: 6px; background: var(--nx-surface); color: var(--nx-text); resize: vertical; font: inherit; }
	.bg-actions { display: flex; flex-wrap: wrap; gap: 8px; }

	.bg-empty { text-align: center; padding: 48px 20px; color: var(--nx-text-muted); background: var(--nx-surface); border: 1px dashed var(--nx-border); border-radius: 10px; margin-top: 16px; }
	.bg-empty strong { display: block; color: var(--nx-text); font-size: 1.05rem; margin-bottom: 4px; }
	.bg-empty p { margin: 0; }
	.bg-zoom { position: fixed; inset: 0; z-index: 90; display: grid; place-items: center; background: rgb(0 0 0 / .85); border: 0; cursor: zoom-out; }
	.bg-zoom img { max-width: 92vw; max-height: 88vh; border-radius: 8px; }
	.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

	@media (max-width: 1100px) { .bg-body { grid-template-columns: minmax(0, 1fr); } }
	@media (max-width: 820px) {
		.bg-help { grid-template-columns: 1fr; }
		.bg-row { grid-template-columns: 36px minmax(0, 1fr); padding: 12px; }
		.bg-ico { width: 36px; height: 36px; }
		.bg-side { grid-column: 2; flex-wrap: wrap; gap: 8px; }
		.bg-body { padding: 14px; }
	}
	@media (prefers-reduced-motion: reduce) { .bg-chev { transition: none; } }
</style>
