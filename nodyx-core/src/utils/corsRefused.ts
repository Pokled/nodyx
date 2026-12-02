// Une origine que l'instance n'autorise pas : la requête est ARRÊTÉE (le refus par une
// erreur est une protection, un site étranger ne fait rien exécuter avec les cookies d'un
// membre). Mais c'est un refus, pas une panne : 403, pas 500. Avant, chaque refus comptait
// comme une erreur serveur et brouillait la lecture des journaux (vu le 02/12/2026).
export function corsRefused(): Error {
  return Object.assign(new Error('CORS: origin non autorisée'), { statusCode: 403, code: 'CORS_ORIGIN_REFUSED' })
}
