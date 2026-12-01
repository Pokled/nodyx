// Le lieu d'un événement est un texte libre. Quand il désigne un salon de la communauté
// (« Salon vocal « Le comptoir » », « #tournoi »), il n'a rien à faire sur une carte :
// on renvoie ce salon pour en faire un lien. Deux conditions, pour ne pas priver de carte
// une vraie adresse (« Le Comptoir, 3 rue des Lices ») : le nom du salon en MOT ENTIER,
// et un mot qui dit « salon » (salon, vocal, voice, channel, ou un #).

export interface PlaceChannel { id: string; name: string; type?: string }

const MARKER = /(^|[^\p{L}\p{N}])(salons?|vocal|voice|channel)([^\p{L}\p{N}]|$)|#/iu

function escape(s: string): string { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }

export function findPlaceChannel<T extends PlaceChannel>(location: string | null | undefined, channels: T[]): T | null {
	const where = (location ?? '').trim()
	if (!where || /^https?:\/\//i.test(where) || !MARKER.test(where)) return null
	const hits = channels.filter(c => {
		const name = (c?.name ?? '').trim()
		if (name.length < 3) return false
		return new RegExp(`(^|[^\\p{L}\\p{N}])${escape(name)}([^\\p{L}\\p{N}]|$)`, 'iu').test(where)
	})
	// Le nom le plus long gagne (« le comptoir du soir » avant « comptoir »).
	return hits.sort((a, b) => b.name.length - a.name.length)[0] ?? null
}
