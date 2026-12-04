// Catégorie choisie d'avance dans « Nouveau sujet ». L'adresse peut porter l'identifiant OU le
// nom d'adresse (/forum/bienvenue/new) : avant, seul l'identifiant était reconnu, et le
// formulaire retombait sur la 1re catégorie.
export type CatNode = { id: string; slug?: string; name: string; post_min_role?: string; children: CatNode[] };

const est = (c: CatNode, cible: string) => c.id === cible || (!!c.slug && c.slug === cible);

export function findInitial(
	cats: CatNode[],
	cible: string,
	canPostIn: (c: CatNode) => boolean,
): { parentId: string; subId: string | null } {
	for (const cat of cats) {
		if (est(cat, cible) && canPostIn(cat)) return { parentId: cat.id, subId: null };
		for (const child of cat.children ?? []) {
			if (est(child, cible) && canPostIn(child)) return { parentId: cat.id, subId: child.id };
		}
	}
	return { parentId: cats[0]?.id ?? cible, subId: null };
}
