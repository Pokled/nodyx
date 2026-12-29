<script lang="ts">
	import { onMount, onDestroy, tick, untrack } from 'svelte';
	import { fade } from 'svelte/transition';
	import { browser } from '$app/env';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import type { PageData } from './$types';
	import { socket, getSocket } from '$lib/socket';
	import { linkifyHtml } from '$lib/linkify';
	import NodyxEditor from '$lib/components/editor/NodyxEditor.svelte';
	import EmojiPicker from '$lib/components/EmojiPicker.svelte';
	import { loadCustomEmojis, renderCustomEmojis, customEmojisStore } from '$lib/customEmojis';
	import { bumpEmoji, emojiUsageStore, topEmojis } from '$lib/emojiUsage';
	import ChannelSidebar from '$lib/components/ChannelSidebar.svelte';
	import PollCard    from '$lib/components/PollCard.svelte';
	import LinkCards   from '$lib/components/LinkCards.svelte';
	import MentionList from '$lib/components/MentionList.svelte';
	import CommandList from '$lib/components/CommandList.svelte';
	import PlaceList from '$lib/components/PlaceList.svelte';
	import { placeChips } from '$lib/actions/placeChips';
	import { suggestPlaces, applyPickedPlaces, PLACE_TRIGGER, type Place } from '$lib/places';
	import GameResult from '$lib/components/GameResult.svelte';
	import CommandHelp from '$lib/components/CommandHelp.svelte';
	import { slashMatches, exactSlash, isTeamRole, type CommandDef, type Trigger } from '$lib/commands';
	import EventCommandPreview from '$lib/components/EventCommandPreview.svelte';
	import { EVENT_COMMAND, parseEventDraft, draftUrl } from '$lib/eventCommand';
	import { openHelpOverlay } from '$lib/helpOverlay';
	import MentionWarnings from '$lib/components/MentionWarnings.svelte';
	import { mentionChips } from '$lib/actions/mentionChips';
	import { suggestMentions, applyPickedMentions, insertLabel, refOf, refsIn, groupFor, eventLabel, MENTION_TRIGGER, type MentionSuggestion } from '$lib/mentions';
	import { findInternalLinks, setCardOff, toInternalPath } from '$lib/linkCards';
	import PollCreator from '$lib/components/PollCreator.svelte';
	import VoiceRoom from '$lib/components/VoiceRoom.svelte';
	import { joinVoice, leaveVoice, voiceStore, startPTT, stopPTT, voiceChannelMembersStore, voiceEventsStore } from '$lib/voice';
	import type { Socket } from 'socket.io-client';
	import { voicePanelTarget } from '$lib/voicePanel';
	import { p2pManager, p2pStatus, p2pPeerCount, p2pFallback } from '$lib/p2p';
	import MiniProfileCard from '$lib/components/MiniProfileCard.svelte';
	import { buildNameStyle, buildAnimClass, ensureFontLoaded } from '$lib/nameEffects';
	// FloatingReactions : retiré, géré globalement dans +layout.svelte
	import { t, locale } from '$lib/i18n';
	import { can } from '$lib/permissions';
	import { openReport } from '$lib/report';
	import { blockedMessage, isContestable, type BlockedPayload } from '$lib/chatBlocked';
	import { htmlToText as heldText } from '$lib/octoguard/text';
	import NudgeBanner from '$lib/components/octoguard/NudgeBanner.svelte';
	import ShieldBanner from '$lib/components/octoguard/ShieldBanner.svelte';
	import { precheckMessage, type Nudge } from '$lib/octoguard/nudge';
	import { isDarkTheme } from '$lib/theme';
	import { messagesVisibles, marquerSupprime } from '$lib/chatFil';
	import { unreadCountsStore, flashChannelIdStore } from '$lib/unreadStore';
	import { playMessage, playMention } from '$lib/sounds';
	const tFn = $derived($t)
	const customEmojis = $derived($customEmojisStore)   // réactif : re-rend au chargement des emojis
	// Barre au survol : les emojis custom que CE membre utilise le plus (sinon les premiers)
	const hoverBarEmojis = $derived.by(() => {
		const bySc = new Map(customEmojis.map(e => [e.shortcode, e]))
		const top = topEmojis($emojiUsageStore, 20)
			.filter(k => k.startsWith(':') && k.endsWith(':'))
			.map(k => bySc.get(k.slice(1, -1)))
			.filter((e): e is (typeof customEmojis)[number] => !!e)
		const seen = new Set(top.map(e => e.shortcode))
		return [...top, ...customEmojis.filter(e => !seen.has(e.shortcode))].slice(0, 6)
	})

	let { data }: { data: PageData } = $props();

	let localChannels = $state<any[]>([]);

	$effect(() => { localChannels = (data.channels ?? []).slice(); });

	// data.user comes from layout — cast through unknown to extract id safely
	const userId          = $derived(((data as unknown as { user?: { id?: string } }).user?.id) ?? '');
	const currentUsername = $derived(((data as unknown as { user?: { username?: string } }).user?.username) ?? '');
	const token     = $derived(data.token as string | null);
	const isAdmin   = $derived(
		((data as any)?.user?.role === 'owner' || (data as any)?.user?.role === 'admin')
	);
	// Épingler et supprimer le message d'un autre : moderate_content (socle du
	// modérateur + grade). Le serveur revérifie, rang compris.
	const canModerateContent = $derived(can((data as any)?.user, 'moderate_content'));

	// ── Types ─────────────────────────────────────────────────────────────────
	type Channel = (typeof localChannels)[number];
	type ReactionSummary = { emoji: string; count: number; userReactedIds: string[]; usernames: string[] };
	type Message = {
		id:                   string;
		channel_id:           string;
		author_id:            string;
		author_username:      string;
		author_avatar:        string | null;
		author_name_color:        string | null;
		author_name_glow:         string | null;
		author_name_glow_intensity: number | null;
		author_name_animation:    string | null;
		author_name_font_family:  string | null;
		author_name_font_url:     string | null;
		content:              string | null;
		created_at:           string;
		edited_at:            string | null;
		is_deleted:           boolean;
		reactions:            ReactionSummary[];
		reply_to_id?:         string | null;
		reply_to_username?:   string | null;
		reply_to_content?:    string | null;
		poll_id?:             string | null;
		/** Jeu tiré par le serveur (lot C2) : seul le cœur l'écrit. */
		game?:                any;
		poll?:                any;
	};

	// ── State ─────────────────────────────────────────────────────────────────
	let selectedChannel = $state<Channel | null>(null);

	// Select channel from URL ?channel=id param, or default to first text channel.
	// IMPORTANT : on utilise untrack() pour lire selectedChannel sans créer une
	// dépendance réactive. Sinon, quand joinChannel() fait `selectedChannel = X`
	// AVANT que goto() ait propagé la nouvelle URL, ce $effect re-fire avec
	// selectedChannel.id à jour MAIS urlChannelId périmé, et déclenche un 2e
	// joinChannel(ancien) qui annule le changement. Bug reproductible sur mobile
	// où le timing de goto est plus lent que le state Svelte. Avec untrack le
	// $effect ne fire QUE quand l'URL change réellement.
	$effect(() => {
		const urlChannelId = page.url.searchParams.get('channel');
		untrack(() => {
			if (localChannels.length === 0) return;
			if (urlChannelId) {
				const found = localChannels.find((c: any) => c.id === urlChannelId);
				if (found && found.id !== selectedChannel?.id) {
					if (s) {
						joinChannel(found);
					} else {
						selectedChannel = found;
					}
				}
			} else if (!selectedChannel) {
				const def = localChannels.find((c: any) => c.type === 'text') ?? localChannels[0];
				if (def) goto(`/chat?channel=${def.id}`, { replaceState: true });
			}
		});
	});
	let messages        = $state<Message[]>([]);
	// Ensure custom fonts are loaded whenever messages change
	$effect(() => {
		for (const m of messages) {
			if (m.author_name_font_family && m.author_name_font_url) {
				ensureFontLoaded(m.author_name_font_family, m.author_name_font_url)
			}
		}
	});
	let inputText       = $state('');
	let messagesEl      = $state<HTMLDivElement | null>(null);
	let isLoadingOld        = $state(false);
	let noMoreHistory       = $state(false);
	let isAtBottom          = $state(true);
	let unreadWhileScrolled = $state(0);

	// ── Per-channel unread tracking (via shared store → layout sidebar) ─────
	let _flashTimer: ReturnType<typeof setTimeout> | null = null;

	// Typing indicators
	type TypingEntry = { username: string; timer: ReturnType<typeof setTimeout> };
	let typingMap   = $state<Record<string, TypingEntry>>({});
	const typingUsers = $derived(Object.values(typingMap).map((e) => e.username));
	let typingThrottle: ReturnType<typeof setTimeout> | null = null;

	// Anti-spam cooldown
	let rateLimitedUntil = $state(0);
	const isRateLimited  = $derived(rateLimitedUntil > Date.now());
	let rateLimitTimer: ReturnType<typeof setInterval> | null = null;

	// Content filter feedback
	let blockedNotice = $state<string | null>(null);
	// Lot 8 : une sourdine ou un avertissement se contestent depuis le message même
	let blockedContest = $state(false);
	// Mes messages retenus par OctoGuard (cran « Retenir ») dans ce salon : moi
	// seul les vois, « en attente de validation », jusqu'à la décision.
	type HeldMine = { id: string; channel_id: string | null; content: string; created_at: string };
	let heldMine = $state<HeldMine[]>([]);
	async function loadHeldMine(channelId: string) {
		try {
			const { PUBLIC_API_URL } = await import('$app/env/public');
			const res = await fetch(`${PUBLIC_API_URL}/api/v1/reports/held/mine?channel_id=${encodeURIComponent(channelId)}`, {
				headers: token ? { Authorization: `Bearer ${token}` } : {},
			});
			if (!res.ok) return;
			const { held } = await res.json();
			if (selectedChannel?.id === channelId) heldMine = held as HeldMine[];
		} catch { /* rien à montrer */ }
	}
	let blockedTimer: ReturnType<typeof setTimeout> | null = null;

	// Emoji picker
	let pickerMsgId    = $state<string | null>(null);
	// P2P reaction flash — messageId → Set of emojis currently animating
	let reactionFlash  = $state(new Map<string, Set<string>>());

	// GIF picker
	let showGifPicker   = $state(false);
	let showComposerEmoji = $state(false);

	// Insère un emoji (unicode ou :shortcode:) dans la zone de saisie au curseur
	function insertIntoInput(text: string) {
		bumpEmoji(text);   // usage perso (Fréquents + barre rapide)
		const ta = document.getElementById('chat-input') as HTMLTextAreaElement | null;
		if (!ta) { inputText += text; return; }
		const start = ta.selectionStart ?? inputText.length;
		const end   = ta.selectionEnd ?? inputText.length;
		inputText = inputText.slice(0, start) + text + inputText.slice(end);
		tick().then(() => { ta.focus(); const pos = start + text.length; ta.setSelectionRange(pos, pos); });
	}
	let gifQuery        = $state('');
	let gifResults      = $state<{ id: string; preview: string; url: string }[]>([]);
	let gifLoading      = $state(false);
	let gifTimer: ReturnType<typeof setTimeout> | null = null;
	// Computed once at mount — which GIF provider is configured
	let gifProvider     = $state<'tenor' | 'giphy' | null>(null);

	// Mobile long-press
	let longPressMsg    = $state<string | null>(null);
	let longPressTimer: ReturnType<typeof setTimeout> | null = null;

	// Inline edit
	let editingMsg = $state<{ id: string; content: string } | null>(null);

	// @mention autocomplete
	let mentionQuery       = $state('');
	let mentionSuggestions = $state<MentionSuggestion[]>([]);
	// Mentions choisies dans la liste : deviennent des marques liées à la personne à l'envoi (D49)
	let pickedMentions     = $state<{ ref: string; label: string }[]>([]);

	// « # » : montrer un endroit (lot C4). Mêmes règles que les mentions : la liste
	// s'ouvre sur « # », un endroit CHOISI devient une marque à l'envoi.
	let placeQuery       = $state('');
	let placeSuggestions = $state<Place[]>([]);
	let showPlaces       = $state(false);
	let placeIndex       = $state(0);
	let pickedPlaces     = $state<{ ref: string; url: string; label: string; private: boolean; kind: Place['kind'] }[]>([]);
	let placeSeq = 0;
	/** Le texte envoyé : mentions puis endroits choisis devenus des marques. */
	const withMarks = (text: string) => applyPickedPlaces(applyPickedMentions(text, pickedMentions), pickedPlaces, k => tFn(`place.neutral_${k}`));

	// ── Brouillon par salon ─────────────────────────────────────────────────────
	// Ce qu'on écrit est gardé pour CE salon, le temps de l'onglet (sessionStorage) :
	// quitter le chat par un lien puis revenir, ou changer de salon et revenir, ne
	// fait plus perdre son message. Les mentions choisies suivent (liées à la
	// personne). Effacé à l'envoi. Stockage indisponible (navigation privée
	// stricte) : rien n'est gardé, rien ne casse.
	const DRAFT_KEY = (id: string) => `nodyx:chat-draft:${id}`;
	type PickedPlace = { ref: string; url: string; label: string; private: boolean; kind: Place['kind'] };
	type Draft = { text: string; picked: { ref: string; label: string }[]; places?: PickedPlace[] };
	// Un endroit relu du stockage : marque et adresse interne valides, sinon écarté
	const okPlace = (p: any): p is PickedPlace => !!p && typeof p.ref === 'string' && /^(channel|event|thread|wiki|poll|board):[0-9a-f-]{36}$/.test(p.ref)
		&& typeof p.url === 'string' && p.url.startsWith('/') && !p.url.startsWith('//') && typeof p.label === 'string';
	function readDraft(id: string): Draft | null {
		try {
			const raw = sessionStorage.getItem(DRAFT_KEY(id));
			if (!raw) return null;
			const d = JSON.parse(raw) as Draft;
			return typeof d?.text === 'string' ? {
				text: d.text.slice(0, 2000),
				picked: Array.isArray(d.picked) ? d.picked.slice(0, 20) : [],
				places: Array.isArray(d.places) ? d.places.filter(okPlace).slice(0, 20) : [],
			} : null;
		} catch { return null; }
	}
	function writeDraft(id: string, text: string, picked: Draft['picked'], places: PickedPlace[]) {
		try {
			if (!text.trim()) sessionStorage.removeItem(DRAFT_KEY(id));
			else sessionStorage.setItem(DRAFT_KEY(id), JSON.stringify({ text: text.slice(0, 2000), picked, places }));
		} catch { /* stockage plein ou interdit : tant pis, rien ne casse */ }
	}
	let draftChannel: string | null = null;
	// Le salon change : on range le brouillon du précédent, on reprend celui du nouveau
	$effect(() => {
		const id = selectedChannel?.id ?? null;
		untrack(() => {
			if (id === draftChannel) return;
			if (draftChannel) writeDraft(draftChannel, inputText, pickedMentions, pickedPlaces);
			draftChannel = id;
			const d = id ? readDraft(id) : null;
			inputText = d?.text ?? '';
			pickedMentions = d?.picked ?? [];
			pickedPlaces = d?.places ?? [];
			void tick().then(() => ajusterHauteur(document.querySelector<HTMLTextAreaElement>('textarea#chat-input')));
		});
	});
	// « Écrire aux inscrits » depuis la page d'un événement (§10, D64) : ?inscrits=<id>.
	// Une fois le salon ouvert (et son brouillon repris), la mention est posée en tête,
	// liée à l'événement ; rien n'est envoyé. Le paramètre est retiré de l'adresse.
	let inscritsDone: string | null = null;
	$effect(() => {
		const evId = page.url.searchParams.get('inscrits');
		const chId = selectedChannel?.id ?? null;
		untrack(() => {
			if (!evId || !chId || chId !== draftChannel || inscritsDone === evId) return;
			if (!/^[0-9a-f-]{36}$/i.test(evId)) return;
			inscritsDone = evId;
			groupFor('event:' + evId, token ?? null).then(g => {
				const url = new URL(page.url.href);
				url.searchParams.delete('inscrits');
				goto(url.pathname + url.search, { replaceState: true });
				if (!g?.label || g.private) return;
				const ref = 'g:event:' + evId;
				const label = eventLabel(g.label, false, tFn);
				if (!inputText.includes('@' + label)) inputText = `@${label} ` + inputText;
				if (!pickedMentions.some(p => p.ref === ref)) pickedMentions = [...pickedMentions, { ref, label }];
				void tick().then(() => {
					const el = document.querySelector<HTMLTextAreaElement>('textarea#chat-input');
					ajusterHauteur(el);
					el?.focus();
					el?.setSelectionRange(inputText.length, inputText.length);
				});
			});
		});
	});
	// Chaque frappe : le brouillon du salon courant suit
	$effect(() => {
		const text = inputText, picked = pickedMentions, places = pickedPlaces;
		const id = untrack(() => draftChannel);
		if (id) writeDraft(id, text, picked, places);
	});
	let mentionSeq = 0;
	// D51 : un grand groupe attend « Envoyer quand même » (le cœur refait ses contrôles)
	let mentionGateBlocked = $state(false);
	let richMentionBlocked = $state(false);
	// Les mentions choisies encore présentes dans le texte
	const liveMentionRefs = $derived([...new Set(pickedMentions.filter(p => inputText.includes('@' + p.label)).map(p => p.ref))]);

	function removeMention(ref: string) {
		const p = pickedMentions.find(x => x.ref === ref);
		if (!p) return;
		inputText = inputText.replace(new RegExp('@' + p.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' ?'), '');
		pickedMentions = pickedMentions.filter(x => x.ref !== ref);
	}
	function replaceMention(from: string, to: string, toLabel: string) {
		const p = pickedMentions.find(x => x.ref === from);
		if (!p) return;
		inputText = inputText.replace('@' + p.label, '@' + toLabel);
		pickedMentions = pickedMentions.map(x => x.ref === from ? { ref: to, label: toLabel } : x);
	}
	let showMentions       = $state(false);

	/**
	 * La liste du « / » : la source unique `lib/commands.ts` (la même que la bulle
	 * « ? » et la page /help). Elle n'apparaît que sur un « / » en tête, disparaît
	 * dès qu'une commande complète est écrite (un espace), et Échap la referme
	 * jusqu'à la prochaine frappe.
	 *
	 * (Elles vivaient autrefois dans le placeholder : 54 caractères, deux lignes
	 * sous 340px de large, et on ne lit un placeholder qu'avant d'écrire, alors
	 * qu'on cherche une commande au moment où on la tape.)
	 */
	const isTeam = $derived(isTeamRole((data as any)?.user?.role));
	let cmdIndex     = $state(0);
	let cmdDismissed = $state(false);
	const slashTyped = $derived(inputText.startsWith('/') && !/\s/.test(inputText) ? inputText.slice(1) : null);
	const suggestions = $derived(slashTyped === null ? [] : slashMatches(slashTyped, isTeam));
	const showCommands = $derived(suggestions.length > 0 && !cmdDismissed);

	// « /événement Pizza vendredi 20h » (lot C3) : un aperçu de ce qui est compris, dès
	// qu'il y a une espace après la commande. Entrée ouvre le formulaire déjà rempli ;
	// rien ne part dans le salon, rien n'est publié.
	const eventMatch = $derived(EVENT_COMMAND.exec(inputText));
	const eventDraft = $derived(eventMatch && /\s/.test(inputText) ? parseEventDraft(eventMatch[1]) : null);
	function openEventForm() {
		const url = draftUrl(parseEventDraft(EVENT_COMMAND.exec(inputText.trim())?.[1] ?? ''));
		inputText = '';
		cmdDismissed = false;
		ajusterHauteur(document.querySelector<HTMLTextAreaElement>('textarea#chat-input'));
		goto(url);
	}
	function cancelEventCommand() {
		inputText = '';
		const el = document.querySelector<HTMLTextAreaElement>('textarea#chat-input');
		ajusterHauteur(el);
		el?.focus();
	}

	/** /help ou /? : ouvre l'aide par-dessus, rien n'est envoyé, le champ se vide. */
	function openHelpFromCommand() {
		inputText = '';
		cmdDismissed = false;
		openHelpOverlay(undefined, document.querySelector<HTMLTextAreaElement>('textarea#chat-input'));
	}

	function pickCommand(c: CommandDef) {
		if (c.local === 'help') { openHelpFromCommand(); return; }
		inputText = `/${c.nameKey ? tFn(c.nameKey) : c.name} `;
		cmdDismissed = false;
		const el = document.querySelector<HTMLTextAreaElement>('textarea#chat-input');
		el?.focus();
		ajusterHauteur(el);
	}

	/** « Essayer » et les touches sous le champ : écrit la touche et ouvre sa liste. */
	async function tryTrigger(k: Trigger) {
		const el = document.querySelector<HTMLTextAreaElement>('textarea#chat-input');
		if (k === '/') {
			// Une commande s'écrit en tête : on ne touche jamais à un brouillon
			if (inputText.trim()) { el?.focus(); return; }
			inputText = '/';
		} else {
			// « @ » et « # » s'écrivent n'importe où : on ajoute à la suite, sans toucher au reste
			inputText = inputText && !/\s$/.test(inputText) ? `${inputText} ${k}` : `${inputText}${k}`;
		}
		cmdDismissed = false; cmdIndex = 0;
		await tick();
		if (el) { el.focus(); el.setSelectionRange(inputText.length, inputText.length); }
		void handleInput();
	}
	let mentionIndex       = $state(0);

	// Reply/quote
	let replyTo = $state<{ id: string; author_username: string; content: string } | null>(null);

	// Pinned message
	let pinnedMessage = $state<Message | null>(null);
	let showPinned    = $state(true);

	// Link preview cache: url → preview data
	type LinkPreview = { url: string; title: string | null; description: string | null; image: string | null; siteName: string | null };
	let linkPreviews = $state(new Map<string, LinkPreview | false>());
	// Cartes « Nodyx relié » : messages réduits à leur carte (D40), et cartes que l'auteur
	// vient de retirer (D43, « Remettre la carte » reste proposé pendant la session).
	const ORIGIN     = browser ? location.origin : null; // jamais `location` au rendu serveur
	let soleIds      = $state(new Set<string>());
	let cardsRemoved = $state(new Map<string, string[]>());

	function setSole(id: string, sole: boolean) {
		if (soleIds.has(id) === sole) return;
		const next = new Set(soleIds);
		if (sole) next.add(id); else next.delete(id);
		soleIds = next;
	}

	function removeCards(msg: Message) {
		if (!s || !msg.content) return;
		const paths = findInternalLinks(msg.content, location.origin);
		if (!paths.length) return;
		const content = paths.reduce((h, p) => setCardOff(h, p, true, location.origin), msg.content);
		s.emit('chat:edit', { messageId: msg.id, content });
		cardsRemoved = new Map(cardsRemoved).set(msg.id, paths);
	}

	function restoreCards(msg: Message) {
		const paths = cardsRemoved.get(msg.id);
		if (!s || !msg.content || !paths) return;
		const content = paths.reduce((h, p) => setCardOff(h, p, false, location.origin), msg.content);
		s.emit('chat:edit', { messageId: msg.id, content });
		const next = new Map(cardsRemoved); next.delete(msg.id); cardsRemoved = next;
	}

	// Rich editor modal — sert à la fois à composer ET à rééditer un message riche
	let showRichModal = $state(false);
	let richContent   = $state('');
	let richInitial   = $state('');                       // contenu HTML chargé dans l'éditeur
	let editingRichId = $state<string | null>(null);      // id du message en cours d'édition riche (null = composition)
	let editorKey     = $state(0);

	// Un message a-t-il une structure que le textarea brut ne peut PAS représenter
	// (tableaux, colonnes, listes, titres, citations, médias) ? -> édition riche obligatoire.
	function isRichContent(html: string): boolean {
		// Toute mise en forme que le textarea brut ne peut pas restituer : blocs
		// (tables, colonnes, listes, titres…), médias, sauts de ligne <br> et
		// marques inline (gras, lien, code…). Sinon -> édition inline rapide.
		return /<(table|td|tr|th|thead|tbody|ul|ol|li|h[1-6]|blockquote|pre|img|audio|iframe|br|strong|em|u|s|a|code|mark|del)\b|nodyx-col|data-nodyx/i.test(html ?? '');
	}

	function openRichCompose() {
		editingRichId = null;
		richInitial   = '';
		richContent   = '';
		editorKey++;
		showRichModal = true;
	}

	function openRichEdit(msg: Message) {
		editingRichId = msg.id;
		richInitial   = msg.content ?? '';
		richContent   = msg.content ?? '';   // pré-rempli : pas de perte si on enregistre sans rien changer
		editorKey++;
		showRichModal = true;
	}

	function closeRichModal() {
		showRichModal = false;
		editingRichId = null;
		richInitial   = '';
	}

	// Poll creator
	let showPollCreator = $state(false);

	// Mini profile popup
	let profilePopupUsername = $state<string | null>(null);
	let profilePopupAnchor   = $state<HTMLElement | null>(null);

	function openProfilePopup(e: MouseEvent, username: string) {
		profilePopupAnchor   = e.currentTarget as HTMLElement;
		profilePopupUsername = username;
	}

	// ── Voice ─────────────────────────────────────────────────────────────────
	const voiceState    = $derived($voiceStore);

	// Son de déconnexion quand leaveVoice() est appelé depuis n'importe où (VoicePanel…)
	let _prevVoiceActive = false;
	$effect(() => {
		const active = voiceState.active;
		if (_prevVoiceActive && !active) playVoiceChime('self_leave');
		_prevVoiceActive = active;
	});
	const textChannels  = $derived(localChannels.filter((c: Channel) => (c as any).type !== 'voice'));
	const voiceChannels = $derived(localChannels.filter((c: Channel) => (c as any).type === 'voice'));
	// Channel where the canvas session recap will be posted (prefer selected text channel)
	const canvasRecapChannelId = $derived(
		selectedChannel && (selectedChannel as any).type !== 'voice'
			? selectedChannel.id
			: (textChannels[0]?.id ?? null)
	);
	let voiceError = $state<string | null>(null);
	let voiceChannelMembers = $state<Record<string, { userId: string; username: string; avatar: string | null; seatIndex?: number }[]>>({});

	const VOICE_ERRORS = $derived({
		INSECURE: tFn('chat.voice.insecure'),
		DENIED:   tFn('chat.voice.denied'),
		NOTFOUND: tFn('chat.voice.notfound'),
		BUSY:     tFn('chat.voice.busy'),
	});

	// Sélectionner un salon vocal (sidebar) — ne connecte pas, ne déconnecte pas
	function handleJoinVoice(ch: Channel) {
		drawerOpen = false;
		if (!s) return;
		voiceError = null;
		if (selectedChannel && (selectedChannel as any).type !== 'voice') {
			s.emit('chat:leave', selectedChannel.id);
		}
		selectedChannel = ch;
		messages = [];
		goto(`/chat?channel=${ch.id}`, { replaceState: true });
	}

	// Rejoindre explicitement le salon sélectionné (bouton dans la Table)
	async function joinCurrentVoiceChannel() {
		if (!s || !selectedChannel) return;
		const ch = selectedChannel;
		try {
			if (voiceState.channelId === ch.id) return;  // déjà connecté
			if (voiceState.active) { playVoiceChime('self_leave'); leaveVoice(); }
			await joinVoice(ch.id, s);
			playVoiceChime('self_join');
		} catch (err: any) {
			voiceError = (VOICE_ERRORS as Record<string, string>)[err.message] ?? VOICE_ERRORS['DENIED'];
		}
	}

	// ── Mobile drawer ─────────────────────────────────────────────────────────
	let drawerOpen = $state(false)

	// Bloque le scroll quand le drawer est ouvert
	$effect(() => {
		if (!browser) return
		if (drawerOpen) {
			document.body.classList.add('no-scroll')
		} else {
			document.body.classList.remove('no-scroll')
		}
		return () => document.body.classList.remove('no-scroll')
	})

	// ── Socket ────────────────────────────────────────────────────────────────
	let s = $state<Socket | null>(null);

	function joinChannel(channel: Channel) {
		drawerOpen = false;
		if (!s) return;
		if (selectedChannel && selectedChannel.id !== channel.id) {
			// Leave active mode but stay in room as watcher for unread notifications
			s.emit('chat:leave', selectedChannel.id);
			s.emit('chat:watch', selectedChannel.id);
		}
		// Clear unread for this channel
		unreadCountsStore.update(c => ({ ...c, [channel.id]: 0 }));
		selectedChannel = channel;
		goto(`/chat?channel=${channel.id}`, { replaceState: true });
		messages = [];
		noMoreHistory = false;
		pickerMsgId = null;
		editingMsg = null;
		replyTo = null;
		pinnedMessage = null;
		showPinned = true;
		s.emit('chat:join', channel.id);
		// P2P — join the DataChannel pool for this text channel
		if ((channel as any).type !== 'voice') p2pManager.joinChannel(channel.id);
	}

	function setupSocketListeners(sock: Socket) {
		s = sock;
		// P2P — attach to the existing Socket.IO instance
		p2pManager.init(sock);

		// Anti-doublon : le socket est GLOBAL et persiste entre les montages de /chat.
		// onDestroy ne retirait pas ces handlers -> à chaque remontage ils s'accumulaient
		// -> events (messages, notifs vocales join/leave…) déclenchés en double.
		// On retire d'abord les handlers chat-exclusifs avant de rebrancher.
		for (const ev of ['chat:history','chat:message','chat:typing','chat:message_edited','chat:message_deleted','chat:pinned','chat:reaction_update','chat:blocked','chat:rate_limited','voice:channel_update','octoguard:held','octoguard:held_decided']) sock.off(ev);

		// 'connect' est PARTAGÉ (voice, store socket) -> on ne retire QUE notre handler, par référence.
		const sk = sock as unknown as { __chatOnConnect?: () => void };
		if (sk.__chatOnConnect) sock.off('connect', sk.__chatOnConnect);
		const onConnect = () => { if (selectedChannel) sock.emit('chat:join', selectedChannel.id); };
		sk.__chatOnConnect = onConnect;
		sock.on('connect', onConnect);

		sock.on('chat:history', ({ channelId, messages: hist }: { channelId: string; messages: Message[] }) => {
			if (channelId !== selectedChannel?.id) return;
			messages = hist.map(normalizeMsg);
			heldMine = [];
			void loadHeldMine(channelId);
			scrollToBottom({ force: true });
		});

		sock.on('octoguard:held', (h: HeldMine) => {
			if (h.channel_id !== selectedChannel?.id) return;
			heldMine = [...heldMine.filter((x) => x.id !== h.id), h];
			scrollToBottom({ force: true });
		});

		sock.on('octoguard:held_decided', ({ id, outcome }: { id: string; outcome: 'approved' | 'refused' | 'expired' }) => {
			const was = heldMine.some((x) => x.id === id);
			heldMine = heldMine.filter((x) => x.id !== id);
			// Approuvé : le vrai message arrive par « chat:message ». Sinon on le dit.
			if (was && outcome !== 'approved') {
				blockedNotice = tFn(outcome === 'expired' ? 'ogmsg.held_expired' : 'ogmsg.held_refused');
				if (blockedTimer) clearTimeout(blockedTimer);
				blockedTimer = setTimeout(() => { blockedNotice = null; }, 8000);
			}
		});

		sock.on('chat:message', (msg: Message) => {
			if (msg.channel_id !== selectedChannel?.id) {
				// Message in a background channel — trigger glow + increment badge
				if (msg.channel_id) {
					unreadCountsStore.update(c => ({ ...c, [msg.channel_id]: (c[msg.channel_id] ?? 0) + 1 }));
					flashChannelIdStore.set(msg.channel_id);
					if (_flashTimer) clearTimeout(_flashTimer);
					_flashTimer = setTimeout(() => { flashChannelIdStore.set(null); }, 650);
				}
				return;
			}
			messages = [...messages, normalizeMsg(msg)];
			// Son uniquement si le message vient de quelqu'un d'autre
			if (msg.author_id !== userId) playMessage();
			if (isAtBottom) {
				scrollToBottom();
			} else {
				unreadWhileScrolled++;
			}
		});

		sock.on('chat:typing', ({ userId: uid, username }: { userId: string; username: string }) => {
			if (typingMap[uid]) clearTimeout(typingMap[uid].timer);
			const timer = setTimeout(() => {
				typingMap = Object.fromEntries(Object.entries(typingMap).filter(([k]) => k !== uid));
			}, 3000);
			typingMap = { ...typingMap, [uid]: { username, timer } };
		});

		sock.on('chat:reaction_update', ({ messageId, reactions }: { messageId: string; reactions: ReactionSummary[] }) => {
			messages = messages.map((m) => m.id === messageId ? { ...m, reactions } : m);
		});

		sock.on('chat:message_edited', ({ messageId, content, editedAt }: { messageId: string; content: string; editedAt: string }) => {
			messages = messages.map((m) => m.id === messageId ? { ...m, content, edited_at: editedAt } : m);
		});

		sock.on('chat:message_deleted', ({ messageId }: { messageId: string }) => {
			messages = marquerSupprime(messages, messageId);
			if (pinnedMessage?.id === messageId) pinnedMessage = null;
		});

		sock.on('chat:pinned', ({ channelId, message }: { channelId: string; message: Message | null }) => {
			if (channelId !== selectedChannel?.id) return;
			pinnedMessage = message;
			showPinned = true;
		});

		sock.on('chat:blocked', (payload: BlockedPayload) => {
			// Jamais la raison brute du cœur : une phrase traduite (cf. lib/chatBlocked.ts)
			// La fin de sourdine dans la langue de l'écran (sans locale : celle du navigateur, « 6:48:17 AM »)
			blockedNotice = blockedMessage(tFn, payload, (iso) => new Date(iso).toLocaleString($locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }));
			blockedContest = isContestable(payload);
			if (blockedTimer) clearTimeout(blockedTimer);
			blockedTimer = setTimeout(() => { blockedNotice = null; blockedContest = false; }, blockedContest ? 10000 : 5000);
		});

		sock.on('chat:rate_limited', ({ retryAfter }: { retryAfter: number }) => {
			rateLimitedUntil = Date.now() + retryAfter;
			if (rateLimitTimer) clearInterval(rateLimitTimer);
			// Force reactivity re-check every second so the countdown updates
			rateLimitTimer = setInterval(() => {
				if (Date.now() >= rateLimitedUntil) {
					if (rateLimitTimer) clearInterval(rateLimitTimer);
					rateLimitTimer = null;
					rateLimitedUntil = 0;
				}
			}, 500);
		});

		const vcSnapshotInit = new Set<string>();
		sock.on('voice:channel_update', ({ channelId, members }: { channelId: string; members: { userId: string; username: string; avatar: string | null }[] }) => {
			const isFirst = !vcSnapshotInit.has(channelId);
			vcSnapshotInit.add(channelId);
			if (!isFirst) {
				const prev = voiceChannelMembers[channelId] ?? [];
				const ch   = localChannels.find((c: any) => c.id === channelId);
				const chName = ch?.name ?? '';
				for (const m of members) {
					if (!prev.find(p => p.userId === m.userId)) {
						pushVoiceToast(m.username, m.avatar, 'join', chName);
					}
				}
				for (const m of prev) {
					if (!members.find(p => p.userId === m.userId)) {
						pushVoiceToast(m.username, m.avatar ?? null, 'leave', chName);
					}
				}
			}
			voiceChannelMembers = { ...voiceChannelMembers, [channelId]: members };
			voiceChannelMembersStore.update(s => ({ ...s, [channelId]: members }));
		});

		// Demander un snapshot vocal immédiatement après avoir branché le listener.
		// Nécessaire quand le socket était déjà connecté (navigation SvelteKit) —
		// le snapshot initial a été envoyé avant le montage de ce composant.
		sock.emit('voice:request_snapshot');

		// Join first channel
		if (selectedChannel) sock.emit('chat:join', selectedChannel.id);

		// Watch all other text channels for unread notifications (no history)
		const watchIds = localChannels
			.filter((c: any) => c.type !== 'voice' && c.id !== selectedChannel?.id)
			.map((c: any) => c.id);
		if (watchIds.length) sock.emit('chat:watch', watchIds);
	}

	function normalizeMsg(msg: Message): Message {
		return {
			...msg,
			reactions:         msg.reactions ?? [],
			is_deleted:        msg.is_deleted ?? false,
			edited_at:         msg.edited_at ?? null,
			reply_to_id:       msg.reply_to_id ?? null,
			reply_to_username: msg.reply_to_username ?? null,
			reply_to_content:  msg.reply_to_content ?? null,
		};
	}

	// ── Link preview ──────────────────────────────────────────────────────────
	const URL_RE = /https?:\/\/[^\s<>"']+/gi;

	async function fetchPreview(url: string) {
		if (linkPreviews.has(url)) return;
		linkPreviews = new Map(linkPreviews).set(url, false); // mark as loading
		try {
			const { PUBLIC_API_URL } = await import('$app/env/public');
			const res = await fetch(`${PUBLIC_API_URL}/api/v1/chat/unfurl?url=${encodeURIComponent(url)}`, {
				headers: token ? { Authorization: `Bearer ${token}` } : {}
			});
			if (res.ok) {
				const data = await res.json();
				linkPreviews = new Map(linkPreviews).set(url, data);
			}
		} catch { /* ignore */ }
	}

	// ── Sons vocaux (Web Audio API — aucun fichier externe) ───────────────────
	function playVoiceChime(type: 'self_join' | 'self_leave' | 'peer_join' | 'peer_leave') {
		if (!browser) return;
		try {
			const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
			const master = ctx.createGain();
			master.connect(ctx.destination);
			const now = ctx.currentTime;

			const note = (freq: number, start: number, dur: number, vol = 0.11) => {
				const osc = ctx.createOscillator();
				const env = ctx.createGain();
				osc.type = 'sine';
				osc.frequency.value = freq;
				osc.connect(env);
				env.connect(master);
				env.gain.setValueAtTime(0, now + start);
				env.gain.linearRampToValueAtTime(vol, now + start + 0.018);
				env.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
				osc.start(now + start);
				osc.stop(now + start + dur + 0.05);
			};

			if      (type === 'self_join')  { note(880, 0, 0.22, 0.14); note(1320, 0.13, 0.30, 0.12); }
			else if (type === 'self_leave') { note(660, 0, 0.20, 0.12); note(440,  0.11, 0.28, 0.10); }
			else if (type === 'peer_join')  { note(1100, 0, 0.22, 0.08); }
			else                            { note(660,  0, 0.22, 0.07); }

			setTimeout(() => ctx.close(), 1500);
		} catch { /* AudioContext non dispo (SSR / test) */ }
	}

	function pushVoiceToast(username: string, avatar: string | null, action: 'join' | 'leave', channelName: string) {
		const id = Math.random().toString(36).slice(2);
		voiceEventsStore.update(evts => [...evts, { id, username, avatar, action, channelName }]);
		setTimeout(() => voiceEventsStore.update(evts => evts.filter(e => e.id !== id)), 4000);
		playVoiceChime(action === 'join' ? 'peer_join' : 'peer_leave');
	}

	function extractUrls(content: string | null): string[] {
		if (!content) return [];
		// Strip HTML tags, find bare URLs
		const text = content.replace(/<[^>]*>/g, ' ');
		// Un lien vers un contenu de CETTE instance a sa carte Nodyx (LinkCards), pas d'aperçu externe
		const external = (text.match(URL_RE) ?? []).filter(u => !toInternalPath(u, ORIGIN));
		return [...new Set(external.slice(0, 1))]; // max 1 preview per message
	}

	// Fetch previews for new messages (only plain-text URL messages)
	$effect(() => {
		for (const msg of messages) {
			if (msg.is_deleted || !msg.content) continue;
			// Only unfurl if the message is just a URL (no other significant text)
			const text = msg.content.replace(/<[^>]*>/g, '').trim();
			if (!URL_RE.test(text)) continue;
			URL_RE.lastIndex = 0;
			const urls = extractUrls(msg.content);
			for (const url of urls) {
				if (!linkPreviews.has(url)) fetchPreview(url);
			}
		}
	});

	function handleGlobalKeydown(e: KeyboardEvent) {
		if (!voiceState.pttMode) return;
		if (e.key === 'Alt' && !e.repeat) { e.preventDefault(); startPTT(); }
	}
	function handleGlobalKeyup(e: KeyboardEvent) {
		if (!voiceState.pttMode) return;
		if (e.key === 'Alt') stopPTT();
	}

	onMount(async () => {
		if (!browser) return;
		loadCustomEmojis();   // emojis custom de l'instance (:shortcode:)
		// Detect configured GIF provider
		const { PUBLIC_TENOR_KEY, PUBLIC_GIPHY_KEY } = await import('$app/env/public');
		if (PUBLIC_TENOR_KEY) gifProvider = 'tenor';
		else if (PUBLIC_GIPHY_KEY) gifProvider = 'giphy';

		const existing = getSocket();
		if (existing) {
			setupSocketListeners(existing);
		} else {
			const unsub = socket.subscribe((sock) => {
				if (sock) { setupSocketListeners(sock); unsub(); }
			});
		}

		// P2P message bus (typing + reactions from peers)
		window.addEventListener('p2p:message', handleP2PMessage);
		// Close picker on outside click
		document.addEventListener('click', onDocClick);
		document.addEventListener('keydown', handleGlobalKeydown);
		document.addEventListener('keyup', handleGlobalKeyup);
	});

	onDestroy(() => {
		if (s && selectedChannel) s.emit('chat:leave', selectedChannel.id);
		// Do NOT call p2pManager.leaveChannel() here — the DataChannel must survive navigation
		// (e.g. user goes to /library while staying in the same channel).
		// leaveChannel() is called automatically by joinChannel() when switching channels.
		if (typingThrottle) clearTimeout(typingThrottle);
		Object.values(typingMap).forEach((e) => clearTimeout(e.timer));
		if (browser) {
			window.removeEventListener('p2p:message', handleP2PMessage);
			document.removeEventListener('click', onDocClick);
			document.removeEventListener('keydown', handleGlobalKeydown);
			document.removeEventListener('keyup', handleGlobalKeyup);
		}
	});

	function onDocClick(e: MouseEvent) {
		const target = e.target as HTMLElement;
		if (!target.closest('[data-picker]')) pickerMsgId = null;
		if (!target.closest('[data-gif-picker]')) { showGifPicker = false; }
		if (!target.closest('[data-emoji-picker]')) { showComposerEmoji = false; }
		if (!target.closest('[data-msg-actions]')) longPressMsg = null;
	}

	// ── GIF picker ────────────────────────────────────────────────────────────
	async function searchGifs(q: string) {
		if (!q.trim() || !gifProvider) { gifResults = []; return; }
		gifLoading = true;
		try {
			const { PUBLIC_TENOR_KEY, PUBLIC_GIPHY_KEY } = await import('$app/env/public');

			if (gifProvider === 'tenor' && PUBLIC_TENOR_KEY) {
				const res = await fetch(
					`https://tenor.googleapis.com/v2/search?q=${encodeURIComponent(q)}&key=${PUBLIC_TENOR_KEY}&limit=20&media_filter=gif`
				);
				if (res.ok) {
					const data = await res.json();
					gifResults = (data.results ?? []).map((r: any) => ({
						id:      r.id,
						preview: r.media_formats?.tinygif?.url ?? r.media_formats?.gif?.url,
						url:     r.media_formats?.gif?.url,
					}));
				}
			} else if (gifProvider === 'giphy' && PUBLIC_GIPHY_KEY) {
				const res = await fetch(
					`https://api.giphy.com/v1/gifs/search?q=${encodeURIComponent(q)}&api_key=${PUBLIC_GIPHY_KEY}&limit=20&rating=g`
				);
				if (res.ok) {
					const data = await res.json();
					gifResults = (data.data ?? []).map((r: any) => ({
						id:      r.id,
						preview: r.images?.fixed_height_small?.url ?? r.images?.downsized?.url,
						url:     r.images?.downsized?.url ?? r.images?.original?.url,
					}));
				}
			}
		} catch { /* ignore */ }
		finally { gifLoading = false; }
	}

	function onGifInput() {
		if (gifTimer) clearTimeout(gifTimer);
		gifTimer = setTimeout(() => searchGifs(gifQuery), 400);
	}

	function sendGif(url: string) {
		if (!s || !selectedChannel) return;
		// Only allow https GIF URLs — prevents data:/javascript: injection in img src
		if (!/^https:\/\//i.test(url)) return;
		const safeUrl = url.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
		const content = `<img src="${safeUrl}" alt="" style="max-width:360px;border-radius:8px;">`;
		s.emit('chat:send', { channelId: selectedChannel.id, content });
		showGifPicker = false;
		gifQuery = '';
		gifResults = [];
	}

	// ── Mobile long-press ─────────────────────────────────────────────────────
	function handleTouchStart(msgId: string) {
		longPressTimer = setTimeout(() => { longPressMsg = msgId; }, 450);
	}
	function handleTouchEnd() {
		if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
	}

	// ── Scroll ────────────────────────────────────────────────────────────────
	// `force` re-scrolls over ~1s to catch async-loaded content (avatars, unfurl
	// previews, GIFs) that pushes the bottom down after the initial scroll.
	async function scrollToBottom(opts: { force?: boolean } = {}) {
		await tick();
		const pin = () => { if (messagesEl) messagesEl.scrollTop = messagesEl.scrollHeight; };
		pin();
		isAtBottom = true;
		unreadWhileScrolled = 0;
		if (opts.force) {
			for (const ms of [50, 150, 350, 600, 1000]) {
				setTimeout(() => { if (isAtBottom) pin(); }, ms);
			}
		}
	}

	async function handleScroll() {
		if (!messagesEl) return;
		const distFromBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight;
		isAtBottom = distFromBottom < 80;
		if (isAtBottom) unreadWhileScrolled = 0;
		if (isLoadingOld || noMoreHistory || messages.length === 0) return;
		if (messagesEl.scrollTop > 80) return;

		isLoadingOld = true;
		const before    = messages[0]?.created_at;
		const prevHeight = messagesEl.scrollHeight;

		try {
			const { PUBLIC_API_URL } = await import('$app/env/public');
			const res = await fetch(
				`${PUBLIC_API_URL}/api/v1/chat/channels/${selectedChannel?.id}/history?limit=50&before=${encodeURIComponent(before)}`,
				{ headers: token ? { Authorization: `Bearer ${token}` } : {} }
			);
			if (res.ok) {
				const { messages: older } = await res.json();
				if (older.length === 0) {
					noMoreHistory = true;
				} else {
					messages = [...older.map(normalizeMsg), ...messages];
					await tick();
					if (messagesEl) messagesEl.scrollTop = messagesEl.scrollHeight - prevHeight;
				}
			}
		} catch { /* ignore */ }
		finally { isLoadingOld = false; }
	}

	// ── Jeux du chat ──────────────────────────────────────────────────────────
	// /roll, /flip, /8ball, /rps sont tirés par le SERVEUR (lot C2, D56) : on lui
	// envoie le texte de la commande (chat:command), il tire et publie le résultat
	// avec la marque « Lancé par Nodyx ». Avant, le navigateur tirait lui-même :
	// n'importe qui pouvait écrire un faux résultat.
	const GAME_COMMAND = /^\/(roll|flip|8ball|rps)(?:\s|$)/i;

	// ── Send ──────────────────────────────────────────────────────────────────
	// « Tu es sûr ? » (OctoGuard, lot 5) : avant l'envoi, OctoGuard dit s'il
	// retiendrait ou refuserait ce message. Le bandeau ne vaut que pour CE texte,
	// dans CE salon : il disparaît dès qu'on le modifie ou qu'on change de salon.
	let nudge = $state<{ n: Nudge; source: 'plain' | 'rich'; text: string; channelId: string } | null>(null);
	let prechecking = $state(false);
	const plainNudge = $derived(nudge && nudge.source === 'plain' && nudge.channelId === selectedChannel?.id && nudge.text === inputText.trim() ? nudge.n : null);
	const richNudge = $derived(nudge && nudge.source === 'rich' && showRichModal && nudge.channelId === selectedChannel?.id && nudge.text === richContent.trim() ? nudge.n : null);

	/** true : on peut envoyer. false : le bandeau est affiché (ou une vérification est en cours). */
	async function passesPrecheck(source: 'plain' | 'rich', content: string, channelId: string): Promise<boolean> {
		if (prechecking) return false;
		prechecking = true;
		try {
			const n = await precheckMessage(token, 'chat', content);
			if (!n) return true;
			nudge = { n, source, text: content, channelId };
			return false;
		} finally {
			prechecking = false;
		}
	}

	function reformulate() {
		const source = nudge?.source;
		nudge = null;
		if (source === 'plain') document.querySelector<HTMLTextAreaElement>('textarea#chat-input')?.focus();
	}

	async function sendMessage(force = false, mentionsConfirmed = false) {
		// Une commande locale (/help) agit dans la page : elle ne part jamais dans le salon
		if (exactSlash(inputText)?.local === 'help') { openHelpFromCommand(); return; }
		// /événement : n'est jamais envoyé, ouvre le formulaire déjà rempli
		if (EVENT_COMMAND.test(inputText.trim())) { openEventForm(); return; }
		if (!s || !selectedChannel || !inputText.trim()) return;
		// D51 : un grand groupe demande une confirmation, donnée par le panneau d'avertissement
		if (mentionGateBlocked && !mentionsConfirmed) return;
		const channelId = selectedChannel.id;
		// Un jeu : le serveur tire (rien à pré-vérifier ici, le cœur juge la question de /8ball)
		if (GAME_COMMAND.test(inputText.trim())) {
			s.emit('chat:command', { channelId, text: inputText.trim(), replyToId: replyTo?.id ?? null });
			inputText = '';
			pickedMentions = [];
			pickedPlaces = [];
			showMentions = false;
			showPlaces = false;
			replyTo = null;
			ajusterHauteur(document.querySelector<HTMLTextAreaElement>('textarea#chat-input'));
			return;
		}
		const content   = withMarks(inputText.trim());
		if (!force && !(await passesPrecheck('plain', content, channelId))) return;
		// Pendant la vérification, on a pu changer de salon ou de texte : on ne part pas
		if (selectedChannel?.id !== channelId || withMarks(inputText.trim()) !== content) return;
		nudge = null;
		s.emit('chat:send', { channelId, content, replyToId: replyTo?.id ?? null });
		inputText = '';
		pickedMentions = [];
		pickedPlaces = [];
		showMentions = false;
		showPlaces = false;
		replyTo = null;
		// Le champ vient d'être vidé : sans ça il resterait à la hauteur du
		// message qu'on vient d'envoyer.
		ajusterHauteur(document.querySelector<HTMLTextAreaElement>('textarea#chat-input'));
	}

	async function sendRich(force = false, mentionsConfirmed = false) {
		if (!s || !richContent.trim()) return;
		if (richMentionBlocked && !mentionsConfirmed) return;
		if (!editingRichId && selectedChannel && !force) {
			const channelId = selectedChannel.id;
			const html = richContent.trim();
			if (!(await passesPrecheck('rich', html, channelId))) return;
			if (selectedChannel?.id !== channelId || richContent.trim() !== html) return;
		}
		nudge = null;
		if (editingRichId) {
			// Réédition : on renvoie le HTML complet (table/colonnes/br préservés)
			s.emit('chat:edit', { messageId: editingRichId, content: richContent });
		} else {
			if (!selectedChannel) return;
			s.emit('chat:send', { channelId: selectedChannel.id, content: richContent, replyToId: replyTo?.id ?? null });
			replyTo = null;
		}
		richContent = '';
		editorKey++;
		closeRichModal();
	}

	function htmlToText(html: string): string {
		return new DOMParser().parseFromString(html, 'text/html').body.textContent ?? ''
	}

	// ── Reply / Pin ───────────────────────────────────────────────────────────
	function startReply(msg: Message) {
		const plain = htmlToText(msg.content ?? '');
		replyTo = { id: msg.id, author_username: msg.author_username, content: plain.slice(0, 80) };
		longPressMsg = null;
		// Focus textarea
		setTimeout(() => document.querySelector<HTMLTextAreaElement>('textarea#chat-input')?.focus(), 50);
	}

	function pinMessage(msg: Message) {
		if (!s || !selectedChannel) return;
		const already = pinnedMessage?.id === msg.id;
		s.emit('chat:pin', { channelId: selectedChannel.id, messageId: already ? null : msg.id });
		longPressMsg = null;
	}

	function handleKeydown(e: KeyboardEvent) {
		// Liste du « / » : flèches, Tab, Entrée, Échap. Entrée sur une commande déjà
		// écrite en entier (« /flip ») l'envoie, au lieu de la réécrire.
		if (showCommands) {
			if (e.key === 'ArrowDown') { e.preventDefault(); cmdIndex = (cmdIndex + 1) % suggestions.length; return; }
			if (e.key === 'ArrowUp')   { e.preventDefault(); cmdIndex = (cmdIndex - 1 + suggestions.length) % suggestions.length; return; }
			if (e.key === 'Escape')    { e.preventDefault(); cmdDismissed = true; return; }
			const exact = !!exactSlash(inputText);
			if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !exact)) {
				e.preventDefault(); const c = suggestions[cmdIndex]; if (c) pickCommand(c); return;
			}
		}
		// L'aperçu de /événement : Entrée ouvre le formulaire, Échap annule
		if (eventDraft && !showCommands) {
			if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); openEventForm(); return; }
			if (e.key === 'Escape') { e.preventDefault(); cancelEventCommand(); return; }
		}
		// « # » : flèches, Entrée, Tab, Échap
		if (showPlaces && placeSuggestions.length) {
			if (e.key === 'ArrowDown') { e.preventDefault(); placeIndex = Math.min(placeIndex + 1, placeSuggestions.length - 1); return; }
			if (e.key === 'ArrowUp')   { e.preventDefault(); placeIndex = Math.max(placeIndex - 1, 0); return; }
			if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); const p = placeSuggestions[placeIndex]; if (p) selectPlace(p); return; }
			if (e.key === 'Escape')    { e.preventDefault(); showPlaces = false; placeSeq++; return; }
		}
		// @mention navigation
		if (showMentions) {
			if (e.key === 'ArrowDown')  { e.preventDefault(); mentionIndex = Math.min(mentionIndex + 1, mentionSuggestions.length - 1); return; }
			if (e.key === 'ArrowUp')    { e.preventDefault(); mentionIndex = Math.max(mentionIndex - 1, 0); return; }
			if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); if (mentionSuggestions[mentionIndex]) selectMention(mentionSuggestions[mentionIndex]); return; }
			if (e.key === 'Escape')     { showMentions = false; return; }
		}
		if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void sendMessage(); }
		// Ctrl+Shift+E → open rich modal
		if (e.key === 'E' && e.ctrlKey && e.shiftKey) { e.preventDefault(); openRichCompose(); }
	}

	/**
	 * Ajuste la hauteur du champ à son contenu.
	 *
	 * Le textarea était en `rows={1}` avec `resize-none` et un `max-h-32`, mais
	 * RIEN ne le faisait jamais grandir : il restait sur une ligne quel que soit
	 * le message, et le `scrollbar-width: thin` faisait apparaître une barre de
	 * défilement minuscule dès la deuxième ligne. On écrivait donc ses messages
	 * dans une fente.
	 *
	 * `height = 'auto'` avant la mesure n'est pas décoratif : sans cette remise
	 * à zéro, `scrollHeight` ne redescend jamais quand on efface du texte, et le
	 * champ resterait grand après avoir été vidé.
	 */
	function ajusterHauteur(el: HTMLTextAreaElement | null) {
		if (!el) return
		el.style.height = 'auto'
		// 128px = max-h-32, la borne au-delà de laquelle on rend la main au
		// défilement plutôt que de manger tout l'écran.
		el.style.height = Math.min(el.scrollHeight, 128) + 'px'
	}

	async function handleInput() {
		ajusterHauteur(document.querySelector<HTMLTextAreaElement>('textarea#chat-input'))
		cmdDismissed = false; cmdIndex = 0;

		// Typing indicator (throttled) — server + P2P fast path
		if (s && selectedChannel) {
			if (!typingThrottle) {
				s.emit('chat:typing', selectedChannel.id);
				// P2P fast path: peers see it near-instantly (~1–5ms vs ~100ms)
				p2pManager.send({ type: 'p2p:typing', userId, username: currentUsername });
				typingThrottle = setTimeout(() => { typingThrottle = null; }, 2000);
			}
		}

		// @mention detection
		const textarea  = document.querySelector<HTMLTextAreaElement>('textarea#chat-input');
		const cursor    = textarea?.selectionStart ?? inputText.length;
		const textBefore = inputText.slice(0, cursor);
		const match      = textBefore.match(MENTION_TRIGGER);

		// Dès « @ » seul : ceux qui parlent ici et ceux que tu mentionnes souvent (D50)
		if (match) {
			placeSeq++; showPlaces = false;
			mentionQuery = match[1];
			const seq = ++mentionSeq;
			const found = await suggestMentions(mentionQuery, token ?? null, { channelId: selectedChannel?.id });
			if (seq !== mentionSeq) return;          // une frappe plus récente a pris le relais
			mentionSuggestions = found;
			showMentions = found.length > 0;
			mentionIndex = 0;
		} else {
			mentionSeq++;
			showMentions = false;
			// « # » : un endroit (lot C4), dès « # » seul
			const pm = textBefore.match(PLACE_TRIGGER);
			if (pm) {
				placeQuery = pm[1] ?? '';
				const seq = ++placeSeq;
				const found = await suggestPlaces(placeQuery, token ?? null);
				if (seq !== placeSeq) return;
				placeSuggestions = found;
				showPlaces = found.length > 0;
				placeIndex = 0;
			} else {
				placeSeq++;
				showPlaces = false;
			}
		}
	}

	/** Choisir un endroit : « #Soirée jeux » dans le champ, la marque se pose à l'envoi. */
	function selectPlace(p: Place) {
		const textarea   = document.querySelector<HTMLTextAreaElement>('textarea#chat-input');
		const cursor     = textarea?.selectionStart ?? inputText.length;
		const textBefore = inputText.slice(0, cursor);
		const textAfter  = inputText.slice(cursor);
		const replaced   = textBefore.replace(/#((?:[\p{L}\p{N}_.'’-]+ ?){0,3})$/u, `#${p.title} `);
		inputText        = replaced + textAfter;
		if (!pickedPlaces.some(x => x.ref === p.ref)) pickedPlaces = [...pickedPlaces, { ref: p.ref, url: p.url, label: p.title, private: p.private, kind: p.kind }];
		showPlaces       = false;
		placeSeq++;
		setTimeout(() => { textarea?.focus(); textarea?.setSelectionRange(replaced.length, replaced.length); }, 0);
	}

	function selectMention(m: MentionSuggestion) {
		const textarea    = document.querySelector<HTMLTextAreaElement>('textarea#chat-input');
		const cursor      = textarea?.selectionStart ?? inputText.length;
		const textBefore  = inputText.slice(0, cursor);
		const textAfter   = inputText.slice(cursor);
		const label       = insertLabel(m, tFn);
		const replaced    = textBefore.replace(/@[\p{L}\p{N}_.\-]{0,30}$/u, `@${label} `);
		inputText         = replaced + textAfter;
		const ref         = refOf(m);
		if (!pickedMentions.some(p => p.ref === ref && p.label === label)) pickedMentions = [...pickedMentions, { ref, label }];
		showMentions      = false;
		mentionSeq++;
		// Re-focus textarea
		setTimeout(() => { textarea?.focus(); textarea?.setSelectionRange(replaced.length, replaced.length); }, 0);
	}

	// ── Reactions ─────────────────────────────────────────────────────────────
	function toggleEmojiPicker(msgId: string) {
		pickerMsgId = pickerMsgId === msgId ? null : msgId;
	}

	// Apply a reaction optimistically (add or toggle off) for a given reactor
	function applyReactionOptimistic(msgs: typeof messages, messageId: string, emoji: string, reactorId: string): typeof messages {
		return msgs.map(m => {
			if (m.id !== messageId) return m;
			const reactions = m.reactions ? [...m.reactions] : [];
			const idx = reactions.findIndex(r => r.emoji === emoji);
			if (idx >= 0) {
				const r = reactions[idx];
				const alreadyReacted = r.userReactedIds.includes(reactorId);
				if (alreadyReacted) {
					const newCount = r.count - 1;
					if (newCount <= 0) return { ...m, reactions: reactions.filter((_, i) => i !== idx) };
					return { ...m, reactions: reactions.map((r2, i) => i === idx
						? { ...r2, count: newCount, userReactedIds: r2.userReactedIds.filter(id => id !== reactorId) }
						: r2
					)};
				} else {
					return { ...m, reactions: reactions.map((r2, i) => i === idx
						? { ...r2, count: r2.count + 1, userReactedIds: [...r2.userReactedIds, reactorId] }
						: r2
					)};
				}
			} else {
				return { ...m, reactions: [...reactions, { emoji, count: 1, userReactedIds: [reactorId], usernames: [] }] };
			}
		});
	}

	// Trigger a brief pop animation on a reaction bubble (P2P path)
	function flashReaction(messageId: string, emoji: string) {
		const set = new Set(reactionFlash.get(messageId) ?? []);
		set.add(emoji);
		reactionFlash = new Map(reactionFlash).set(messageId, set);
		setTimeout(() => {
			const current = reactionFlash.get(messageId);
			if (current) { current.delete(emoji); reactionFlash = new Map(reactionFlash); }
		}, 550);
	}

	function reactTo(messageId: string, emoji: string) {
		if (!s) return;
		bumpEmoji(emoji);   // usage perso (Fréquents + barre rapide)
		messages = applyReactionOptimistic(messages, messageId, emoji, userId);
		flashReaction(messageId, emoji);
		p2pManager.send({ type: 'p2p:reaction', messageId, emoji, userId, username: currentUsername });
		s.emit('chat:react', { messageId, emoji });
		pickerMsgId = null;
		longPressMsg = null;
	}

	// ── Réactions flottantes Twitch-style ──────────────────────────────────────
	const FLOAT_EMOJIS  = ['🔥', '❤️', '😂', '👀', '💯', '🎉', '😎', '🚀', '👏', '💀'];
	const QUICK_EMOJIS  = ['👍', '❤️', '😂', '😮', '😢', '🔥', '🎉', '👀'];
	let floatCooldown = $state(false);

	function floatReact(emoji: string) {
		if (!s || !selectedChannel || floatCooldown) return;
		floatCooldown = true;
		const x = 0.05 + Math.random() * 0.82;  // position horizontale aléatoire 5–87%
		s.emit('chat:float_reaction', { channelId: selectedChannel.id, emoji, x });
		setTimeout(() => { floatCooldown = false; }, 280);
	}

	// P2P message handler — typing + reactions from peers
	function handleP2PMessage(e: Event) {
		const data = (e as CustomEvent).detail;
		if (!data?.type) return;

		if (data.type === 'p2p:typing') {
			const { userId: uid, username } = data;
			if (uid === userId) return; // ignore own echoes
			if (typingMap[uid]) clearTimeout(typingMap[uid].timer);
			const timer = setTimeout(() => {
				typingMap = Object.fromEntries(Object.entries(typingMap).filter(([k]) => k !== uid));
			}, 3000);
			typingMap = { ...typingMap, [uid]: { username, timer } };
		}

		if (data.type === 'p2p:reaction') {
			const { messageId, emoji, userId: reactorId } = data;
			if (reactorId === userId) return; // ignore own echoes
			messages = applyReactionOptimistic(messages, messageId, emoji, reactorId);
			flashReaction(messageId, emoji);
		}
	}

	// ── Inline edit ───────────────────────────────────────────────────────────
	function startEdit(msg: Message) {
		// Message structuré (table/colonnes/listes…) -> éditeur riche TipTap, sinon on perd la structure
		if (isRichContent(msg.content ?? '')) { openRichEdit(msg); return; }
		// Message simple -> édition inline rapide en texte
		editingMsg = { id: msg.id, content: htmlToText(msg.content ?? '') };
	}

	function confirmEdit() {
		if (!s || !editingMsg?.content.trim()) return;
		s.emit('chat:edit', { messageId: editingMsg.id, content: editingMsg.content });
		editingMsg = null;
	}

	function handleEditKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); confirmEdit(); }
		if (e.key === 'Escape') { editingMsg = null; }
	}

	// ── Delete ────────────────────────────────────────────────────────────────
	function confirmDelete(messageId: string) {
		if (!s || !confirm(tFn('chat.confirm_delete'))) return;
		s.emit('chat:delete', { messageId });
	}

	// ── Format ───────────────────────────────────────────────────────────────
	function formatTime(iso: string): string {
		return new Date(iso).toLocaleTimeString($locale, { hour: '2-digit', minute: '2-digit' });
	}

	function formatDate(iso: string): string {
		return new Date(iso).toLocaleDateString($locale, { day: 'numeric', month: 'short' });
	}

	function groupByDay(msgs: Message[]) {
		const groups: Array<{ day: string; messages: Message[] }> = [];
		for (const msg of msgs) {
			const day  = formatDate(msg.created_at);
			const last = groups.at(-1);
			if (last?.day === day) { last.messages.push(msg); }
			else { groups.push({ day, messages: [msg] }); }
		}
		return groups;
	}

	const messageGroups = $derived(groupByDay(messagesVisibles(messages)));

	// ── Current user info (for voice room display) ─────────────────────────────
	const myUsername = $derived(((data as unknown as { user?: { username?: string } }).user?.username) ?? '');
	const myAvatar   = $derived(((data as unknown as { user?: { avatar?: string | null } }).user?.avatar) ?? null);

	function openVoiceMemberPanel(m: { username: string; avatar: string | null }) {
		if (m.username === myUsername) {
			voicePanelTarget.set({ type: 'self', username: myUsername, avatar: myAvatar })
		} else {
			const peer = voiceState.peers.find((p: any) => p.username === m.username)
			if (peer) voicePanelTarget.set({ type: 'peer', socketId: peer.socketId })
		}
	}

