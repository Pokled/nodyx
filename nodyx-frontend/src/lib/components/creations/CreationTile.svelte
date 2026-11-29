<script lang="ts">
	// Une création dans la grille (lot C3, maquette polygone-maquette, section « Les créations »,
	// la carte « carte-p ») : couverture 4/3 au coin coupé avec l'état, nom, phrase, et en bas le
	// studio (ou l'auteur) et « À tester ». Toute la carte est le lien vers la fiche.
	import { t } from '$lib/i18n'
	import { thumb } from '$lib/thumb'

	let { href, title, pitch = '', status, cover = '', by = '', testable = false, badge = '' }: {
		href: string; title: string; pitch?: string; status: string; cover?: string
		by?: string; testable?: boolean
		/** Une étiquette à la place de l'état (ex. « Brouillon » dans « mes créations ») */
		badge?: string
	} = $props()
	const tFn = $derived($t)
</script>

<a class="ct" {href}>
	<span class="ct-couv">
		{#if cover}<img src={thumb(cover, 400)} alt="" loading="lazy" />{:else}<span class="ct-vide" aria-hidden="true"></span>{/if}
		<span class="ct-etat ct-{badge ? 'badge' : status}">{badge || tFn(`cre.status.${status}`)}</span>
	</span>
	<span class="ct-txt">
		<b>{title}</b>
		{#if pitch}<span class="ct-pi">{pitch}</span>{/if}
		<span class="ct-bas"><span>{by}</span>{#if testable}<span>{tFn('cre.l.testable')}</span>{/if}</span>
	</span>
</a>

<style>
	.ct { background: var(--nx-surface); border: 1px solid var(--nx-border); color: var(--nx-text); text-decoration: none; display: flex; flex-direction: column; min-width: 0; transition: border-color .2s; }
	.ct:hover { border-color: var(--nx-text-muted); }
	.ct:focus-visible { outline: 2px solid var(--nx-header-accent); outline-offset: 2px; }
	.ct-couv { position: relative; display: block; aspect-ratio: 4 / 3; background: color-mix(in oklab, var(--nx-text) 12%, var(--nx-surface)); overflow: hidden;
		clip-path: polygon(0 0, calc(100% - var(--nx-coupe, 0px)) 0, 100% var(--nx-coupe, 0px), 100% 100%, 0 100%); }
	.ct-couv img { width: 100%; height: 100%; object-fit: cover; display: block; transition: transform .3s; }
	.ct:hover .ct-couv img { transform: scale(1.03); }
	.ct-vide { position: absolute; inset: 0; background: repeating-linear-gradient(135deg, transparent 0 12px, color-mix(in oklab, var(--nx-text) 6%, transparent) 12px 24px); }
	.ct-etat { position: absolute; top: 10px; left: 10px; font-size: 12.5px; font-weight: 700; padding: 3px 9px; border-radius: 999px; background: #fff; color: #171a21; }
	.ct-demo { background: #e3f3ea; color: #0f5a37; }
	.ct-released { background: #e7eefb; color: #1846a8; }
	.ct-dev { background: #fbf1dc; color: #6e4800; }
	.ct-badge { background: var(--nx-surface); color: var(--nx-text); box-shadow: inset 0 0 0 1px var(--nx-border); }
	.ct-txt { padding: 12px 14px 14px; display: flex; flex-direction: column; gap: 3px; flex: 1; min-width: 0; }
	.ct-txt b { font-size: 17px; letter-spacing: -.01em; overflow-wrap: anywhere; }
	.ct-pi { color: var(--nx-text-muted); font-size: 14px; line-height: 1.45; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
	.ct-bas { margin-top: auto; padding-top: 8px; display: flex; justify-content: space-between; gap: 8px; font-size: 13px; color: var(--nx-text-faint, var(--nx-text-muted)); }
	.ct-bas span:first-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	@media (prefers-reduced-motion: reduce) { .ct-couv img { transition: none; } .ct:hover .ct-couv img { transform: none; } }
</style>
