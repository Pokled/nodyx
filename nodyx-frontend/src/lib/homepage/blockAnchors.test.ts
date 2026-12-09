import { describe, it, expect } from 'vitest'
import { anchorBase, blockAnchors } from './blockAnchors'

describe('anchorBase', () => {
	it('garde un type simple tel quel', () => {
		expect(anchorBase('vitrine')).toBe('vitrine')
		expect(anchorBase('recent-threads')).toBe('recent-threads')
	})
	it('ne laisse passer que des lettres sûres pour un id', () => {
		expect(anchorBase('ext:Mon Widget/v2')).toBe('ext-mon-widget-v2')
		expect(anchorBase('Créations à la une')).toBe('creations-a-la-une')
		expect(anchorBase('"><script>')).toBe('script')
	})
	it('commence toujours par une lettre', () => {
		expect(anchorBase('3d-gallery')).toBe('bloc-3d-gallery')
		expect(anchorBase('---')).toBe('bloc-x')
	})
	it('reste court', () => {
		expect(anchorBase('a'.repeat(200)).length).toBeLessThanOrEqual(40)
	})
})

describe('blockAnchors', () => {
	it('donne -2, -3 aux blocs du même type, dans l’ordre de la page', () => {
		const a = blockAnchors([
			{ id: 'a', widget: 'vitrine' },
			{ id: 'b', widget: 'stats-bar' },
			{ id: 'c', widget: 'vitrine' },
			{ id: 'd', widget: 'vitrine' },
		])
		expect(a).toEqual({ a: 'vitrine', b: 'stats-bar', c: 'vitrine-2', d: 'vitrine-3' })
	})
	it('ignore les places libres', () => {
		expect(blockAnchors([{ id: 'x', widget: null }, { id: 'y', widget: 'now' }])).toEqual({ y: 'now' })
	})
	it('ne crée jamais deux fois la même ancre, même si un type ressemble à une ancre numérotée', () => {
		const a = blockAnchors([
			{ id: 'a', widget: 'vitrine' },
			{ id: 'b', widget: 'vitrine-2' },
			{ id: 'c', widget: 'vitrine' },
		])
		expect(new Set(Object.values(a)).size).toBe(3)
	})
})
