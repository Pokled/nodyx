// Le réglage de la maquette Polygone, partagé par les tests du module Créations.
/** Le réglage de la maquette Polygone (écran « Réglages de la fiche »), un vrai cas. */
export const POLYGONE = {
  types: [
    { key: 'jeu', name: 'Un jeu', short: 'Jeux', icon: 'manette', needs_tool: true, enabled: true },
    { key: '3d', name: 'Du 3D ou des assets', short: '3D et assets', icon: 'cube', needs_tool: true, enabled: true },
    { key: 'son', name: 'De la musique ou du son', short: 'Musique et son', icon: 'note', needs_tool: true, enabled: true },
    { key: 'outil', name: 'Un outil ou un logiciel', short: 'Outils', icon: 'cle', needs_tool: false, enabled: true },
    { key: 'vfx', name: 'Un effet, un shader', short: 'VFX', icon: 'etincelle', needs_tool: true, enabled: true },
    { key: 'chaine', name: 'Ta chaîne, tes lives', short: 'Chaînes', icon: 'camera', needs_tool: false, enabled: false },
  ],
  tools: { quick: ['Godot', 'Unity', 'Unreal', 'Blender'], all: ['GameMaker', 'Bevy', 'Aseprite', 'FMOD'], free: true },
  needs: {
    families: [
      { name: 'Des avis', items: ['Retours', 'Testeurs'], terms: false },
      { name: 'Des mains en plus', items: ['Art 3D', 'Programmation', 'Musique'], terms: true },
    ],
    other: true,
  },
  fields: [
    { id: 'genre', name: 'Genre', multi: true, options: ['RPG', 'Action', 'Puzzle'], types: ['jeu'], allow_add: true },
    { id: 'plateformes', name: 'Plateformes', multi: true, options: ['PC', 'Linux', 'Switch'], types: ['jeu', 'outil'], allow_add: false },
    { id: 'licence', name: 'Licence', multi: false, options: ['Libre', 'Gratuit', 'Payant'], types: ['3d', 'son', 'chaine'], allow_add: false },
  ],
  thread_category: '11111111-1111-4111-8111-111111111111',
  max_per_member: 20,
}
