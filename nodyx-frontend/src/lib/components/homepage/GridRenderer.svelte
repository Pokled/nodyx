<script lang="ts">
	import { hexToRgbTriplet } from '$lib/types/homepage'
	import type { GridLayout, GridTheme, GridRow, GridColumn } from '$lib/types/homepage'
	import { DEFAULT_THEME, autoSpanMd, autoSpanSm } from '$lib/types/homepage'
	import { PLUGIN_REGISTRY } from './plugins'
	import DynamicWidget from './DynamicWidget.svelte'
	import { provideFollowAmbiance } from './followAmbiance'
	import type { AmbiancePalette } from '$lib/shellTheme'
	import ExtensionSurface from '$lib/components/ExtensionSurface.svelte'
	import { extensionIndex, type PublicExtension } from './extensionCatalog'
	import { t as i18n } from '$lib/i18n'   // `t` est déjà utilisé pour le thème
	import type { Snippet } from 'svelte'
	import { blockAnchors } from '$lib/homepage/blockAnchors'
	import { columnsForMember } from '$lib/homepage/visitorOnly'

	const tFn = $derived($i18n)

	interface Props {
		layout:           GridLayout
		theme?:           Partial<GridTheme>
		instance?:        Record<string, unknown>
		user?:            Record<string, unknown> | null
		installedWidgets?: Record<string, { entry: string; [k: string]: unknown }>
		extensions?:       PublicExtension[]
		// Mode édition : affiche overlays, handles, slots vides
		editMode?:         boolean
		// Callbacks édition
		onRowDragStart?:   (e: PointerEvent, rowId: string) => void
		onColClick?:       (rowId: string, colId: string) => void
		onAddWidget?:      (rowId: string, colId: string) => void
		onRowSettings?:    (rowId: string) => void
		onRowDelete?:      (rowId: string) => void
		onResizeStart?:    (e: PointerEvent, rowId: string, colIdx: number) => void
		// Highlight pour drag feedback
		dragOverRowId?:    string | null
		selectedColKey?:   string | null  // 'rowId:colId'
		/** Palette de l'ambiance (sombre), utilisée si le thème « suit l'ambiance ». */
		ambiance?:         AmbiancePalette | null
		/** Nouvel éditeur (lot L1a) : l'habillage d'un bloc (contour, nom, outils), posé par
		 *  l'éditeur sur chaque colonne. La page s'affiche sinon comme pour les visiteurs. */
		blockChrome?:      Snippet<[GridColumn]>
		/** Nouvel éditeur (lot L1b) : posé sous chaque rangée sauf la dernière (« Ajouter un bloc ici »). */
		betweenRows?:      Snippet<[GridRow]>
	}

	let {
		layout,
		theme = {},
		instance = {},
		user = null,
		installedWidgets = {},
		extensions = [],
		editMode = false,
		onRowDragStart,
		onColClick,
		onAddWidget,
		onRowSettings,
		onRowDelete,
		onResizeStart,
		dragOverRowId = null,
		selectedColKey = null,
		ambiance = null,
		blockChrome,
		betweenRows,
	}: Props = $props()

	// « Suivre l'ambiance » : TOUTE la palette (accent, textes, cartes,
	// bordures) vient de l'écran Apparence, et le fond s'efface pour laisser
	// voir la feuille (qui suit elle aussi l'ambiance). Sans palette fournie,
	// rien ne change.
	const t = $derived.by(() => {
		const base = { ...DEFAULT_THEME, ...theme } as GridTheme
		if (!base.follow_ambiance || !ambiance) return base
		// Ambiance v2 : la base de design donne aussi la police, l'arrondi et la
		// bordure ; cartes à plat (bordure, pas d'ombre), comme les planches.
		if (ambiance.design) return {
			...base,
			primary: ambiance.accent, accent: ambiance.accent, link_color: ambiance.accent,
			text_primary: ambiance.text, text_secondary: ambiance.muted,
			card_bg: ambiance.card, border_color: ambiance.border, bg: 'transparent',
			font_family: 'var(--nx-font)', border_radius: 'var(--nx-r-panneau)', border_width: 'var(--nx-bord)', shadow: 'none',
		}
		return {
			...base,
			primary: ambiance.accent, accent: ambiance.accent, link_color: ambiance.accent,
			text_primary: ambiance.text, text_secondary: ambiance.muted,
			card_bg: ambiance.card, border_color: ambiance.border, bg: 'transparent',
		}
	})

	// Les widgets à couleur propre lisent cet état (followAmbiance.ts).
	provideFollowAmbiance(() => !!t.follow_ambiance && !!ambiance)

	// ── CSS custom properties thème ──────────────────────────────────────────
	const design = $derived(!!t.follow_ambiance && !!ambiance?.design)
	const cssVars = $derived([
		`--np: ${t.primary}`,
		`--na: ${t.accent}`,
		// Triplets RGB pour les widgets natifs qui composent des rgb(var(--x) / alpha)
		// (glows, dégradés translucides) — même technique que --nx-*-rgb dans app.css.
		`--np-rgb: ${design ? 'var(--nx-header-accent-rgb)' : hexToRgbTriplet(t.primary)}`,
		`--na-rgb: ${design ? 'var(--nx-header-accent-rgb)' : hexToRgbTriplet(t.accent)}`,
		`--nl: ${t.link_color}`,
		`--nl-rgb: ${design ? 'var(--nx-header-accent-rgb)' : hexToRgbTriplet(t.link_color)}`,
		`--nb: ${t.bg}`,
		`--nc: ${t.card_bg}`,
		`--nborder: ${t.border_color}`,
		`--nbw: ${t.border_width}`,
		`--nr: ${t.border_radius}`,
		`--nfont: ${t.font_family}, Inter, sans-serif`,
		`--nfs: ${t.font_size_base}`,
		`--nfwh: ${t.font_weight_heading}`,
		`--nt: ${t.text_primary}`,
		`--ntm: ${t.text_secondary}`,
		`--nsh: ${t.shadow}`,
	].join('; '))

	// ── Fond d'une section (base de design v2) ─────────────────────────────
	// Un bloc seul dans sa rangée peut avoir un fond clair ou sombre : il s'applique à toute
	// la rangée, d'un bord à l'autre. Seulement quand la grille suit la base de design.
	function rowFondClass(row: GridRow): string {
		if (!design) return ''
		const ws = columnsFor(row).filter(c => c.widget)
		const f = ws.length === 1 ? ws[0].fond : undefined
		return f === 'sombre' ? 'gr-row--fond gr-row--fond-sombre nx-band-dark' : f === 'clair' ? 'gr-row--fond gr-row--fond-clair' : ''
	}

	// ── Helpers span responsive ──────────────────────────────────────────────
	function colSpanMd(col: GridColumn): number {
		return col.span_md ?? autoSpanMd(col.span)
	}
	function colSpanSm(col: GridColumn): number {
		return col.span_sm ?? autoSpanSm(col.span)
	}

	// ── Rendu widget ────────────────────────────────────────────────────────
	function getPlugin(widgetType: string) {
		return PLUGIN_REGISTRY[widgetType] ?? null
	}
	function getDynamic(widgetType: string) {
		return installedWidgets[widgetType] ?? null
	}

	// Surfaces d'extension, resolues par identifiant prefixe `ext:<ext>:<surface>`.
	const extIndex = $derived(extensionIndex(extensions))
	function getExtension(widgetType: string) {
		return extIndex[widgetType] ?? null
	}

	function colKey(row: GridRow, col: GridColumn) {
		return `${row.id}:${col.id}`
	}

	// Un membre connecté ne voit pas les blocs faits pour les visiteurs (« Rejoins la
	// communauté ») ; l'éditeur, lui, montre toujours tous les blocs.
	function columnsFor(row: GridRow): GridColumn[] {
		if (editMode || blockChrome || !user) return row.columns
		return columnsForMember(row.columns)
	}

	// L'ancre de chaque bloc (/#vitrine) : même calcul que l'éditeur, qui l'affiche
	const anchors = $derived(blockAnchors((layout?.rows ?? []).flatMap(r => r.columns ?? [])))
