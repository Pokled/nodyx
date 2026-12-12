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
	/* Le bandeau : une bannière basse comme sur les sites d'autrefois, dans un cadre net. L'image
	   garde ses proportions (340 px au plus), les coins sont arrondis, un voile très léger en bas
	   la pose sur la page. Au survol, l'image avance d'un rien et un reflet de lumière la traverse
	   (une fois, rien du tout pour qui demande moins d'animations). Révisé le 12/12 : le fondu
	   vers le fond laissait une arête nette sur le bloc suivant. */
	.af--bandeau .af-img {
		aspect-ratio: auto; max-height: none; clip-path: none; background: var(--nc);
		border-radius: var(--nx-r-carte, 12px);
		box-shadow: 0 20px 44px -28px rgb(0 0 0 / .8);
		isolation: isolate;
	}
	.af--bandeau .af-img img {
		position: static; display: block; height: auto; max-height: 340px;
		transition: transform 1.6s var(--ease-out-soft, cubic-bezier(.2, .7, .2, 1));
		/* Apparition en fondu seulement : une animation qui garde la main sur « transform »
		   empêcherait l'image d'avancer au survol */
		animation-name: af-apparait;
	}
	@keyframes af-apparait { from { opacity: .35; } to { opacity: 1; } }
	/* Un liseré clair et un voile en bas, au-dessus de l'image : le cadre, pas un fondu */
	.af--bandeau .af-img::after {
		content: ''; inset: 0; height: auto; border-radius: inherit;
		background: linear-gradient(transparent 62%, rgb(0 0 0 / .32));
		box-shadow: inset 0 0 0 1px rgb(255 255 255 / .09), inset 0 -1px 0 rgb(255 255 255 / .05);
	}
	/* Le reflet : une bande de lumière inclinée, hors champ au repos */
	.af--bandeau .af-img::before {
		content: ''; position: absolute; z-index: 1; inset: -20% auto -20% 0; width: 32%;
		background: linear-gradient(100deg, transparent, rgb(255 255 255 / .16) 45%, rgb(255 255 255 / .05) 60%, transparent);
		transform: translateX(-140%) skewX(-12deg); pointer-events: none;
	}
	.af--bandeau:hover .af-img img { transform: scale(1.025); }
	.af--bandeau:hover .af-img::before { transform: translateX(420%) skewX(-12deg); transition: transform 1.4s cubic-bezier(.3, .6, .2, 1); }
	/* L'étiquette du bandeau : une pastille sombre et vitrée, un point de la couleur du site */
	.af--bandeau .af-badge {
		z-index: 2; display: inline-flex; align-items: center; gap: 7px; padding: 5px 11px 5px 9px;
		background: rgb(12 10 22 / .62); color: #fff; backdrop-filter: blur(6px);
		border: 1px solid rgb(255 255 255 / .14); border-radius: 999px;
		font-size: .75rem; font-weight: 600; letter-spacing: .01em;
	}
	.af--bandeau .af-badge::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: var(--np); box-shadow: 0 0 0 3px rgb(var(--np-rgb, 240 180 40) / .25); }
	.af--bandeau { padding-bottom: 0; }
	/* Un bandeau est trop bas pour qu'un panneau morde dessus : le texte passe dessous */
	.af--bandeau .af-panel { margin-top: 12px; }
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
		.af--bandeau .af-badge { bottom: auto; top: 8px; left: 8px; font-size: .6875rem; padding: 3px 9px 3px 7px; }
		/* L'étiquette descend en bas de l'image : en haut, elle couvrirait un logo devenu petit */
		.af-badge { top: auto; bottom: 32px; left: 10px; font-size: .75rem; }
		.af-panel { width: 100%; margin: -24px 0 0; padding: 20px 16px 22px; }
		.af-title { font-size: clamp(1.7rem, 9cqi, 2.4rem); }
	}
	@media (prefers-reduced-motion: reduce) {
		.af-img img { animation: none; }
		.af--bandeau .af-img img, .af--bandeau .af-img::before { transition: none; }
		.af--bandeau:hover .af-img img { transform: none; }
		.af--bandeau .af-img::before { display: none; }
	}
</style>
