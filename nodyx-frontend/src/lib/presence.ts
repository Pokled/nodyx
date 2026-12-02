// Un seul chiffre « en ligne » sur tout le site.
//
// Le serveur compte les présents pendant le rendu de la page : la connexion en direct
// de qui regarde n'existe pas encore, il ne se compte donc pas lui-même, et le chiffre
// reste figé ensuite. Le panneau des membres, lui, suit la liste en direct. Résultat
// vu au labo (01/12) : « 2 en ligne » sur la page, 3 dans le panneau.
//
// Règle : dès que la liste en direct est arrivée (presence:init), c'est elle qui fait foi.
// Avant, ou pour un visiteur non connecté (pas de liste du tout), le chiffre du serveur.

export interface PresenceLike { userId: string }

/** Les identifiants en ligne d'après la liste en direct, ou null tant qu'elle n'est pas arrivée. */
export function liveOnlineIds(ready: boolean, members: PresenceLike[]): Set<string> | null {
	return ready ? new Set(members.map(m => m.userId)) : null
}

/** Le nombre de personnes en ligne d'après la liste en direct, ou null tant qu'elle n'est pas arrivée. */
export function liveOnlineCount(ready: boolean, members: PresenceLike[]): number | null {
	return liveOnlineIds(ready, members)?.size ?? null
}

/**
 * L'objet `instance` avec `online_count` remplacé par le compte en direct quand il existe.
 * Prend un nombre et non la liste : dans un `$derived`, un statut ou un effet de pseudo
 * qui change la liste sans changer le compte ne recrée pas l'objet de toute la page.
 */
export function withOnlineCount<T extends { online_count?: unknown }>(instance: T, count: number | null): T {
	return count === null ? instance : { ...instance, online_count: count }
}
