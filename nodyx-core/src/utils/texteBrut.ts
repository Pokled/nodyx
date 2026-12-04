// ─── Du HTML d'un message au texte lisible d'un extrait ─────────────────────
//
// Les extraits partagés avec le réseau (Découvrir) étaient abîmés de deux
// façons, constatées le 04/12/2026 :
//   1. les balises étaient retirées sans rien mettre à la place : deux
//      paragraphes « Bonjour. » et « Je suis » donnaient « Bonjour.Je suis » ;
//   2. le nettoyage produisait du HTML, pas du texte : un « & » ressortait
//      « &amp; », un « < » ressortait « &lt; ».
//
// Ce module rend du TEXTE. Il doit toujours être affiché comme du texte
// (jamais en HTML) : c'est le cas de la page Découvrir.

import sanitizeHtml from 'sanitize-html'

// Fin de bloc (paragraphe, ligne, élément de liste, titre…) : un espace.
// `[^>]*` avance sans retour arrière : pas de blocage sur un texte hostile.
const FIN_DE_BLOC = /<\/(?:p|div|li|h[1-6]|blockquote|pre|tr|td|th|figcaption|section|article)\s*>|<br\s*\/?>|<hr\b[^>]*>/gi

const ENTITES: Record<string, string> = { lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ', amp: '&' }

/**
 * Texte lisible tiré d'un HTML, sur une seule ligne, coupé à `max` caractères
 * (avec « … » si coupé). `max` absent : pas de coupe.
 */
export function htmlVersTexte(html: unknown, max?: number): string {
  if (typeof html !== 'string' || !html) return ''
  let brut = html
  // Un HTML coupé en plein milieu d'une balise (« Bonjour <scr ») : on
  // retire le morceau, sinon « scr » finirait dans le texte.
  const ouvre = brut.lastIndexOf('<')
  if (ouvre > brut.lastIndexOf('>')) brut = brut.slice(0, ouvre)

  const texte = sanitizeHtml(brut.replace(FIN_DE_BLOC, ' '), { allowedTags: [], allowedAttributes: {} })
    // sanitize-html rend du HTML : on revient au texte. Une seule passe,
    // donc « &amp;lt; » donne « &lt; » et pas « < ».
    .replace(/&(lt|gt|quot|#39|apos|nbsp|amp);/g, (_, e: string) => ENTITES[e])
    // Une entité coupée en fin de texte (« &am ») : retirée.
    .replace(/&[a-z#0-9]{0,8}$/i, '')
    .replace(/\s+/g, ' ')
    .trim()

  // Compté en caractères, pas en unités UTF-16 : un émoji n'est jamais coupé en deux.
  const car = [...texte]
  if (max === undefined || car.length <= max) return texte
  return car.slice(0, max - 1).join('').trimEnd() + '…'
}
