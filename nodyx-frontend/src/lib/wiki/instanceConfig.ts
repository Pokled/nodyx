import type { SommaireCaseConfig } from './sommaire'

// Les réglages du wiki propres à une instance (12/12/2026). Vides ici : sans eux, le sommaire
// fait une case par catégorie et aucune adresse n'est redirigée. Une instance qui veut ses
// propres cases (titre, image, page d'entrée) ou qui a fusionné des pages les décrit dans sa
// copie de ce fichier. Un réglage dans l'administration pourra le remplacer plus tard.

/** Les cases du sommaire, dans l'ordre. `null` : une case par catégorie. */
export const WIKI_SOMMAIRE: SommaireCaseConfig[] | null = null

/** Les anciennes adresses fusionnées dans une autre page : ancienne → nouvelle (sans « /wiki/ »). */
export const WIKI_REDIRECTS: Record<string, string> = {}
