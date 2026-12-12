<script lang="ts">
	// Le sommaire du wiki (12/12/2026) : de grandes cases, une par rubrique, avec une image, une
	// phrase, les pages les plus lues et « tout voir ». Le reste dessous. Calcul : $lib/wiki/sommaire.
	import { t } from '$lib/i18n'
	import { categoryHref, type Sommaire } from '$lib/wiki/sommaire'

	let { sommaire }: { sommaire: Sommaire } = $props()
	const tFn = $derived($t)
	const count = (n: number) => (n === 1 ? tFn('wiki.sommaire.pages_one') : tFn('wiki.sommaire.pages_n', { n: String(n) }))
</script>

<div class="ws">
	<div class="ws-grid">
		{#each sommaire.cases as c, i (c.category)}
			<section class="ws-case" aria-labelledby="ws-h-{i}">
				<a class="ws-top" class:ws-top--img={!!c.img} href={c.href}>
					{#if c.img}
						<img src={c.img} alt="" loading={i < 3 ? 'eager' : 'lazy'} />
					{:else}
						<span class="ws-letter" aria-hidden="true">{c.title.trim().charAt(0).toUpperCase()}</span>
					{/if}
					<span class="ws-shade"></span>
					{#if c.total > 1}<span class="ws-count">{count(c.total)}</span>{/if}
					<h2 class="ws-h" id="ws-h-{i}">{c.title}</h2>
				</a>
				<div class="ws-body">
					{#if c.text}<p class="ws-text">{c.text}</p>{/if}
					{#if c.pages.length || c.links.length}
						<ul class="ws-pages">
							{#each c.pages as pg (pg.slug)}
								<li><a href="/wiki/{pg.slug}">{pg.title}</a></li>
							{/each}
							{#each c.links as l (l.href)}
								<li><a class="ws-ext" href={l.href}>{l.title}</a></li>
							{/each}
						</ul>
					{/if}
					{#if c.total > c.pages.length}
						<a class="ws-all" href={categoryHref(c.category)}>{tFn('wiki.sommaire.see_all', { n: String(c.total) })}</a>
					{/if}
				</div>
			</section>
		{/each}
	</div>

	{#if sommaire.rest.length}
		<section class="ws-rest" aria-labelledby="ws-rest-h">
			<h2 id="ws-rest-h" class="ws-rest-h">{tFn('wiki.sommaire.rest')}</h2>
			<ul class="ws-pages">
				{#each sommaire.rest as pg (pg.slug)}
					<li><a href="/wiki/{pg.slug}">{pg.title}</a></li>
				{/each}
			</ul>
		</section>
	{/if}
</div>

<style>
	.ws { display: flex; flex-direction: column; gap: 28px; }
	.ws-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 250px), 1fr)); gap: 14px; }
	.ws-case {
		display: flex; flex-direction: column; overflow: hidden;
		background: var(--nx-surface);
		border: 1px solid color-mix(in srgb, var(--nx-text) 9%, transparent);
		border-radius: var(--nx-r-carte, 10px);
		transition: border-color .15s, transform .15s;
	}
	.ws-case:hover { border-color: color-mix(in srgb, var(--nx-header-accent) 55%, transparent); }

	/* Le haut de la case : l'image (ou une grande lettre), le nom posé dessus */
	.ws-top {
		position: relative; display: block; aspect-ratio: 16 / 6.5; overflow: hidden; text-decoration: none;
		background: linear-gradient(135deg, color-mix(in srgb, var(--nx-header-accent) 45%, var(--nx-surface)), color-mix(in srgb, var(--nx-header-accent) 12%, var(--nx-surface)));
	}
	.ws-top img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; transition: transform .4s ease; }
	.ws-case:hover .ws-top img { transform: scale(1.04); }
	.ws-letter { position: absolute; right: 18px; top: 4px; font-size: 5.5rem; font-weight: 900; line-height: 1; color: rgb(255 255 255 / .18); }
	.ws-shade { position: absolute; inset: 0; background: linear-gradient(transparent 35%, rgb(8 6 16 / .82)); }
	.ws-top:not(.ws-top--img) .ws-shade { background: linear-gradient(transparent 50%, rgb(8 6 16 / .35)); }
	.ws-h {
		position: absolute; left: 16px; right: 16px; bottom: 12px; margin: 0;
		font-size: 1.35rem; font-weight: 800; line-height: 1.1; letter-spacing: -.015em; color: #fff;
		text-shadow: 0 2px 10px rgb(0 0 0 / .45);
	}
	.ws-count {
		position: absolute; top: 10px; right: 10px; padding: 3px 9px;
		font-size: .72rem; font-weight: 700; color: #fff;
		background: rgb(10 8 20 / .6); border-radius: 999px; backdrop-filter: blur(4px);
	}
	.ws-top:focus-visible { outline: 2px solid var(--nx-header-accent); outline-offset: -2px; }

	.ws-body { display: flex; flex-direction: column; gap: 10px; padding: 12px 14px 14px; flex: 1; }
	.ws-text { margin: 0; font-size: .875rem; line-height: 1.5; color: var(--nx-text-muted); }
	.ws-pages { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; padding: 0; list-style: none; }
	.ws-pages a {
		display: inline-block; padding: 5px 10px; font-size: .8125rem; line-height: 1.2; text-decoration: none;
		color: var(--nx-text); background: color-mix(in srgb, var(--nx-text) 6%, transparent);
		border: 1px solid color-mix(in srgb, var(--nx-text) 8%, transparent); border-radius: 999px;
		transition: border-color .15s, color .15s;
	}
	.ws-pages a:hover { color: var(--nx-header-accent); border-color: color-mix(in srgb, var(--nx-header-accent) 60%, transparent); }
	/* Un lien hors du wiki (un guide du forum) : une petite flèche, pour ne pas surprendre */
	.ws-ext::after { content: ' \2197'; opacity: .6; }
	.ws-all { margin-top: auto; align-self: flex-start; font-size: .8125rem; font-weight: 700; color: var(--nx-header-accent); text-decoration: none; }
	.ws-all:hover { text-decoration: underline; }

	.ws-rest { display: flex; flex-direction: column; gap: 10px; }
	.ws-rest-h { margin: 0; font-size: .95rem; font-weight: 700; color: var(--nx-text); }

	@media (prefers-reduced-motion: reduce) {
		.ws-top img, .ws-case { transition: none; }
		.ws-case:hover .ws-top img { transform: none; }
	}
</style>
