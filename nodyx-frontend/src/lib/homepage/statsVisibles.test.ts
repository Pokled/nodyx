import { describe, it, expect } from 'vitest';
import { statsVisibles } from './statsVisibles';

const connus = ['members', 'online', 'threads', 'posts'];

describe('statsVisibles', () => {
	it('cache les chiffres à zéro', () => {
		expect(statsVisibles(connus, connus, { members: 12, online: 0, threads: 0, posts: 3 }))
			.toEqual(['members', 'posts']);
	});
	it('ne garde rien si tout est à zéro', () => {
		expect(statsVisibles(connus, connus, { members: 0, online: 0, threads: 0, posts: 0 })).toEqual([]);
	});
	it("garde l'ordre choisi et ignore un type inconnu", () => {
		expect(statsVisibles(['posts', 'inconnu', 'members'], connus, { members: 1, posts: 2, inconnu: 5 }))
			.toEqual(['posts', 'members']);
	});
});
