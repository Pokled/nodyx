<script lang="ts">
	// La grande affiche (09/12) : l'image d'abord, en grand ; le texte ensuite, dans un panneau
	// qui mord sur le bas de l'image sans jamais couvrir son haut (logo, titre dessiné).
	// Un seul mouvement : l'image se pose doucement au chargement (rien si l'utilisateur a
	// demandé moins d'animations). Couleurs, police et coins : ceux de la grille (--np, --nt…).
	import { afficheOf } from '../plugins/afficheSchema'
	import { shownButtons } from '$lib/homepage/visitorOnly'

	let { config = {}, user = null }: { config?: Record<string, unknown>; instance?: Record<string, unknown>; user?: unknown } = $props()
	const a = $derived(afficheOf(config))
	// Un membre connecté ne voit pas « Rejoindre » : il est déjà là
	const btns = $derived(shownButtons(a.cta, a.cta2, !!user))
	const pos = $derived(a.focus === 'haut' ? '50% 0%' : a.focus === 'bas' ? '50% 100%' : '50% 50%')
	const hasText = $derived(!!(a.kicker || a.title || a.text || btns.length > 0))
</script>

{#if a.src}
	<div class="af-c">
		<section class="af af--{a.hauteur}" class:af--solo={!hasText}>
			<div class="af-img">
				<!-- Sur téléphone, l'image prévue pour lui (plus haute, logo centré) si l'admin en a mis une -->
				<picture>
					{#if a.srcMobile}<source media="(max-width: 640px)" srcset={a.srcMobile} />{/if}
					<img src={a.src} alt={a.alt} style="object-position: {pos}" loading="eager" fetchpriority="high" />
				</picture>
				{#if a.badge}<span class="af-badge">{a.badge}</span>{/if}
			</div>

			{#if hasText}
				<div class="af-panel">
					{#if a.kicker}<p class="af-kicker">{a.kicker}</p>{/if}
					{#if a.title}<h1 class="af-title">{a.title}</h1>{/if}
					{#if a.text}<p class="af-text">{a.text}</p>{/if}
					{#if btns.length}
						<div class="af-actions">
							{#each btns as b, i (i)}<a class="af-btn {b.main ? 'af-btn--main' : 'af-btn--second'}" href={b.href}>{b.text}</a>{/each}
						</div>
					{/if}
				</div>
			{/if}
		</section>
	</div>
{/if}

<style>
	.af-c { container-type: inline-size; }
	.af {
		/* Le coin coupé de la base (--nx-coupe, 0 si l'admin n'en veut pas) */
		--cut: var(--nx-coupe, 0px);
		--clip: polygon(0 0, calc(100% - var(--cut)) 0, 100% var(--cut), 100% 100%, 0 100%);
		position: relative;
		padding-bottom: 8px;
		color: var(--nt);
	}

	/* L'image : 16/9 tant que la place le permet, plafonnée pour ne pas dévorer l'écran */
	.af-img {
		position: relative; overflow: hidden;
		aspect-ratio: 16 / 9; max-height: min(78vh, 760px); width: 100%;
		background: var(--nc); clip-path: var(--clip);
	}
	.af--moyenne .af-img { aspect-ratio: 21 / 9; max-height: min(56vh, 520px); }
	/* Le bandeau : une bannière basse comme sur les sites d'autrefois. L'image garde ses
	   proportions (rien de rogné tant qu'elle tient), 340 px au plus, et son bas se fond
	   dans le fond du site au lieu de s'arrêter net. */
	.af--bandeau .af-img { aspect-ratio: auto; max-height: none; clip-path: none; background: none; }
	.af--bandeau .af-img img {
		position: static; display: block; height: auto; max-height: 340px;
		-webkit-mask-image: linear-gradient(#000 72%, transparent);
		mask-image: linear-gradient(#000 72%, transparent);
	}
	.af--bandeau .af-img::after { content: none; }
	.af--bandeau { padding-bottom: 0; }
	/* Un bandeau est trop bas pour qu'un panneau morde dessus : le texte passe dessous */
	.af--bandeau .af-panel { margin-top: 12px; }
	.af--bandeau.af--solo { margin-bottom: -6px; }
	.af-img img {
		position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover;
		animation: af-pose 1.8s var(--ease-out-soft, cubic-bezier(.2, .7, .2, 1)) both;
	}
	@keyframes af-pose { from { transform: scale(1.06); opacity: .4; } to { transform: scale(1); opacity: 1; } }
	/* Un voile en bas seulement, pour que le panneau se détache ; le haut de l'image reste pur */
	.af-img::after {
		content: ''; position: absolute; inset: auto 0 0 0; height: 35%;
		background: linear-gradient(transparent, rgb(0 0 0 / .45)); pointer-events: none;
	}
	.af-badge {
		position: absolute; top: 14px; left: 14px; z-index: 1; padding: 4px 10px;
		background: var(--np); color: var(--nx-on-accent, #fff);
		font-size: .8125rem; font-weight: 700; border-radius: var(--nx-r-etiquette, 4px);
	}

	/* Le panneau mord sur le bas de l'image, à gauche */
	.af-panel {
		position: relative; z-index: 1; box-sizing: border-box;
		width: min(600px, calc(100% - 48px));
		margin: -96px 0 0 24px;
		padding: 26px 28px 28px;
		background: var(--nx-surface, var(--nc));
		border: var(--nbw, 1px) solid var(--nborder);
		clip-path: var(--clip);
		box-shadow: 0 18px 40px -18px rgb(0 0 0 / .55);
	}
	.af-kicker { margin: 0 0 6px; font-size: .875rem; font-weight: 600; color: var(--np); }
	.af-title {
		margin: 0 0 10px; font-size: clamp(1.9rem, 4.6cqi, 3.4rem); line-height: 1.04;
		letter-spacing: -.025em; font-weight: 800; color: var(--nt); text-wrap: balance;
	}
	.af-text { margin: 0; max-width: 52ch; font-size: 1rem; line-height: 1.6; color: var(--ntm); }
	.af-actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 20px; }
	.af-btn {
		display: inline-flex; align-items: center; min-height: 44px; padding: 0 20px;
		font-weight: 700; font-size: .9375rem; text-decoration: none;
		border-radius: var(--nx-r-controle, 6px); transition: background-color .15s, border-color .15s;
	}
	.af-btn--main { background: var(--np); color: var(--nx-on-accent, #fff); clip-path: var(--clip); }
	.af-btn--main:hover { background: var(--nx-header-accent-strong, var(--np)); }
	.af-btn--second { background: transparent; color: var(--nt); border: var(--nbw, 1px) solid var(--nborder); }
	.af-btn--second:hover { border-color: var(--ntm); }
	.af-btn:focus-visible { outline: 2px solid var(--np); outline-offset: 2px; }

	/* Bloc étroit (téléphone, demi-colonne) : l'image entière (16/9, rien de rogné sur les côtés,
	   un logo dessiné reste lisible), puis le panneau dessous, sans chevauchement */
	@container (max-width: 560px) {
		.af--moyenne .af-img { aspect-ratio: 16 / 9; }
		.af--bandeau .af-badge { bottom: auto; top: 8px; left: 8px; }
		/* L'étiquette descend en bas de l'image : en haut, elle couvrirait un logo devenu petit */
		.af-badge { top: auto; bottom: 32px; left: 10px; font-size: .75rem; }
		.af-panel { width: 100%; margin: -24px 0 0; padding: 20px 16px 22px; }
		.af-title { font-size: clamp(1.7rem, 9cqi, 2.4rem); }
	}
	@media (prefers-reduced-motion: reduce) {
		.af-img img { animation: none; }
	}
</style>
