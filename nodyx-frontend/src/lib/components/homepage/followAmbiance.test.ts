import { describe, it, expect } from 'vitest'
import { gridFollowsAmbiance, withAmbianceRule } from './followAmbiance'

// Les cas réels relevés en base le 19/12/2026.
const ambianceV2 = { version: 2, accent: '#1f56c9' }

describe('une seule source de couleurs pour la grille', () => {
	it('ambiance publiée : la grille la suit, même interrupteur éteint', () => {
		expect(gridFollowsAmbiance({ follow_ambiance: false }, ambianceV2)).toBe(true)
		expect(gridFollowsAmbiance({}, ambianceV2)).toBe(true)
		expect(gridFollowsAmbiance(null, ambianceV2)).toBe(true)
	})

	it("sans ambiance publiée : la grille garde ses couleurs (sleemstudio, nodyx.org, demo)", () => {
		const sleem = { primary: '#eafff0', accent: '#2be634', bg: '#080d09' }
		expect(gridFollowsAmbiance(sleem, null)).toBe(false)
		expect(gridFollowsAmbiance({ follow_ambiance: false }, null)).toBe(false)
		expect(gridFollowsAmbiance(undefined, undefined)).toBe(false)
	})

	it("sans ambiance publiée, un ancien « suivre » allumé reste honoré", () => {
		expect(gridFollowsAmbiance({ follow_ambiance: true }, null)).toBe(true)
	})

	it('withAmbianceRule garde les autres champs et pose le bon interrupteur', () => {
		const t = withAmbianceRule({ primary: '#eafff0', follow_ambiance: false }, ambianceV2)
		expect(t).toEqual({ primary: '#eafff0', follow_ambiance: true })
		expect(withAmbianceRule({ primary: '#eafff0' }, null)).toEqual({ primary: '#eafff0', follow_ambiance: false })
		expect(withAmbianceRule(null, null)).toEqual({ follow_ambiance: false })
	})
})
