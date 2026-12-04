// Barre des chiffres (ancien format, sans liste `items`) : un chiffre à zéro ne s'affiche pas,
// comme pour les chiffres choisis dans le nouvel éditeur. Les visiteurs ne voient jamais
// « 0 sujets ». On juge sur le vrai chiffre, pas sur celui qui s'anime depuis 0.
export function statsVisibles(types: string[], connus: string[], vrais: Record<string, number>): string[] {
	return types.filter(s => connus.includes(s) && (vrais[s] ?? 0) > 0);
}