</script>

<svelte:head><title>Chat · Nodyx</title></svelte:head>

<!-- Full-height layout — left and right offsets dynamically adjusted on collapse/expand -->
<div class="chat-shell fixed top-12 bottom-0 left-0 right-0 flex overflow-hidden z-10 bg-[var(--nx-sheet-bg,var(--nx-bg))]">

	<!-- ── Channel sidebar — mobile drawer only (layout sidebar handles desktop) ── -->
	<div class="lg:hidden">
		<ChannelSidebar
			{textChannels}
			{voiceChannels}
			selectedChannelId={selectedChannel?.id ?? null}
			{voiceState}
			{voiceChannelMembers}
			{isAdmin}
			{myUsername}
			{myAvatar}
			{token}
			{voiceError}
			bind:drawerOpen
			bind:localChannels
			onjoinChannel={joinChannel}
			onjoinVoice={handleJoinVoice}
			onopenVoiceMemberPanel={openVoiceMemberPanel}
			ondismissVoiceError={() => voiceError = null}
		/>
	</div>

	<!-- ── Main chat area ───────────────────────────────────────────────────── -->
	<div class="flex-1 flex flex-col min-w-0">

		{#if selectedChannel}

			{#if (selectedChannel as any).type === 'voice'}
				<!-- ── Voice room ────────────────────────────────────────────────── -->
				<VoiceRoom
					{selectedChannel}
					{voiceState}
					bind:drawerOpen
					{myUsername}
					{myAvatar}
					{token}
					socket={s}
					{userId}
					{canvasRecapChannelId}
					activities={data.activities ?? []}
					onjoinCurrentVoice={joinCurrentVoiceChannel}
				/>


			{:else}
				<!-- ── Text chat ──────────────────────────────────────────────────── -->
				<!-- Header -->
				<div class="h-11 shrink-0 flex items-center gap-3 px-4" style="background: var(--nx-surface); border-bottom: 1px solid color-mix(in srgb, var(--nx-text) 6%, transparent)">
					<!-- Mobile hamburger -->
					<button class="lg:hidden shrink-0 p-1.5 transition-colors" style="color: var(--nx-text-muted)"
					        onclick={() => drawerOpen = true} aria-label={tFn('chat.open_channels_aria')} aria-expanded={drawerOpen} aria-controls="channels-drawer">
						<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
							<path stroke-linecap="round" stroke-linejoin="round" d="M4 6h16M4 12h16M4 18h16"/>
						</svg>
					</button>
					<!-- Channel name -->
					<div class="flex items-center gap-2 min-w-0">
						<span class="text-sm font-black shrink-0" style="color: var(--nx-accent-2-soft); font-family: 'Space Grotesk', sans-serif">#</span>
						<span class="text-sm font-bold truncate" style="color: var(--nx-text); font-family: 'Space Grotesk', sans-serif">{selectedChannel.name}</span>
						{#if selectedChannel.description}
							<span class="hidden sm:inline text-[11px] truncate" style="color: var(--nx-text-muted); border-left: 1px solid color-mix(in srgb, var(--nx-text) 8%, transparent); padding-left: 0.75rem; margin-left: 0.25rem">{selectedChannel.description}</span>
						{/if}
					</div>
					<!-- P2P indicator -->
					<div class="ml-auto flex items-center gap-2 shrink-0">
						{#if $p2pStatus === 'p2p'}
							<div class="flex items-center gap-1.5 px-2 h-6 cursor-default"
							     style="background: rgba(234,179,8,.06); border: 1px solid rgba(234,179,8,.2)"
							     title={tFn('chat.p2p_peers', { n: String($p2pPeerCount) })}>
								<span class="relative flex h-1.5 w-1.5 shrink-0">
									<span class="animate-ping absolute inline-flex h-full w-full rounded-full opacity-60" style="background: #eab308"></span>
									<span class="relative inline-flex h-1.5 w-1.5 rounded-full" style="background: #eab308"></span>
								</span>
								<svg class="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="#eab308"><path d="M13 2L4.09 12.96A1 1 0 005 14h7v8l8.91-10.96A1 1 0 0020 10h-7V2z"/></svg>
								<span class="text-[10px] font-black uppercase tracking-wider" style="color: #eab308">P2P</span>
								<span class="text-[10px] font-black tabular-nums" style="color: #ca8a04">{$p2pPeerCount}</span>
							</div>
						{:else if $p2pStatus === 'connecting'}
							<div class="flex items-center gap-1.5 px-2 h-6" style="border: 1px solid color-mix(in srgb, var(--nx-text) 5%, transparent)">
								<span class="w-1.5 h-1.5 rounded-full animate-pulse" style="background: var(--nx-text-faint)"></span>
								<span class="text-[10px] font-black uppercase tracking-wider" style="color: var(--nx-text-muted)">P2P</span>
							</div>
						{/if}
					</div>
				</div>

			<!-- Pinned message banner -->
			{#if pinnedMessage && showPinned}
				<div class="shrink-0 flex items-center gap-2.5 px-4 py-1.5 text-xs" style="background: rgb(var(--nx-accent-2-rgb) / .06); border-bottom: 1px solid rgb(var(--nx-accent-2-rgb) / .15)">
					<svg class="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="var(--nx-accent-2-soft)"><path d="M16 12V4h1V2H7v2h1v8l-2 2v2h5v6h2v-6h5v-2l-2-2z"/></svg>
					<span class="font-black uppercase tracking-wider shrink-0 text-[10px]" style="color: var(--nx-accent-2-soft); font-family: 'Space Grotesk', sans-serif">{tFn('chat.pinned')}</span>
					<span class="truncate flex-1" style="color: var(--nx-text-muted)">
						<span class="font-semibold" style="color: var(--nx-text-muted)">{pinnedMessage.author_username} · </span>{pinnedMessage.content?.replace(/<[^>]*>/g, '').slice(0, 120) ?? ''}
					</span>
					{#if canModerateContent}
						<button onclick={() => s?.emit('chat:pin', { channelId: selectedChannel?.id, messageId: null })}
						        class="ml-auto shrink-0 transition-colors w-4 h-4 flex items-center justify-center text-sm leading-none" style="color: var(--nx-text-muted)" title={tFn('chat.unpin')} aria-label={tFn('chat.unpin')}>×</button>
					{:else}
						<button onclick={() => showPinned = false}
						        class="ml-auto shrink-0 transition-colors w-4 h-4 flex items-center justify-center text-sm leading-none" style="color: var(--nx-text-muted)" title={tFn('chat.hide')} aria-label={tFn('chat.hide')}>×</button>
					{/if}
				</div>
			{/if}

			<!-- Messages -->
			<div class="flex-1 relative min-h-0">
			<div
                class="absolute inset-0 overflow-y-auto px-0 py-3 space-y-0 custom-scrollbar"
                bind:this={messagesEl}
                role="log"
                aria-live="polite"
                aria-label={selectedChannel.name}
                onscroll={handleScroll}
                style="scrollbar-width: thin; scrollbar-color: color-mix(in srgb, var(--nx-text) 6%, transparent) transparent"
            >
				{#if isLoadingOld}
					<p class="text-center text-xs text-[var(--nx-text-muted)] py-2">{tFn('common.loading')}</p>
				{/if}
				{#if noMoreHistory && messages.length > 0}
					<p class="text-center text-xs text-[var(--nx-text-muted)] py-2">{tFn('chat.history_start')}</p>
				{/if}

				{#each messageGroups as group (group.day)}
					<!-- Day separator -->
					<div class="flex items-center gap-3 my-4 px-4">
						<div class="flex-1 h-px" style="background: linear-gradient(to right, transparent, color-mix(in srgb, var(--nx-text) 6%, transparent))"></div>
						<span class="text-[10px] font-black uppercase tracking-[.15em] px-3 py-1 shrink-0" style="color: var(--nx-text-muted); background: color-mix(in srgb, var(--nx-text) 3%, transparent); border: 1px solid color-mix(in srgb, var(--nx-text) 5%, transparent); font-family: 'Space Grotesk', sans-serif">{group.day}</span>
						<div class="flex-1 h-px" style="background: linear-gradient(to left, transparent, color-mix(in srgb, var(--nx-text) 6%, transparent))"></div>
					</div>

					{#each group.messages as msg, i (msg.id)}
					{@const prevMsg = group.messages[i - 1]}
					{@const isSameAuthor = prevMsg && prevMsg.author_id === msg.author_id}
					{@const timeDiff = prevMsg ? (new Date(msg.created_at).getTime() - new Date(prevMsg.created_at).getTime()) / 1000 / 60 : 0}
					{@const shouldGroup = isSameAuthor && timeDiff < 5 && !msg.is_deleted && !prevMsg.is_deleted}
					{@const actionsVisible = pickerMsgId === msg.id || longPressMsg === msg.id}
					<div
						class="group message-row relative flex items-start gap-3 px-4 transition-all {shouldGroup ? 'py-px' : 'pt-2.5 pb-px'}"
						data-mention-scope
						style="background: transparent"
						role="listitem"
						onmouseenter={(e) => (e.currentTarget as HTMLElement).style.background = 'color-mix(in srgb, var(--nx-text) 1.8%, transparent)'}
						onmouseleave={(e) => (e.currentTarget as HTMLElement).style.background = 'transparent'}
						ontouchstart={() => handleTouchStart(msg.id)}
						ontouchend={handleTouchEnd}
						ontouchmove={handleTouchEnd}
					>
						<!-- Left accent bar on hover -->
						<span class="absolute left-0 top-0 bottom-0 w-0.5 opacity-0 group-hover:opacity-100 transition-opacity" style="background: linear-gradient(to bottom, color-mix(in srgb, var(--nx-accent-2-strong) 27%, transparent), color-mix(in srgb, var(--nx-cyan) 27%, transparent))"></span>
						<!-- Avatar / time -->
						<div class="w-9 shrink-0 flex justify-center" style="padding-top: 2px">
							{#if !shouldGroup}
								{#if msg.author_avatar}
									<img src={msg.author_avatar} alt={msg.author_username}
										class="w-9 h-9 object-cover" style="outline: 1px solid color-mix(in srgb, var(--nx-text) 7%, transparent)" />
								{:else}
									<div class="w-9 h-9 flex items-center justify-center font-black text-[11px] text-white select-none"
									     style="background: linear-gradient(135deg, var(--nx-accent-2-strong), var(--nx-cyan-deep))">
										{msg.author_username.charAt(0).toUpperCase()}
									</div>
								{/if}
							{:else}
								<span class="text-[9px] tabular-nums opacity-0 group-hover:opacity-100 transition-opacity select-none" style="color: var(--nx-text-muted); padding-top: 3px">
									{formatTime(msg.created_at)}
								</span>
							{/if}
						</div>

						<!-- Content -->
						<div class="min-w-0 flex-1">
							{#if !shouldGroup}
								<div class="flex items-baseline gap-2 mb-0.5">
									<button
										type="button"
										class="chat-username text-sm font-black cursor-pointer hover:brightness-125 transition-all {buildAnimClass({ nameAnimation: msg.author_name_animation })}"
										style={buildNameStyle({ nameColor: msg.author_name_color, nameGlow: msg.author_name_glow, nameGlowIntensity: msg.author_name_glow_intensity, nameFontFamily: msg.author_name_font_family }, 'var(--nx-text)', $isDarkTheme)}
										onclick={(e) => openProfilePopup(e, msg.author_username)}
									>
										{msg.author_username}
									</button>
									<span class="text-[10px] tabular-nums" style="color: var(--nx-text-muted)">
										{formatTime(msg.created_at)}
									</span>
									{#if msg.edited_at && !msg.is_deleted}
										<span class="text-[10px] italic" style="color: var(--nx-text-muted)">{tFn('chat.edited')}</span>
									{/if}
								</div>
							{/if}

							<!-- Reply quote -->
							{#if msg.reply_to_id && !msg.is_deleted}
								<div class="flex items-center gap-2 mb-1.5 pl-2 py-0.5 opacity-70" style="border-left: 2px solid var(--nx-accent-2-strong)">
									<span class="text-[10px] font-bold shrink-0" style="color: var(--nx-accent-2-soft)">{msg.reply_to_username}</span>
									<span class="text-[10px] truncate" style="color: var(--nx-text-muted)">{msg.reply_to_content?.replace(/<[^>]*>/g, '').slice(0, 100) ?? tFn('chat.deleted')}</span>
								</div>
							{/if}

							{#if msg.is_deleted}
								<em class="text-xs text-[var(--nx-text-muted)] italic select-none">{tFn('chat.deleted')}</em>
							{:else if editingMsg?.id === msg.id}
								<div class="bg-[var(--nx-surface-raised)] p-2 rounded-xl border border-indigo-500/50 mt-1 shadow-2xl">
									<textarea
										class="w-full bg-transparent text-sm text-white outline-hidden resize-none custom-scrollbar"
										rows={2}
										bind:value={editingMsg.content}
										onkeydown={handleEditKeydown}
									></textarea>
									<div class="flex justify-end gap-2 mt-2">
										<button onclick={() => { editingMsg = null }} class="text-[10px] font-black text-[var(--nx-text-muted)] hover:text-white uppercase tracking-widest">{tFn('common.cancel')}</button>
										<button onclick={confirmEdit} class="text-[10px] font-black text-[var(--nx-accent-soft)] hover:text-[var(--nx-accent-strong)] uppercase tracking-widest underline">{tFn('common.validate')}</button>
									</div>
								</div>
							{:else if msg.poll_id}
							<!-- ── Sondage intégré ── -->
							<PollCard pollId={msg.poll_id} inline={true} {token} socket={s} />
							{:else if msg.game}
							<!-- ── Jeu tiré par le serveur ── -->
							<GameResult game={msg.game} author={msg.author_username} />
						{:else}
								<div class="nodyx-prose text-sm leading-relaxed break-words" style="color: var(--nx-text)" hidden={soleIds.has(msg.id)} use:mentionChips={{ html: msg.content ?? '', token: token ?? null, me: userId }} use:placeChips={{ html: msg.content ?? '', token: token ?? null }}>
									{@html renderCustomEmojis(linkifyHtml(msg.content ?? ''), customEmojis)}
									{#if shouldGroup && msg.edited_at}
										<span class="text-[9px] italic ml-2" style="color: var(--nx-text-muted)">{tFn('chat.edited')}</span>
									{/if}
								</div>
								<!-- Cartes « Nodyx relié » : sujets, réponses, événements de cette instance -->
								<LinkCards html={msg.content ?? ''} {token} onsole={(v) => setSole(msg.id, v)} />
								{#if msg.author_id === userId && cardsRemoved.has(msg.id) && msg.content?.includes('data-card="off"')}
									<p class="mt-1 text-[11.5px] flex gap-1.5 items-center" style="color: var(--nx-text-faint)">
										{tFn('link_card.removed_note')}
										<button type="button" class="underline" style="color: var(--nx-header-accent)" onclick={() => restoreCards(msg)}>{tFn('link_card.restore')}</button>
									</p>
								{/if}
								<!-- Link preview card -->
								{#each extractUrls(msg.content) as previewUrl (previewUrl)}
									{@const preview = linkPreviews.get(previewUrl)}
									{#if preview && typeof preview === 'object' && (preview.title || preview.image)}
										<a
											href={previewUrl}
											target="_blank"
											rel="noopener noreferrer"
											class="mt-2 flex gap-3 bg-[var(--nx-surface-raised)]/60 border border-gray-700/60 rounded-xl overflow-hidden max-w-sm hover:border-indigo-600/40 transition-colors no-underline"
											style="display:flex; text-decoration:none;"
										>
											{#if preview.image}
												<img src={preview.image} alt="" class="w-20 h-20 object-cover shrink-0" loading="lazy" />
											{/if}
											<div class="flex-1 p-2.5 min-w-0">
												{#if preview.siteName}
													<p class="text-[10px] text-[var(--nx-accent-soft)] font-bold uppercase tracking-wide truncate">{preview.siteName}</p>
												{/if}
												{#if preview.title}
													<p class="text-xs font-semibold text-white truncate mt-0.5">{preview.title}</p>
												{/if}
												{#if preview.description}
													<p class="text-[11px] text-[var(--nx-text-muted)] line-clamp-2 mt-0.5">{preview.description}</p>
												{/if}
											</div>
										</a>
									{/if}
								{/each}
							{/if}

							<!-- Reactions -->
							{#if !msg.is_deleted && msg.reactions.length > 0}
								<div class="flex flex-wrap items-center gap-1 mt-1.5">
									{#each msg.reactions as r (r.emoji)}
										<button
											onclick={() => reactTo(msg.id, r.emoji)}
											title={r.usernames?.join(', ') || r.userReactedIds.join(', ')}
											class="chat-reaction-pill flex items-center gap-1 px-2 h-6 text-[11px] font-bold
											       {reactionFlash.get(msg.id)?.has(r.emoji) ? 'p2p-pop' : ''}
											       {r.userReactedIds.includes(userId) ? 'chat-reaction-mine' : 'chat-reaction-other'}"
										>
											<span>{@html renderCustomEmojis(r.emoji, customEmojis)}</span>
											<span class="tabular-nums">{r.count}</span>
										</button>
									{/each}
								</div>
							{/if}
						</div>

						<!-- Action toolbar — visible on hover (desktop) or long-press (mobile) -->
						{#if !msg.is_deleted}
							<div
								data-msg-actions
								class="{actionsVisible ? 'flex' : 'hidden group-hover:flex'} items-center gap-0.5 absolute right-4 -top-4 px-1 py-1 shadow-2xl z-20"
								style="background: var(--nx-surface); border: 1px solid color-mix(in srgb, var(--nx-text) 8%, transparent)"
							>
								<!-- Emojis Perso (instance) en tête, direct au survol -->
									{#each hoverBarEmojis as ce (ce.shortcode)}
										<button
											onclick={() => reactTo(msg.id, `:${ce.shortcode}:`)}
											title={`:${ce.shortcode}:`}
											class="w-7 h-7 flex items-center justify-center rounded transition-all hover:scale-125 hover:bg-[color-mix(in_srgb,var(--nx-text)_7%,transparent)]">
											<img src={ce.url} alt={`:${ce.shortcode}:`} class="w-5 h-5 object-contain" draggable="false" />
										</button>
									{/each}
									{#if customEmojis.length > 0}<span class="w-px h-4 mx-0.5" style="background: rgb(var(--nx-accent-2-rgb) / .4)"></span>{/if}
									<!-- Quick reactions (8 emojis directs) -->
								{#each QUICK_EMOJIS as qe}
									<button
										onclick={() => reactTo(msg.id, qe)}
										title={qe}
										class="w-7 h-7 flex items-center justify-center text-base rounded transition-all hover:scale-125 hover:bg-[color-mix(in_srgb,var(--nx-text)_7%,transparent)]">
										{qe}
									</button>
								{/each}
								<span class="w-px h-4 mx-0.5" style="background: color-mix(in srgb, var(--nx-text) 7%, transparent)"></span>
								<!-- Réagir (full picker) -->
								<div data-picker class="relative">
									<button onclick={() => toggleEmojiPicker(msg.id)} title={tFn('chat.more')} aria-label={tFn('chat.more')} aria-haspopup="true" aria-expanded={pickerMsgId === msg.id}
									        class="w-7 h-7 flex items-center justify-center transition-colors" style="color: var(--nx-text-muted)"
									        onmouseenter={(e) => (e.currentTarget as HTMLElement).style.color = 'var(--nx-accent-2-soft)'}
									        onmouseleave={(e) => (e.currentTarget as HTMLElement).style.color = 'var(--nx-text-muted)'}>
										<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path stroke-linecap="round" d="M8 13s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>
									</button>
									{#if pickerMsgId === msg.id}
										<div data-picker class="absolute right-0 bottom-full mb-1 z-40">
											<EmojiPicker onselect={(emoji) => reactTo(msg.id, emoji)} />
										</div>
									{/if}
								</div>
								<span class="w-px h-4 mx-0.5" style="background: color-mix(in srgb, var(--nx-text) 7%, transparent)"></span>
								<!-- Répondre -->
								<button onclick={() => startReply(msg)} title={tFn('chat.reply')} aria-label={tFn('chat.reply')}
								        class="w-7 h-7 flex items-center justify-center transition-colors" style="color: var(--nx-text-muted)"
								        onmouseenter={(e) => (e.currentTarget as HTMLElement).style.color = 'var(--nx-accent-2-soft)'}
								        onmouseleave={(e) => (e.currentTarget as HTMLElement).style.color = 'var(--nx-text-muted)'}>
									<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6"/></svg>
								</button>
								{#if msg.author_id === userId && !msg.poll_id && findInternalLinks(msg.content ?? '', ORIGIN).length}
									<!-- Retirer la carte (D43 : l'auteur seul ; le lien reste) -->
									<button onclick={() => removeCards(msg)} title={tFn('link_card.remove')} aria-label={tFn('link_card.remove')}
									        class="w-7 h-7 flex items-center justify-center transition-colors" style="color: var(--nx-text-muted)"
									        onmouseenter={(e) => (e.currentTarget as HTMLElement).style.color = 'var(--nx-accent-2-soft)'}
									        onmouseleave={(e) => (e.currentTarget as HTMLElement).style.color = 'var(--nx-text-muted)'}>
										<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><line x1="9" y1="10" x2="15" y2="16"/><line x1="15" y1="10" x2="9" y2="16"/></svg>
									</button>
								{/if}
								{#if msg.author_id === userId && !msg.game}
									<!-- Modifier (un tirage du serveur ne se réécrit pas, il se supprime) -->
									<button onclick={() => startEdit(msg)} title={tFn('common.edit')} aria-label={tFn('common.edit')}
									        class="w-7 h-7 flex items-center justify-center transition-colors" style="color: var(--nx-text-muted)"
									        onmouseenter={(e) => (e.currentTarget as HTMLElement).style.color = 'var(--nx-accent-2-soft)'}
									        onmouseleave={(e) => (e.currentTarget as HTMLElement).style.color = 'var(--nx-text-muted)'}>
										<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
									</button>
								{/if}
								{#if canModerateContent}
									<!-- Épingler -->
									<button onclick={() => pinMessage(msg)} title={pinnedMessage?.id === msg.id ? tFn('common.unpin') : tFn('common.pin')} aria-label={pinnedMessage?.id === msg.id ? tFn('common.unpin') : tFn('common.pin')}
									        class="w-7 h-7 flex items-center justify-center transition-colors" style="color: {pinnedMessage?.id === msg.id ? 'var(--nx-accent-2-soft)' : 'var(--nx-text-muted)'}"
									        onmouseenter={(e) => (e.currentTarget as HTMLElement).style.color = 'var(--nx-accent-2-soft)'}
									        onmouseleave={(e) => (e.currentTarget as HTMLElement).style.color = pinnedMessage?.id === msg.id ? 'var(--nx-accent-2-soft)' : 'var(--nx-text-muted)'}>
										<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z"/></svg>
									</button>
								{/if}
								{#if msg.author_id === userId || canModerateContent}
									<!-- Supprimer -->
									<button onclick={() => confirmDelete(msg.id)} title={tFn('common.delete')} aria-label={tFn('common.delete')}
									        class="w-7 h-7 flex items-center justify-center transition-colors" style="color: var(--nx-text-muted)"
									        onmouseenter={(e) => (e.currentTarget as HTMLElement).style.color = '#ef4444'}
									        onmouseleave={(e) => (e.currentTarget as HTMLElement).style.color = 'var(--nx-text-muted)'}>
										<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/></svg>
									</button>
								{/if}
								{#if msg.author_id !== userId}
									<!-- Signaler (jamais son propre message) -->
									<button onclick={() => openReport({ type: 'message', id: msg.id, label: tFn('report.label_message', { name: msg.author_username }) })}
									        title={tFn('report.action')} aria-label={tFn('report.action')}
									        class="w-7 h-7 flex items-center justify-center transition-colors" style="color: var(--nx-text-muted)"
									        onmouseenter={(e) => (e.currentTarget as HTMLElement).style.color = 'var(--nx-bad)'}
									        onmouseleave={(e) => (e.currentTarget as HTMLElement).style.color = 'var(--nx-text-muted)'}>
										<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 21V4m0 0h11l-1.5 4L15 12H4"/></svg>
									</button>
								{/if}
								<!-- Copier -->
								<button onclick={() => { navigator.clipboard.writeText(msg.content?.replace(/<[^>]*>/g, '') ?? '') }} title={tFn('common.copy')} aria-label={tFn('common.copy')}
								        class="w-7 h-7 flex items-center justify-center transition-colors" style="color: var(--nx-text-muted)"
								        onmouseenter={(e) => (e.currentTarget as HTMLElement).style.color = 'var(--nx-text-muted)'}
								        onmouseleave={(e) => (e.currentTarget as HTMLElement).style.color = 'var(--nx-text-muted)'}>
									<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>
								</button>
							</div>
						{/if}
					</div>
					{/each}
				{/each}

				{#each heldMine as h (h.id)}
					<div class="og-held-row" role="listitem">
						<div class="og-held-av" aria-hidden="true">{currentUsername.charAt(0).toUpperCase() || '?'}</div>
						<div class="min-w-0 flex-1">
							<div class="flex flex-wrap items-baseline gap-2 mb-0.5">
								<span class="text-sm font-black" style="color: var(--nx-text)">{currentUsername}</span>
								<span class="og-held-pill">
									<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
									{tFn('ogmsg.held_pill')}
								</span>
								<span class="text-[10px] tabular-nums" style="color: var(--nx-text-muted)">{formatTime(h.created_at)}</span>
							</div>
							<p class="og-held-text">{heldText(h.content)}</p>
							<p class="og-held-help">{tFn('ogmsg.held_only_you')}</p>
						</div>
					</div>
				{/each}

				{#if messages.length === 0 && heldMine.length === 0}
					<div class="flex flex-col items-center justify-center gap-3 mt-16 px-8">
						<div class="w-12 h-12 flex items-center justify-center" style="background: rgb(var(--nx-accent-2-rgb) / .08); border: 1px solid rgb(var(--nx-accent-2-rgb) / .15)">
							<svg class="w-6 h-6" fill="none" stroke="var(--nx-accent-2-strong)" stroke-width="1.5" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/></svg>
						</div>
						<p class="text-sm font-semibold text-center" style="color: var(--nx-text-muted); font-family: 'Space Grotesk', sans-serif">{tFn('chat.no_messages')}</p>
						<p class="text-xs text-center" style="color: var(--nx-text-muted)">{tFn('chat.empty_channel', { channel: selectedChannel.name })}</p>
					</div>
				{/if}
			</div>

			<!-- Scroll to bottom button -->
			{#if !isAtBottom}
				<button
					onclick={() => scrollToBottom()}
					class="absolute bottom-3 right-4 z-10 flex items-center gap-2 pl-3 pr-2.5 py-1.5 transition-all duration-200 scroll-bottom-btn"
					style="background: color-mix(in srgb, var(--nx-surface) 95%, transparent); border: 1px solid rgb(var(--nx-accent-2-rgb) / 0.4); box-shadow: 0 4px 20px rgba(0,0,0,0.5), 0 0 0 1px color-mix(in srgb, var(--nx-text) 3%, transparent);"
					transition:fade={{ duration: 120 }}
				>
					<span class="text-xs font-semibold" style="color: var(--nx-accent-2-soft);">
						{#if unreadWhileScrolled > 0}{tFn('chat.new_count', { n: unreadWhileScrolled })}{:else}{tFn('chat.back_to_bottom')}{/if}
					</span>
					<svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="var(--nx-accent-2-soft)" stroke-width="2.5" viewBox="0 0 24 24">
						<path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7"/>
					</svg>
				</button>
			{/if}

			</div><!-- end messages wrapper -->

			<!-- Typing indicator -->
			<div class="h-5 px-4 flex items-center gap-2">
				{#if typingUsers.length > 0}
					<div class="flex items-center gap-1.5" transition:fade={{ duration: 120 }}>
						<div class="flex items-center gap-0.5 shrink-0">
							<span class="typing-dot" style="animation-delay: 0ms"></span>
							<span class="typing-dot" style="animation-delay: 160ms"></span>
							<span class="typing-dot" style="animation-delay: 320ms"></span>
						</div>
						<span class="text-[10px] font-semibold italic" style="color: var(--nx-text-muted)">
							{#if typingUsers.length === 1}
								<span style="color: var(--nx-accent-2-soft)">{typingUsers[0]}</span> {tFn('chat.typing_suffix_one')}
							{:else if typingUsers.length === 2}
								<span style="color: var(--nx-accent-2-soft)">{typingUsers[0]}</span> {tFn('chat.typing_and')} <span style="color: var(--nx-accent-2-soft)">{typingUsers[1]}</span> {tFn('chat.typing_suffix_plural')}
							{:else}
								{tFn('chat.typing_many')}
							{/if}
						</span>
					</div>
				{/if}
			</div>

			<!-- Float reaction bar -->
			<div class="px-4 py-1.5 flex items-center gap-1 overflow-x-auto" style="scrollbar-width: none; border-top: 1px solid color-mix(in srgb, var(--nx-text) 4%, transparent)">
				{#each FLOAT_EMOJIS as emoji}
					<button
						onclick={() => floatReact(emoji)}
						disabled={floatCooldown || !selectedChannel}
						class="fr-bar-btn"
						title={tFn('chat.floating_reaction')}
					>{emoji}</button>
				{/each}
			</div>

			<!-- Input area -->
			<div class="px-4 shrink-0" style="padding-bottom: calc(var(--bottom-nav-h) + 1rem)">
				<!-- D51 : ce que les mentions vont faire, avant l'envoi -->
				<MentionWarnings refs={liveMentionRefs} token={token ?? null} onremove={removeMention} onreplace={replaceMention}
					onconfirm={() => void sendMessage(false, true)} ongate={(b) => (mentionGateBlocked = b)} />
				<!-- @mention dropdown -->
				{#if showMentions && mentionSuggestions.length > 0}
					<div class="relative">
						<div class="absolute bottom-full left-0 mb-1 z-30">
							<MentionList items={mentionSuggestions} active={mentionIndex} query={mentionQuery} id="chat-mention-list" onpick={selectMention} />
						</div>
					</div>
				{/if}
				<!-- « # » : la liste des endroits -->
				{#if showPlaces && placeSuggestions.length > 0}
					<div class="relative">
						<div class="absolute bottom-full left-0 mb-1 z-30">
							<PlaceList items={placeSuggestions} active={placeIndex} query={placeQuery} id="chat-place-list" onpick={selectPlace} />
						</div>
					</div>
				{/if}

				<!-- GIF picker popup -->
				{#if showGifPicker}
					<div data-gif-picker class="relative mb-2">
						<div class="absolute bottom-full left-0 mb-1 w-80 bg-[var(--nx-surface-raised)] border border-gray-700 rounded-xl shadow-2xl z-30 overflow-hidden">
							{#if !gifProvider}
								<!-- No key configured — setup instructions -->
								<div class="p-4 space-y-3">
									<p class="text-xs font-semibold text-white">{tFn('chat.gif_not_configured')}</p>
									<p class="text-xs text-[var(--nx-text-muted)] leading-relaxed">
										{tFn('chat.gif_add_key_pre')} <code class="bg-[var(--nx-surface-raised)] px-1 rounded text-[var(--nx-accent-soft)]">/var/www/nexus/nodyx-frontend/.env</code> {tFn('chat.gif_add_key_post')}
									</p>
									<div class="space-y-1.5 text-xs text-[var(--nx-text-muted)]">
										<div class="bg-[var(--nx-surface-raised)] rounded p-2 font-mono">
											<span class="text-green-400"># Tenor (Google)</span><br>
											<span class="text-amber-300">PUBLIC_TENOR_KEY</span>={tFn('chat.your_key')}<br>
											<span class="text-[var(--nx-text-muted)] text-[10px]">console.cloud.google.com → Tenor API v2</span>
										</div>
										<div class="bg-[var(--nx-surface-raised)] rounded p-2 font-mono">
											<span class="text-green-400"># Giphy (Meta)</span><br>
											<span class="text-amber-300">PUBLIC_GIPHY_KEY</span>={tFn('chat.your_key')}<br>
											<span class="text-[var(--nx-text-muted)] text-[10px]">developers.giphy.com → Create App</span>
										</div>
									</div>
									<p class="text-[10px] text-[var(--nx-text-muted)]">{tFn('chat.gif_both_free')}</p>
								</div>
							{:else}
								<div class="p-2 border-b border-gray-800">
									<input
										type="text"
										placeholder={tFn('chat.gif_search')}
										bind:value={gifQuery}
										oninput={onGifInput}
										class="w-full bg-[var(--nx-surface-raised)] border border-gray-700 rounded-lg px-3 py-1.5 text-sm text-white placeholder-gray-500 outline-hidden focus:border-indigo-600"
									/>
								</div>
								<div class="p-2 grid grid-cols-3 gap-1.5 max-h-56 overflow-y-auto" style="scrollbar-width:thin;">
									{#if gifLoading}
										<div class="col-span-3 text-center py-4 text-xs text-[var(--nx-text-muted)]">{tFn('chat.gif_searching')}</div>
									{:else if gifResults.length === 0 && gifQuery}
										<div class="col-span-3 text-center py-4 text-xs text-[var(--nx-text-muted)]">{tFn('chat.gif_no_results')}</div>
									{:else if gifResults.length === 0}
										<div class="col-span-3 text-center py-4 text-xs text-[var(--nx-text-muted)]">{tFn('chat.gif_type_to_search')}</div>
									{:else}
										{#each gifResults as gif (gif.id)}
											<button
												onclick={() => sendGif(gif.url)}
												class="rounded-lg overflow-hidden hover:ring-2 hover:ring-indigo-500 transition-all aspect-square"
											>
												<img src={gif.preview} alt={tFn('chat.gif')} class="w-full h-full object-cover" loading="lazy" />
											</button>
										{/each}
									{/if}
								</div>
								<div class="px-3 py-1.5 border-t border-gray-800 text-[10px] text-[var(--nx-text-muted)] text-right capitalize">
									{tFn('chat.gif_powered_by', { provider: gifProvider })}
								</div>
							{/if}
						</div>
					</div>
				{/if}

				<!-- Reply preview bar -->
				{#if replyTo}
					<div class="flex items-center gap-2.5 px-3 py-1.5 mb-2 text-xs" style="background: rgb(var(--nx-accent-2-rgb) / .08); border-left: 2px solid var(--nx-accent-2-strong)">
						<svg class="w-3 h-3 shrink-0" fill="none" stroke="var(--nx-accent-2-soft)" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6"/></svg>
						<span class="font-bold shrink-0" style="color: var(--nx-accent-2-soft)">{replyTo.author_username}</span>
						<span class="truncate flex-1" style="color: var(--nx-text-muted)">{replyTo.content?.replace(/<[^>]*>/g, '').slice(0, 80) ?? ''}</span>
						<button onclick={() => replyTo = null} title={tFn('common.cancel')}
						        class="shrink-0 w-4 h-4 flex items-center justify-center text-sm leading-none transition-colors" style="color: var(--nx-text-muted)">×</button>
					</div>
				{/if}

				<ShieldBanner {token} surface="chat" />

				{#if plainNudge}
					<NudgeBanner nudge={plainNudge} busy={prechecking} onReformulate={reformulate} onSendAnyway={() => sendMessage(true)} />
				{/if}

				{#if blockedNotice}
					<div class="flex items-center gap-2 px-3 py-2 mb-1 bg-red-950/60 border border-red-600/60 rounded-lg text-xs text-red-300">
						<span>⛔</span>
						<span class="flex-1">{blockedNotice}</span>
						{#if blockedContest}<a href="/settings/sanctions" class="shrink-0 underline font-semibold text-red-200 hover:text-white" title={tFn('notifications.contest_hint')}>{tFn('chat.contest_link')}</a>{/if}
					</div>
				{/if}

				{#if isRateLimited}
					<div class="flex items-center gap-2 px-3 py-2 mb-1 bg-red-900/40 border border-red-700/60 rounded-lg text-xs text-red-300">
						<span>⏱</span>
						<span>{tFn('chat.antispam', { s: String(Math.ceil((rateLimitedUntil - Date.now()) / 1000)) })}</span>
					</div>
				{/if}

				<!-- /événement : ce qui est compris, avant toute publication -->
				{#if eventDraft && !showCommands}
					<EventCommandPreview draft={eventDraft} empty={!eventMatch?.[1]?.trim()} onopen={openEventForm} oncancel={cancelEventCommand} />
				{/if}

				<!-- La liste du « / », au-dessus du champ, dès qu'on tape « / » en tête -->
				{#if showCommands}
					<div class="relative">
						<div class="absolute bottom-full left-0 mb-1 z-30">
							<CommandList items={suggestions} active={cmdIndex} typed={slashTyped ?? ''} id="chat-command-list" onpick={pickCommand} />
						</div>
					</div>
				{/if}

				<div class="flex items-end gap-2 px-3 py-2 transition-all" style="background: color-mix(in srgb, var(--nx-text) 4%, transparent); border: 1px solid {isRateLimited ? 'rgba(239,68,68,.4)' : 'color-mix(in srgb, var(--nx-text) 8%, transparent)'}">
					<!-- Textarea -->
					<textarea
						id="chat-input"
						class="flex-1 bg-transparent py-1.5 text-sm resize-none outline-hidden max-h-32 disabled:opacity-50"
						style="color: var(--nx-text); font-family: inherit; scrollbar-width: thin"
						placeholder={isRateLimited ? tFn('chat.antispam_loading') : tFn('chat.input_placeholder', { channel: selectedChannel.name })}
						rows={1}
						maxlength={2000}
						bind:value={inputText}
						onkeydown={handleKeydown}
						oninput={handleInput}
						role="combobox"
						aria-autocomplete="list"
						aria-expanded={(showMentions && mentionSuggestions.length > 0) || (showPlaces && placeSuggestions.length > 0) || showCommands}
						aria-controls={showCommands ? 'chat-command-list' : showPlaces ? 'chat-place-list' : 'chat-mention-list'}
						aria-activedescendant={showCommands ? `chat-command-list-${cmdIndex}` : showPlaces && placeSuggestions.length > 0 ? `chat-place-list-${placeIndex}` : showMentions && mentionSuggestions.length > 0 ? `chat-mention-list-${mentionIndex}` : undefined}
						disabled={isRateLimited}
					></textarea>
					<!-- Toolbar -->
					<div class="flex items-center gap-0.5 shrink-0 pb-0.5">
						<!-- Emoji -->
						<div class="relative" data-emoji-picker>
							<button onclick={() => showComposerEmoji = !showComposerEmoji} title={tFn('chat.emoji')} aria-label={tFn('chat.emoji')} aria-haspopup="true" aria-expanded={showComposerEmoji}
							        class="w-7 h-7 flex items-center justify-center transition-colors"
							        style="color: {showComposerEmoji ? 'var(--nx-accent-2-soft)' : 'var(--nx-text-muted)'}">
								<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path stroke-linecap="round" stroke-linejoin="round" d="M9 10h.01M15 10h.01M8.5 14.5c.9.8 2.1 1.3 3.5 1.3s2.6-.5 3.5-1.3"/></svg>
							</button>
							{#if showComposerEmoji}
								<div class="absolute bottom-full right-0 mb-2 z-50">
									<EmojiPicker onselect={(e) => { insertIntoInput(e); showComposerEmoji = false; }} />
								</div>
							{/if}
						</div>
						<!-- GIF -->
						<button data-gif-picker onclick={() => { showGifPicker = !showGifPicker; if (showGifPicker && gifProvider) gifQuery = ''; }}
						        title={tFn('chat.gif')} aria-label={tFn('chat.gif')} aria-haspopup="true" aria-expanded={showGifPicker}
						        class="w-7 h-7 flex items-center justify-center text-[10px] font-black uppercase tracking-wide transition-colors"
						        style="color: {showGifPicker ? 'var(--nx-accent-2-soft)' : 'var(--nx-text-muted)'}; background: {showGifPicker ? 'rgb(var(--nx-accent-2-rgb) / .12)' : 'transparent'}">GIF</button>
						<!-- Poll -->
						<button onclick={() => showPollCreator = true} title={tFn('chat.new_poll')} aria-label={tFn('chat.new_poll')}
						        class="w-7 h-7 flex items-center justify-center transition-colors" style="color: var(--nx-text-muted)"
						        onmouseenter={(e) => (e.currentTarget as HTMLElement).style.color = 'var(--nx-accent-2-soft)'}
						        onmouseleave={(e) => (e.currentTarget as HTMLElement).style.color = 'var(--nx-text-muted)'}>
							<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"/></svg>
						</button>
						<!-- Rich editor -->
						<button onclick={openRichCompose} title={tFn('chat.rich_editor')} aria-label={tFn('chat.rich_editor')}
						        class="w-7 h-7 flex items-center justify-center transition-colors" style="color: var(--nx-text-muted)"
						        onmouseenter={(e) => (e.currentTarget as HTMLElement).style.color = 'var(--nx-accent-2-soft)'}
						        onmouseleave={(e) => (e.currentTarget as HTMLElement).style.color = 'var(--nx-text-muted)'}>
							<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
						</button>
						<!-- Divider -->
						<span class="w-px h-4 mx-1" style="background: color-mix(in srgb, var(--nx-text) 7%, transparent)"></span>
						<!-- Send -->
						<button onclick={() => sendMessage()} disabled={!inputText.trim() || isRateLimited || prechecking}
						        class="w-7 h-7 flex items-center justify-center transition-all disabled:opacity-30 disabled:cursor-not-allowed"
						        style="background: {isRateLimited ? 'rgba(239,68,68,.3)' : inputText.trim() ? 'linear-gradient(135deg, var(--nx-accent-2-strong), var(--nx-cyan-deep))' : 'color-mix(in srgb, var(--nx-text) 6%, transparent)'}; color: {inputText.trim() ? '#fff' : 'var(--nx-text-muted)'}"
						        title={isRateLimited ? tFn('chat.antispam_loading') : tFn('chat.send')} aria-label={isRateLimited ? tFn('chat.antispam_loading') : tFn('chat.send')}>
							{#if isRateLimited}
								<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
							{:else}
								<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
							{/if}
						</button>
					</div>
				</div>
				<!-- Sous le champ : les touches (champ vide, D54) ou les raccourcis d'envoi, et le « ? » -->
				<CommandHelp empty={!inputText.trim()} triggers={['@', '#', '/']} ontry={tryTrigger} hint={tFn('chat.composer_hint')} id="chat-cmd-help" />
			</div>

			{/if}<!-- end voice/text branch -->

		<!-- Réactions flottantes : géré globalement dans +layout.svelte (Layer 2),
		     écoute chat + forum + DM. Plus besoin d'instance locale ici. -->

		{:else}
			<!-- No channel -->
			<div class="flex-1 flex items-center justify-center flex-col gap-3 text-[var(--nx-text-muted)]">
				<span class="text-5xl">💬</span>
				<p class="text-sm">{tFn('chat.no_channel')}</p>
				<p class="text-xs">{tFn('chat.no_channel_hint')}</p>
			</div>
			
		{/if}
	</div>
</div>

<!-- ── Poll creator modal ─────────────────────────────────────────────────── -->
{#if showPollCreator}
	<PollCreator
		{token}
		channelId={selectedChannel?.id ?? null}
		onCreated={() => showPollCreator = false}
		onClose={() => showPollCreator = false}
	/>
{/if}

<!-- ── P2P fallback toast ──────────────────────────────────────────────────── -->
{#if $p2pFallback}
	<div
		class="fixed bottom-6 left-1/2 -translate-x-1/2 flex items-center gap-2.5 px-4 py-2.5 bg-[var(--nx-surface-raised)] border border-gray-700/60 rounded-xl shadow-2xl backdrop-blur-xs z-50"
		transition:fade={{ duration: 280 }}
	>
		<div class="w-1.5 h-1.5 rounded-full bg-gray-500 shrink-0"></div>
		<span class="text-xs text-[var(--nx-text-muted)] font-medium whitespace-nowrap">{tFn('chat.p2p_fallback')}</span>
	</div>
{/if}

<!-- ── Rich editor modal ───────────────────────────────────────────────────── -->
{#if showRichModal}
	<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
	<div
    class="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4"
    role="presentation"
    onclick={(e) => { if (e.target === e.currentTarget) closeRichModal(); }}
    onkeydown={(e) => { if (e.key === 'Escape') closeRichModal(); }}
>
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="bg-[var(--nx-surface-raised)] border border-gray-700 rounded-xl shadow-2xl w-full max-w-3xl flex flex-col max-h-[90vh]"
		 onclick={(e) => e.stopPropagation()}>
			<div class="flex items-center justify-between px-6 py-4 border-b border-gray-800">
			 
			
				<h2 class="text-lg font-semibold text-white">{editingRichId ? tFn('chat.edit_message') : tFn('chat.compose_rich')}</h2>
				<button onclick={closeRichModal} class="text-[var(--nx-text-muted)] hover:text-white text-xl leading-none">×</button>
			</div>
			
			
			<div class="flex-1 overflow-y-auto p-4">
				{#key editorKey}
					<NodyxEditor
						compact={false}
						initialContent={richInitial}
						onchange={(v) => { richContent = v; }}
					/>
				{/key}
			</div>
			{#if richNudge}
				<div class="px-6 pt-3"><NudgeBanner nudge={richNudge} busy={prechecking} onReformulate={reformulate} onSendAnyway={() => sendRich(true)} /></div>
			{/if}
			{#if refsIn(richContent).length}
				<div class="px-6 pt-3"><MentionWarnings refs={refsIn(richContent)} token={token ?? null}
					onconfirm={() => void sendRich(false, true)} ongate={(b) => (richMentionBlocked = b)} /></div>
			{/if}
			<div class="px-6 py-4 border-t border-gray-800 flex justify-end gap-3">
				<button onclick={closeRichModal} class="px-4 py-2 rounded bg-[var(--nx-border)] hover:bg-[var(--nx-border-soft)] text-sm text-[var(--nx-text)] transition-colors">
					{tFn('common.cancel')}
				</button>
				<button
					onclick={() => sendRich()}
					disabled={!richContent.trim() || prechecking}
					class="px-4 py-2 rounded bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-sm text-white font-medium transition-colors"
				>
					{editingRichId ? tFn('common.save') : tFn('chat.send')}
				</button>
			</div>
		</div>
	</div>


{/if}

<!-- ── Mini profile popup ─────────────────────────────────────────────────── -->
{#if profilePopupUsername}
	<MiniProfileCard
		username={profilePopupUsername}
		anchorEl={profilePopupAnchor}
		onclose={() => { profilePopupUsername = null; profilePopupAnchor = null; }}
	/>
{/if}

<style>
	/* Message retenu par OctoGuard : seul son auteur le voit, en attente de validation */
	.og-held-row { display: flex; align-items: flex-start; gap: 0.75rem; margin: 0.375rem 0.5rem; padding: 0.625rem 0.75rem; border-radius: 10px;
		background: color-mix(in srgb, var(--nx-hold) 7%, transparent); box-shadow: inset 2px 0 0 var(--nx-hold); }
	.og-held-av { width: 2.25rem; height: 2.25rem; flex: none; display: grid; place-items: center; font-weight: 900; font-size: 11px; color: #fff;
		background: linear-gradient(135deg, var(--nx-accent-2-strong), var(--nx-cyan-deep)); opacity: 0.75; }
	.og-held-pill { display: inline-flex; align-items: center; gap: 0.3rem; padding: 1px 8px; border-radius: 99px; font-size: 11px; font-weight: 600;
		color: var(--nx-hold); border: 1px solid color-mix(in srgb, var(--nx-hold) 35%, transparent); background: color-mix(in srgb, var(--nx-hold) 10%, transparent); }
	.og-held-pill svg { width: 12px; height: 12px; }
	.og-held-text { margin: 0; font-size: 0.875rem; color: var(--nx-text); opacity: 0.85; white-space: pre-wrap; overflow-wrap: anywhere; }
	.og-held-help { margin: 0.25rem 0 0; font-size: 0.75rem; color: var(--nx-text-muted); }
	/* Le chat se pose en `fixed` au lieu de vivre dans <main> : il reprend la
	   géométrie du contenant flottant (--shell-left / --shell-members, calculées
	   dans +layout.svelte) au lieu des 276px/220px codés en dur d'avant, qui ne
	   suivaient ni le redimensionnement des panneaux ni leur repli réel. */
	@media (min-width: 1024px) {
		.chat-shell {
			top: calc(var(--shell-gap) * 2 + var(--shell-head-h));
			left: var(--shell-left);
			right: var(--shell-gap);
			bottom: var(--shell-gap);
			border-radius: var(--shell-radius);
			box-shadow: 0 0 0 1px var(--nx-glass-edge), var(--nx-glass-shadow);
			transition: left .42s var(--ease-out-soft), right .42s var(--ease-out-soft);
		}
	}
	@media (min-width: 1280px) {
		.chat-shell { right: calc(var(--shell-gap) + var(--shell-members)); }
	}
	@supports (corner-shape: squircle) {
		@media (min-width: 1024px) {
			.chat-shell { corner-shape: squircle; border-radius: calc(var(--shell-radius) * 1.7); }
		}
	}


	/* ── Twitch chat badges (bridged via Streamer Hub) ────────────────────── */
	/* Inserted into message HTML by services/streamer/badges.ts as
	   <span class="twitch-badges"><img class="streamer-badge" ... /></span>.
	   Without these rules, Twitch serves the badge image at 72x72 native
	   resolution, which renders huge and breaks the message layout.        */
	:global(.twitch-badges) {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		vertical-align: -3px;
		margin-right: 4px;
	}
	:global(.streamer-badge) {
		width:  18px;
		height: 18px;
		display: inline-block;
		vertical-align: middle;
		border-radius: 3px;
		image-rendering: -webkit-optimize-contrast;
	}

	/* ── Username in chat ─────────────────────────────────────────────────── */
	/* Stable vertical rhythm even when an emoji glyph cohabits with a custom
	   pixel font. Using global so it survives the dynamic className list. */
	:global(.chat-username) {
		line-height: 1.4;
		display: inline-block;
		vertical-align: baseline;
		/* Force emoji glyphs to honor the declared font-size where supported. */
		font-variant-emoji: text;
		max-height: 1.6em;
		overflow: hidden;
	}

	/* ── Scroll to bottom button ──────────────────────────────────────────── */
	.scroll-bottom-btn {
		animation: scroll-btn-in 150ms ease-out;
	}
	@keyframes scroll-btn-in {
		from { opacity: 0; transform: translateY(6px); }
		to   { opacity: 1; transform: translateY(0); }
	}
	.scroll-bottom-btn:hover {
		border-color: rgb(var(--nx-accent-2-rgb) / 0.7) !important;
		box-shadow: 0 4px 20px rgba(0,0,0,0.5), 0 0 12px rgb(var(--nx-accent-2-rgb) / 0.15) !important;
	}

	/* ── P2P animations ───────────────────────────────────────────────────── */

	/* Typing dots — three bouncing orbs */
	.typing-dot {
		display: inline-block;
		width: 5px;
		height: 5px;
		border-radius: 50%;
		background: var(--nx-accent-soft); /* indigo-400 */
		animation: typing-bounce 1.1s infinite ease-in-out;
	}
	@keyframes typing-bounce {
		0%, 55%, 100% { transform: translateY(0);   opacity: 0.4; }
		27%            { transform: translateY(-5px); opacity: 1;   }
	}

	/* ── Chat reaction pills ─────────────────────────────────────────────── */
	.chat-reaction-pill {
		border-radius: 99px;
		transition: transform .12s, background .12s, border-color .12s;
		animation: chat-pill-in .2s cubic-bezier(.34,1.56,.64,1) both;
	}
	.chat-reaction-pill:hover { transform: scale(1.1); }

	.chat-reaction-other {
		background: color-mix(in srgb, var(--nx-text) 4%, transparent);
		border: 1px solid color-mix(in srgb, var(--nx-text) 8%, transparent);
		color: var(--nx-text-muted);
	}
	.chat-reaction-other:hover {
		background: color-mix(in srgb, var(--nx-text) 8%, transparent);
		border-color: color-mix(in srgb, var(--nx-text) 15%, transparent);
		color: var(--nx-text);
	}
	.chat-reaction-mine {
		background: rgb(var(--nx-accent-2-rgb) / .18);
		border: 1px solid rgb(var(--nx-accent-2-rgb) / .45);
		color: var(--nx-accent-2-soft2);
		box-shadow: 0 0 8px rgb(var(--nx-accent-2-rgb) / .15);
	}
	.chat-reaction-mine:hover {
		background: rgb(var(--nx-accent-2-rgb) / .08);
		border-color: rgb(var(--nx-accent-2-rgb) / .2);
	}
	@keyframes chat-pill-in {
		from { transform: scale(0); opacity: 0; }
		to   { transform: scale(1); opacity: 1; }
	}

	/* Reaction pop — spring physics burst when a P2P reaction arrives */
	.p2p-pop {
		animation: reaction-pop 0.52s cubic-bezier(0.34, 1.56, 0.64, 1) forwards;
	}
	@keyframes reaction-pop {
		0%   { transform: scale(1);    filter: brightness(1);   }
		35%  { transform: scale(1.55); filter: brightness(1.4); }
		65%  { transform: scale(0.88); filter: brightness(1.1); }
		100% { transform: scale(1.05); filter: brightness(1);   }
	}

	/* ── Float reaction bar buttons ──────────────────────────────────────── */
	.fr-bar-btn {
		flex-shrink:     0;
		width:           2rem;
		height:          2rem;
		display:         flex;
		align-items:     center;
		justify-content: center;
		font-size:       1.1rem;
		border-radius:   0.5rem;
		background:      transparent;
		border:          1px solid transparent;
		cursor:          pointer;
		transition:      transform 0.15s cubic-bezier(0.34, 1.56, 0.64, 1),
		                 background 0.1s,
		                 border-color 0.1s;
		user-select:     none;
	}
	.fr-bar-btn:hover:not(:disabled) {
		transform:    scale(1.3);
		background:   color-mix(in srgb, var(--nx-text) 6%, transparent);
		border-color: color-mix(in srgb, var(--nx-text) 10%, transparent);
	}
	.fr-bar-btn:active:not(:disabled) {
		transform: scale(0.9);
	}
	.fr-bar-btn:disabled {
		opacity: 0.45;
		cursor:  not-allowed;
	}

	/* ── Message rows ─────────────────────────────────────────────────────── */

	.message-row {
    border-left: 3px solid transparent;
    transition: all 0.2s ease;
	}
	
	.message-row:hover {
    border-left-color: var(--nx-accent); /* Indigo */
    background: linear-gradient(to right, rgb(var(--nx-accent-rgb) / 0.05), transparent);
	}	

    /* Style pour le contenu des messages (Rich Text) */
    :global(.nodyx-prose) {
        line-height: 1.6;
        color: var(--nx-text); /* gray-300 */
    }

    :global(.nodyx-prose p) {
        margin-bottom: 0.5rem;
    }

    :global(.nodyx-prose strong) {
        color: var(--nx-text);
        font-weight: 700;
    }

    /* Scrollbar ultra-fine et stylisée pour le look "Nodyx" */
    /* SCROLLBAR CUSTOM - On force le style pour écraser Windows */
    .custom-scrollbar {
        scrollbar-width: thin;
        scrollbar-color: color-mix(in srgb, var(--nx-text) 10%, transparent) transparent;
    }

    /* Pour Chrome, Edge, Safari */
    .custom-scrollbar::-webkit-scrollbar {
        width: 6px !important;
    }

    .custom-scrollbar::-webkit-scrollbar-track {
        background: transparent !important;
    }

    .custom-scrollbar::-webkit-scrollbar-thumb {
        background-color: color-mix(in srgb, var(--nx-text) 10%, transparent) !important;
        border-radius: 20px !important;
    }

    .custom-scrollbar:hover::-webkit-scrollbar-thumb {
        background-color: rgb(var(--nx-accent-rgb) / 0.4) !important;
    }

    /* 3. On l'illumine un peu au survol pour le côté Nodyx */
    .custom-scrollbar:hover::-webkit-scrollbar-thumb {
        background-color: rgb(var(--nx-accent-rgb) / 0.4); /* Indigo translucide */
    }
    /* Animation de pulsation pour le vocal */
    @keyframes pulse-subtle {
        0%, 100% { opacity: 1; transform: scale(1); }
        50% { opacity: 0.7; transform: scale(1.05); }
    }

/* Animation de pulsation pour le vocal */
@keyframes breath {
    0%, 100% {
        transform: scale(1);
        filter: brightness(1);
    }
    50% {
        transform: scale(1.03);
        filter: brightness(1.2);
    }
}

@keyframes sound-wave {
    0% {
        opacity: 0.7;
        transform: translate(-50%, -50%) scale(1);
    }
    100% {
        opacity: 0;
        transform: translate(-50%, -50%) scale(2.2);
    }
}

</style>