</script>

<!-- Injecter les CSS vars thème sur le conteneur racine -->
<div class="gr-root" class:gr-design={design && !editMode} style="{cssVars}; background: var(--nb); font-family: var(--nfont); font-size: var(--nfs); color: var(--nt)">
	{#each layout.rows as row, rowIdx (row.id)}
		<!-- ── ROW ─────────────────────────────────────────────────────────── -->
		<div
			class="gr-row {rowFondClass(row)}"
			class:gr-row--edit={editMode}
			class:gr-row--dragover={dragOverRowId === row.id}
			style="
				gap: {row.gap};
				padding-top: {editMode ? '28px' : row.padding_y};
				padding-bottom: {row.padding_y};
				{row.bg_override ? `background: ${row.bg_override};` : ''}
			"
			data-row-id={row.id}
		>
			{#if editMode}
				<!-- ── Barre de contrôle row (inside, top) ── -->
				<div class="gr-row-bar">
					<button
						class="gr-row-bar-handle"
						title={tFn('grid_renderer.move_row')}
						onpointerdown={(e) => onRowDragStart?.(e, row.id)}
					>{tFn('grid_renderer.drag')}</button>
					<div class="gr-row-bar-actions">
						<button class="gr-row-btn" title={tFn('grid_renderer.settings')} onclick={() => onRowSettings?.(row.id)}>⚙</button>
						<button class="gr-row-btn gr-row-btn--del" title={tFn('grid_renderer.delete')} onclick={() => onRowDelete?.(row.id)}>✕</button>
					</div>
				</div>
			{/if}

			{#each columnsFor(row) as col, colIdx (col.id)}
				{@const plugin  = col.widget ? getPlugin(col.widget) : null}
				{@const dynamic = col.widget ? getDynamic(col.widget) : null}
				{@const ext     = col.widget ? getExtension(col.widget) : null}
				{@const isSelected = selectedColKey === colKey(row, col)}

				<!-- ── COLUMN ──────────────────────────────────────────────── -->
				<div
					class="gr-col"
					class:gr-col--edit={editMode}
					class:gr-col--empty={!col.widget && editMode}
					class:gr-col--selected={isSelected}
					class:hide-mobile={col.hide_mobile}
					class:hide-tablet={col.hide_tablet}
					class:gr-col--chrome={!!blockChrome}
					class:gr-col--hidden={!!blockChrome && col.hidden}
					data-block={blockChrome ? col.id : undefined}
					id={!editMode && !col.hidden ? anchors[col.id] : undefined}
					style="
						--col-span: {col.span};
						--col-span-md: {colSpanMd(col)};
						--col-span-sm: {colSpanSm(col)};
					"
					onclick={() => editMode && col.widget && onColClick?.(row.id, col.id)}
					role={editMode && col.widget ? 'button' : undefined}
				>
					{#if col.hidden && !blockChrome}
						<!-- Masqué par l'éditeur : rien pour les visiteurs, la place reste -->
					{:else if plugin}
						<plugin.component
							config={col.config}
							{instance}
							{user}
							title={col.title}
						/>
					{:else if ext}
						<ExtensionSurface
							extensionId={ext.extensionId}
							version={ext.version}
							surface={`widget:${ext.surfaceId}`}
							entry={ext.entry}
							label={ext.label}
							config={col.config ?? {}}
							messages={ext.messages}
							defaultHeight={ext.defaultHeight}
							{instance}
						/>
					{:else if dynamic}
						<DynamicWidget
							widgetId={col.widget ?? ''}
							entry={dynamic.entry}
							config={col.config}
							{instance}
							{user}
							title={col.title}
						/>
					{:else if editMode}
						<!-- Colonne vide en mode éditeur -->
						<button class="gr-col-empty-btn" onclick={() => onAddWidget?.(row.id, col.id)}>
							<span class="gr-col-empty-icon">＋</span>
							<span class="gr-col-empty-label">{tFn('grid_renderer.add_widget')}</span>
							<span class="gr-col-empty-hint">span {col.span}/12</span>
						</button>
					{/if}

					{#if blockChrome}{@render blockChrome(col)}{/if}

					{#if editMode && col.widget}
						<!-- Badge edit/supprimer sur le widget -->
						<div class="gr-col-overlay">
							<button class="gr-col-overlay-btn" onclick={(e) => { e.stopPropagation(); onColClick?.(row.id, col.id) }}>⚙ Config</button>
							<button class="gr-col-overlay-btn gr-col-overlay-btn--add" onclick={(e) => { e.stopPropagation(); onAddWidget?.(row.id, col.id) }}>{tFn('grid_renderer.change')}</button>
						</div>
					{/if}

					{#if editMode && colIdx < row.columns.length - 1}
						<!-- Poignée resize — à l'intérieur de la colonne, bord droit, abs positionné
						     → hors du flux CSS Grid, n'occupe pas de cellule -->
						<button
							class="gr-resize-handle"
							title={tFn('grid_renderer.resize_cols')}
							onpointerdown={(e) => { e.stopPropagation(); onResizeStart?.(e, row.id, colIdx) }}
						>◀▶</button>
					{/if}
				</div>
			{/each}
			{#if betweenRows && rowIdx < layout.rows.length - 1}{@render betweenRows(row)}{/if}
		</div>
	{/each}
</div>

<style>
	/* ── Root ──────────────────────────────────────────────────────────────── */
	.gr-root {
		width: 100%;
		overflow-x: hidden;
	}

	/* ── Row ───────────────────────────────────────────────────────────────── */
	.gr-row {
		display: grid;
		grid-template-columns: repeat(12, 1fr);
		width: 100%;
		min-width: 0;
		position: relative; /* ancre pour gr-row-handle et gr-row-actions (absolus) */
		transition: outline 0.15s;
	}

	.gr-row--edit {
		outline: 1px dashed rgba(167,139,250,.2);
		outline-offset: 2px;
	}
	.gr-row--edit:hover {
		outline-color: rgba(167,139,250,.5);
	}
	.gr-row--dragover {
		outline: 2px solid var(--nx-accent-2-soft) !important;
		background: rgba(167,139,250,.05) !important;
	}

	/* ── Row control bar (inside, top) ────────────────────────────────────── */
	.gr-row-bar {
		position: absolute;
		top: 0; left: 0; right: 0;
		height: 26px;
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0 6px 0 4px;
		background: rgba(167,139,250,.08);
		border-bottom: 1px solid rgba(167,139,250,.18);
		z-index: 15;
		opacity: 0;
		transition: opacity 0.15s;
		/* Span toutes les colonnes de la grille */
		grid-column: 1 / -1;
		pointer-events: none;
	}
	.gr-row--edit:hover .gr-row-bar {
		opacity: 1;
		pointer-events: all;
	}
	.gr-row--dragover .gr-row-bar {
		opacity: 1;
		pointer-events: all;
	}

	.gr-row-bar-handle {
		display: flex;
		align-items: center;
		gap: 5px;
		padding: 2px 8px;
		font-size: 11px;
		font-weight: 600;
		color: var(--nx-accent-2-soft);
		background: rgba(167,139,250,.12);
		border: 1px solid rgba(167,139,250,.3);
		border-radius: 3px;
		cursor: grab;
		user-select: none;
		letter-spacing: .02em;
	}
	.gr-row-bar-handle:active { cursor: grabbing; }

	.gr-row-bar-actions {
		display: flex;
		gap: 3px;
	}

	.gr-row-btn {
		padding: 1px 8px;
		font-size: 11px;
		background: rgba(13,13,18,.9);
		border: 1px solid rgba(167,139,250,.3);
		color: var(--nx-accent-2-soft);
		cursor: pointer;
		border-radius: 3px;
		height: 20px;
		display: flex;
		align-items: center;
	}
	.gr-row-btn--del {
		color: #f87171;
		border-color: rgba(248,113,113,.3);
	}

	/* ── Column ────────────────────────────────────────────────────────────── */
	.gr-col {
		grid-column: span var(--col-span);
		/* Un lien vers l'ancre du bloc (/#vitrine) ne le cache pas sous la barre du haut */
		scroll-margin-top: 72px;
		min-width: 0;
		overflow: hidden;
		position: relative;
	}

	.gr-col--edit {
		transition: outline 0.1s;
	}
	.gr-col--edit:hover:not(.gr-col--empty) {
		outline: 1px solid rgba(167,139,250,.4);
		outline-offset: -1px;
	}
	.gr-col--selected {
		outline: 2px solid var(--nx-accent-2-soft) !important;
		outline-offset: -1px;
		animation: gr-col-aura 1.8s ease-in-out infinite;
	}
	@keyframes gr-col-aura {
		0%, 100% { box-shadow: 0 0 0 0 rgb(var(--nx-accent-2-rgb) / .35), inset 0 0 20px rgb(var(--nx-accent-2-rgb) / .05); }
		50%      { box-shadow: 0 0 24px 3px rgb(var(--nx-accent-2-rgb) / .55), inset 0 0 30px rgb(var(--nx-accent-2-rgb) / .12); }
	}
	@media (prefers-reduced-motion: reduce) {
		.gr-col--selected { animation: none; box-shadow: 0 0 16px 2px rgb(var(--nx-accent-2-rgb) / .4); }
	}
	.gr-col--empty {
		min-height: 80px;
	}

	/* ── Column overlay (hover actions) ───────────────────────────────────── */
	.gr-col-overlay {
		position: absolute;
		inset: 0;
		background: rgba(5,5,10,.72);
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		opacity: 0;
		transition: opacity 0.15s;
		pointer-events: none;
		z-index: 5;
	}
	.gr-col--edit:hover .gr-col-overlay {
		opacity: 1;
		pointer-events: all;
	}
	.gr-col--selected .gr-col-overlay {
		opacity: 1;
		pointer-events: all;
	}

	.gr-col-overlay-btn {
		padding: 4px 12px;
		font-size: 11px;
		background: rgba(167,139,250,.2);
		border: 1px solid rgba(167,139,250,.4);
		color: #e2e8f0;
		cursor: pointer;
		border-radius: 4px;
		white-space: nowrap;
	}
	.gr-col-overlay-btn--add {
		background: rgb(var(--nx-cyan-rgb) / .15);
		border-color: rgb(var(--nx-cyan-rgb) / .3);
	}

	/* ── Empty column slot ─────────────────────────────────────────────────── */
	.gr-col-empty-btn {
		width: 100%;
		min-height: 80px;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 4px;
		background: rgba(167,139,250,.04);
		border: 1px dashed rgba(167,139,250,.25);
		cursor: pointer;
		transition: background 0.15s, border-color 0.15s;
		border-radius: 4px;
		padding: 16px;
	}
	.gr-col-empty-btn:hover {
		background: rgba(167,139,250,.1);
		border-color: rgba(167,139,250,.5);
	}
	.gr-col-empty-icon { font-size: 20px; color: var(--nx-accent-2-soft); }
	.gr-col-empty-label { font-size: 12px; color: #e2e8f0; }
	.gr-col-empty-hint { font-size: 10px; color: #6b7280; }

	/* ── Resize handle ─────────────────────────────────────────────────────── */
	/* Positionné DANS la colonne (bord droit), abs → ne consomme aucune cellule CSS Grid */
	.gr-resize-handle {
		position: absolute;
		right: -8px;
		top: 50%;
		transform: translateY(-50%);
		width: 16px;
		min-height: 36px;
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: 9px;
		color: var(--nx-accent-2-soft);
		background: rgba(167,139,250,.15);
		border: 1px solid rgba(167,139,250,.3);
		cursor: col-resize;
		z-index: 20;
		border-radius: 3px;
		opacity: 0;
		transition: opacity 0.15s;
		padding: 0;
	}
	.gr-col--edit:hover .gr-resize-handle { opacity: 1; }
	.gr-resize-handle:hover {
		background: rgba(167,139,250,.35);
		border-color: var(--nx-accent-2-soft);
		opacity: 1;
	}

	/* ── Responsive ─────────────────────────────────────────────────────────── */
	@media (min-width: 640px) and (max-width: 1023px) {
		.gr-col { grid-column: span var(--col-span-md); }
		:global(.hide-tablet) { display: none !important; }
	}
	@media (max-width: 639px) {
		.gr-col { grid-column: span var(--col-span-sm); }
		:global(.hide-mobile) { display: none !important; }
	}

	/* ── Touch targets mobile ───────────────────────────────────────────────── */
	@media (max-width: 639px) {
		.gr-root :global(a),
		.gr-root :global(button) {
			min-height: 44px;
			min-width: 44px;
		}
	}

	/* ── Safe area mobile ───────────────────────────────────────────────────── */
	.gr-root {
		padding-left:  max(0px, env(safe-area-inset-left));
		padding-right: max(0px, env(safe-area-inset-right));
	}
	/* Base de design v2 : une même marge latérale pour toutes les lignes (les blocs
	   s'alignent sur un seul bord), 32 px au bureau, 16 px au téléphone. */
	.gr-design .gr-row { padding-left: 32px; padding-right: 32px; }
	@media (max-width: 860px) { .gr-design .gr-row { padding-left: 16px; padding-right: 16px; } }
	/* Nouvel éditeur : l'habillage se pose sur la colonne ; un bloc masqué reste visible
	   pour l'admin, estompé. */
	.gr-col--chrome { position: relative; min-height: 56px; }
	.gr-col--hidden > :global(:not(.gr-chrome)) { opacity: .35; }
	/* Section au fond clair ou sombre : la palette de la section (.nx-band-dark la redéfinit)
	   se recopie dans les variables de la grille, figées sinon sur celles de la page. */
	.gr-design .gr-row--fond {
		--np: var(--nx-header-accent); --na: var(--nx-header-accent); --nl: var(--nx-header-accent);
		--np-rgb: var(--nx-header-accent-rgb); --na-rgb: var(--nx-header-accent-rgb); --nl-rgb: var(--nx-header-accent-rgb);
		--nt: var(--nx-text); --ntm: var(--nx-text-muted); --nc: var(--nx-surface); --nborder: var(--nx-border);
		color: var(--nx-text);
	}
	.gr-design .gr-row--fond-clair { background: var(--nx-surface); }
</style>
