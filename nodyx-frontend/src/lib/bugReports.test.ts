import { describe, it, expect } from 'vitest'
import { logLineKind, formatDuration, formatMb, fpsIsBad, placeOf, filled, reportAsText } from './bugReports'

const U = { h: 'h', min: 'min', s: 's', mb: 'Mo', gb: 'Go' }

describe('affichage des rapports de bug', () => {
	it('les lignes d’erreur et la pile d’appels sont surlignées', () => {
		expect(logLineKind('NullReferenceException: Object reference not set')).toBe('err')
		expect(logLineKind('  at BossJump.OnLand () [0x0001a] in <8f3c>:0')).toBe('err')
		expect(logLineKind('[Audio] warning: too many voices')).toBe('warn')
		expect(logLineKind('[Wave] Vague 14 lancée')).toBe('')
	})
	it('les durées se lisent comme on parle', () => {
		expect(formatDuration(4, U)).toBe('4 s')
		expect(formatDuration(1843, U)).toBe('30 min 43 s')
		expect(formatDuration(1800, U)).toBe('30 min')
		expect(formatDuration(7300, U)).toBe('2 h 01 min')
		expect(formatDuration(0, U)).toBe('')
	})
	it('la mémoire en Mo puis en Go', () => {
		expect(formatMb(512, 'fr', U)).toBe('512 Mo')
		expect(formatMb(1602, 'fr', U)).toBe('1,6 Go')
		expect(formatMb(16384, 'fr', U)).toBe('16 Go')
		expect(formatMb(0, 'fr', U)).toBe('')
	})
	it('une image par seconde sous 20 est signalée', () => {
		expect(fpsIsBad(10)).toBe(true)
		expect(fpsIsBad(116)).toBe(false)
		expect(fpsIsBad(0)).toBe(false)
	})
	it('le lieu lisible passe avant la scène technique', () => {
		expect(placeOf({ place: 'FORÊT · NIVEAU 1', scene: 'Wildlands_FairyValley' })).toBe('FORÊT · NIVEAU 1')
		expect(placeOf({ scene: 'Wildlands_FairyValley' })).toBe('Wildlands_FairyValley')
	})
	it('seules les valeurs présentes sont montrées', () => {
		expect(filled([['a', 'x'], ['b', ''], ['c', 0], ['d', undefined], ['e', 3]])).toEqual([['a', 'x'], ['e', '3']])
	})
	it('le rapport en texte reprend tout, dans l’ordre', () => {
		const t = reportAsText({ code: 'WL-7K3F', title: 'Crash', description: 'Le jeu se ferme', steps: null, game_version: 'Build 010', log: 'ligne' },
			[['La partie', [['Version', 'Build 010']]], ['Vide', []]], { description: 'Ce qui s’est passé', steps: 'Avant', log: 'Journal' })
		expect(t).toBe('WL-7K3F : Crash\n\nCe qui s’est passé\nLe jeu se ferme\n\nLa partie\n  Version : Build 010\n\nJournal\nligne')
	})
})
