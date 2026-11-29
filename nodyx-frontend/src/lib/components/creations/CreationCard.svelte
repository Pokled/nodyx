<script lang="ts">
	// La carte d'une création (maquette polygone-maquette : la fiche « Cartouche » de l'accueil et
	// l'aperçu de « Présenter mon projet ») : couverture avec l'état, nom, studio, phrase, pastilles
	// (outil, champs en plus), ce que la création cherche. Couleurs, police et coin : ceux de
	// l'ambiance de l'instance (--nx-*), le coin coupé suit sa forme.
	import { t } from '$lib/i18n'
	import { thumb } from '$lib/thumb'
	import type { CreationStatus } from '$lib/creations/form'

	let { title, pitch = '', status, studio = '', cover = '', tags = [], seeking = [] }: {
		title: string; pitch?: string; status: CreationStatus; studio?: string; cover?: string
		tags?: string[]; seeking?: string[]
	} = $props()
	const tFn = $derived($t)
</script>

<article class="cc">
	<div class="cc-couv">
		{#if cover}<img src={thumb(cover, 760)} alt="" loading="lazy" />{:else}<span class="cc-vide" aria-hidden="true"></span>{/if}
		<span class="cc-etat cc-{status}">{tFn(`cre.status.${status}`)}</span>
	</div>
	<div class="cc-corps">
		<h3>{title || tFn('cre.card.untitled')}</h3>
		{#if studio}<div class="cc-studio">{studio}</div>{/if}
		{#if pitch}<p class="cc-pitch">{pitch}</p>{/if}
		{#if tags.length}<div class="cc-tags">{#each tags as tag, i (i)}<span>{tag}</span>{/each}</div>{/if}
		{#if seeking.length}<div class="cc-cherche"><b>{tFn('cre.card.seeking')}</b> {seeking.join(', ')}</div>{/if}
	</div>
</article>

<style>
	.cc {
		background: var(--nx-surface); border: 1px solid var(--nx-border); box-shadow: var(--nx-ombre-posee, none);
		overflow: hidden; color: var(--nx-text);
		clip-path: polygon(0 0, calc(100% - var(--nx-coupe, 0px)) 0, 100% var(--nx-coupe, 0px), 100% 100%, 0 100%);
		border-radius: var(--nx-r-panneau, 10px);
	}
	.cc-couv { position: relative; aspect-ratio: 16 / 8; background: color-mix(in oklab, var(--nx-text) 12%, var(--nx-surface)); }
	.cc-couv img { width: 100%; height: 100%; object-fit: cover; display: block; }
	.cc-vide { position: absolute; inset: 0; background: repeating-linear-gradient(135deg, transparent 0 12px, color-mix(in oklab, var(--nx-text) 6%, transparent) 12px 24px); }
	.cc-etat {
		position: absolute; top: 12px; left: 12px; font-size: 12.5px; font-weight: 700; padding: 3px 9px;
		border-radius: 999px; background: #fff; color: #171a21;
	}
	.cc-demo { background: #e3f3ea; color: #0f5a37; }
	.cc-released { background: #e7eefb; color: #1846a8; }
	.cc-dev { background: #fbf1dc; color: #6e4800; }
	.cc-corps { padding: 18px 20px 20px; }
	.cc h3 { margin: 0; font-size: 24px; font-weight: 700; line-height: 1.2; letter-spacing: -.02em; overflow-wrap: anywhere; }
	.cc-studio { color: var(--nx-text-muted); font-size: 14.5px; margin-top: 2px; }
	.cc-pitch { margin: 10px 0 12px; font-size: 16px; line-height: 1.5; overflow-wrap: anywhere; }
	.cc-tags { display: flex; flex-wrap: wrap; gap: 6px; }
	.cc-tags span {
		font-size: 13px; font-weight: 600; padding: 3px 10px; border-radius: 999px;
		background: var(--nx-bg, var(--nx-surface)); color: var(--nx-text-muted); border: 1px solid var(--nx-border);
	}
	.cc-cherche {
		margin-top: 14px; padding: 10px 12px; border-radius: var(--nx-r-etiquette, 6px); font-size: 14px;
		background: color-mix(in oklab, var(--nx-warn, #b58a2e) 14%, var(--nx-surface));
	}
	.cc-cherche b { color: color-mix(in oklab, var(--nx-warn, #b58a2e) 80%, var(--nx-text)); }
</style>
