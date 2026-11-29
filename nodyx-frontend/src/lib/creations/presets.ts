// Les points de départ des réglages du module Créations (lot C4a, SPECS/NODYX_CREATIONS_CDC.md
// § 4) : « Jeu vidéo » (celui de la maquette Polygone), « Musique », « Art et illustration »,
// « Général ». Ce ne sont que des propositions : l'admin les choisit, les modifie, puis
// enregistre. Les textes sont des clés i18n (une instance anglaise démarre en anglais) ; les
// noms de logiciels sont des marques, jamais traduits.

export type PresetId = 'game' | 'music' | 'art' | 'general'
export const PRESET_IDS: PresetId[] = ['game', 'music', 'art', 'general']

interface PresetDef {
	types: { key: string; icon: string; tool: boolean; on?: boolean }[]
	quick: string[]
	all: string[]
	families: { key: string; items: string[]; terms: boolean }[]
	fields: { id: string; multi: boolean; options: string[]; types: string[]; add: boolean; brand?: boolean }[]
}

const DEFS: Record<PresetId, PresetDef> = {
	game: {
		types: [
			{ key: 'jeu', icon: 'manette', tool: true }, { key: '3d', icon: 'cube', tool: true }, { key: 'son', icon: 'note', tool: true },
			{ key: 'outil', icon: 'cle', tool: false }, { key: 'vfx', icon: 'etincelle', tool: true }, { key: 'chaine', icon: 'camera', tool: false },
		],
		quick: ['Godot', 'Unity', 'Unreal', 'Blender'],
		all: ['GameMaker', 'Bevy', 'Defold', 'RPG Maker', 'Construct', 'LÖVE', 'Pico-8', 'O3DE', 'Maya', 'Houdini', 'ZBrush', 'Substance', 'Aseprite', 'Krita', 'FMOD', 'Wwise', 'Reaper'],
		families: [
			{ key: 'reviews', items: ['feedback', 'testers'], terms: false },
			{ key: 'hands', items: ['art2d', 'art3d', 'animation', 'vfx', 'code', 'music', 'sound', 'writing', 'ui'], terms: true },
			{ key: 'next', items: ['marketing', 'publishing'], terms: false },
		],
		fields: [
			{ id: 'genre', multi: true, options: ['rpg', 'action', 'puzzle', 'management', 'narrative', 'platformer', 'horror', 'racing'], types: ['jeu'], add: true },
			{ id: 'plateformes', multi: true, options: ['PC', 'Mac', 'Linux', 'Switch', 'PlayStation', 'Xbox', 'Mobile', 'Web'], types: ['jeu', 'outil'], add: false, brand: true },
			{ id: 'licence', multi: false, options: ['free_license', 'free', 'paid'], types: ['3d', 'son', 'outil', 'vfx'], add: false },
		],
	},
	music: {
		types: [{ key: 'morceau', icon: 'note', tool: true }, { key: 'album', icon: 'micro', tool: true }, { key: 'sons', icon: 'etincelle', tool: true }, { key: 'video', icon: 'film', tool: false }],
		quick: ['Ableton Live', 'FL Studio', 'Logic Pro', 'Reaper'],
		all: ['Bitwig', 'Cubase', 'Pro Tools', 'Ardour', 'LMMS', 'Renoise', 'Studio One', 'GarageBand'],
		families: [
			{ key: 'reviews', items: ['feedback', 'listeners'], terms: false },
			{ key: 'hands', items: ['vocals', 'mixing', 'mastering', 'instrument', 'cover_art', 'clip'], terms: true },
		],
		fields: [{ id: 'style', multi: true, options: ['electro', 'rock', 'hiphop', 'chiptune', 'orchestral', 'ambient'], types: ['morceau', 'album'], add: true }],
	},
	art: {
		types: [{ key: 'illustration', icon: 'pinceau', tool: true }, { key: 'bd', icon: 'livre', tool: true }, { key: 'modele', icon: 'cube', tool: true }, { key: 'animation', icon: 'film', tool: true }],
		quick: ['Krita', 'Photoshop', 'Procreate', 'Blender'],
		all: ['Clip Studio Paint', 'GIMP', 'Inkscape', 'Affinity', 'Illustrator', 'Aseprite', 'ZBrush', 'Toon Boom'],
		families: [
			{ key: 'reviews', items: ['feedback'], terms: false },
			{ key: 'hands', items: ['writing', 'colors', 'lettering', 'animation'], terms: true },
		],
		fields: [{ id: 'technique', multi: true, options: ['digital', 'traditional', 'pixel', 'three_d'], types: ['illustration', 'bd', 'modele', 'animation'], add: true }],
	},
	general: {
		types: [{ key: 'projet', icon: 'globe', tool: false }, { key: 'outil', icon: 'cle', tool: false }, { key: 'ecrit', icon: 'livre', tool: false }],
		quick: [], all: [],
		families: [{ key: 'reviews', items: ['feedback', 'testers'], terms: false }, { key: 'hands', items: ['help', 'partner'], terms: true }],
		fields: [],
	},
}

/** Les réglages d'un point de départ, dans la langue de `t`. Prêts à être modifiés, pas encore enregistrés. */
export function presetConfig(id: PresetId, t: (k: string) => string) {
	const d = DEFS[id]
	const P = `crp.${id}`
	return {
		types: d.types.map(ty => ({ key: ty.key, name: t(`${P}.type.${ty.key}`), short: t(`${P}.short.${ty.key}`), icon: ty.icon, needs_tool: ty.tool, enabled: ty.on !== false })),
		tools: { quick: [...d.quick], all: [...d.all], free: true },
		needs: {
			families: d.families.map(f => ({ name: t(`crp.family.${f.key}`), items: f.items.map(i => t(`crp.need.${i}`)), terms: f.terms })),
			other: true,
		},
		fields: d.fields.map(f => ({
			id: f.id, name: t(`crp.field.${f.id}`), multi: f.multi,
			options: f.brand ? [...f.options] : f.options.map(o => t(`crp.opt.${o}`)),
			types: [...f.types], allow_add: f.add,
		})),
	}
}
