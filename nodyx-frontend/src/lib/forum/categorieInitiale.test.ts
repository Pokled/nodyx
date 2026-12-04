import { describe, it, expect } from 'vitest';
import { findInitial, type CatNode } from './categorieInitiale';

const cats: CatNode[] = [
	{ id: 'u-annonces', slug: 'annonces', name: 'Annonces', children: [] },
	{ id: 'u-forum', slug: 'forum', name: 'Forum', children: [
		{ id: 'u-bienvenue', slug: 'bienvenue', name: 'Bienvenue', children: [] },
	] },
];
const tout = () => true;

describe('findInitial', () => {
	it("reconnaît une catégorie par son identifiant", () => {
		expect(findInitial(cats, 'u-forum', tout)).toEqual({ parentId: 'u-forum', subId: null });
	});
	it("reconnaît une sous-catégorie par son nom d'adresse", () => {
		expect(findInitial(cats, 'bienvenue', tout)).toEqual({ parentId: 'u-forum', subId: 'u-bienvenue' });
	});
	it("reconnaît une catégorie par son nom d'adresse", () => {
		expect(findInitial(cats, 'forum', tout)).toEqual({ parentId: 'u-forum', subId: null });
	});
	it("retombe sur la 1re catégorie si rien ne correspond", () => {
		expect(findInitial(cats, 'inconnue', tout)).toEqual({ parentId: 'u-annonces', subId: null });
	});
	it("ignore une catégorie où l'on ne peut pas écrire", () => {
		expect(findInitial(cats, 'bienvenue', c => c.id !== 'u-bienvenue')).toEqual({ parentId: 'u-annonces', subId: null });
	});
});
