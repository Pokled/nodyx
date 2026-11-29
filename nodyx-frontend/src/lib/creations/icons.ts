// Les icônes des types de création (liste fermée côté cœur : services/creations/config.ts,
// TYPE_ICONS). Une icône inconnue retombe sur le globe : jamais un SVG fourni par l'admin.
import { Gamepad2, Box, Music, Wrench, Sparkles, Video, Brush, BookOpen, Mic, Film, Code, Globe } from 'lucide-svelte'

const ICONS = {
	manette: Gamepad2, cube: Box, note: Music, cle: Wrench, etincelle: Sparkles, camera: Video,
	pinceau: Brush, livre: BookOpen, micro: Mic, film: Film, code: Code, globe: Globe,
} as const

export function typeIcon(name: string) {
	return (ICONS as Record<string, typeof Globe>)[name] ?? Globe
}
