// ─── Les noms qui se font passer pour Nodyx ou pour son équipe ───────────────
//
// L'annuaire public affiche le nom et l'adresse `<slug>.nodyx.org` de chaque
// communauté. Un nom comme « Nodyx Support » ou `nodyx-login` laisse croire à
// un service officiel : c'est la base d'un hameçonnage.
//
// Deux règles, appliquées au slug ET au nom affiché :
//   1. « nodyx » n'apparaît nulle part (même collé, espacé ou avec un 0) ;
//   2. aucun MOT de la liste ci-dessous (mot entier : « badminton » passe,
//      « admin » non).
//
// Ne s'applique qu'aux NOUVELLES inscriptions : les communautés déjà inscrites
// ne sont pas touchées.

/** Mots qui font croire à un service officiel ou à l'équipe. */
const MOTS_TROMPEURS: ReadonlySet<string> = new Set([
  'admin', 'admins', 'administrateur', 'administrator', 'administration',
  'moderateur', 'moderator', 'moderation', 'staff', 'support', 'helpdesk',
  'login', 'signin', 'connexion', 'password', 'motdepasse',
  'security', 'securite', 'verify', 'verification', 'account',
  'official', 'officiel', 'officielle',
])

/** Minuscules, sans accents, 0 lu comme o. */
function normaliser(texte: string): string {
  return texte
    .normalize('NFD').replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/0/g, 'o')
}

/**
 * Le texte (nom ou slug) se fait-il passer pour Nodyx ou pour son équipe ?
 * Vide ou absent : non.
 */
export function estTrompeur(texte: unknown): boolean {
  // Le corps de la requête vient de l'extérieur : un nom peut être un nombre.
  if (typeof texte !== 'string' || !texte) return false
  const n = normaliser(texte)
  if (n.replace(/[^a-z]/g, '').includes('nodyx')) return true
  return n.split(/[^a-z]+/).some((mot) => MOTS_TROMPEURS.has(mot))
}
