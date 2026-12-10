import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { seoWikiPages, wikiPath } from './seoData'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('seoWikiPages : le plan du site ne liste que les pages publiques du wiki', () => {
	it('lit le wiki sans compte et ne garde que les pages publiques', async () => {
		let headers: HeadersInit | undefined
		const f = (async (_url: string, init?: RequestInit) => {
			headers = init?.headers
			return json({ pages: [
				{ slug: 'les-lieux-a1', title: 'Les lieux', is_public: true, updated_at: '2026-12-10T08:00:00Z' },
				{ slug: 'notes-equipe-b2', title: 'Notes', is_public: false, updated_at: '2026-12-10T08:00:00Z' },
			] })
		}) as typeof fetch
		const pages = await seoWikiPages(f)
		expect(pages.map(p => p.slug)).toEqual(['les-lieux-a1'])
		expect(JSON.stringify(headers ?? {})).not.toMatch(/authorization/i)
		expect(wikiPath(pages[0])).toBe('/wiki/les-lieux-a1')
	})

	it('module éteint (503) ou erreur : aucune page', async () => {
		expect(await seoWikiPages((async () => json({ error: 'module_disabled' }, 503)) as typeof fetch)).toEqual([])
		expect(await seoWikiPages((async () => { throw new Error('réseau') }) as typeof fetch)).toEqual([])
	})

	it('le plan du site appelle seoWikiPages', () => {
		const s = readFileSync(fileURLToPath(new URL('../../routes/sitemap.xml/+server.ts', import.meta.url)), 'utf8')
		expect(s).toContain('seoWikiPages(fetch)')
		expect(s).toContain('wiki.map(w => entry(`${o}${wikiPath(w)}`')
	})
})

describe('pages du wiki : plus de détour obligatoire par la connexion', () => {
	const lire = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
	it('la liste et la page se chargent sans compte, le jeton seulement s’il existe', () => {
		for (const f of ['../../routes/wiki/+page.server.ts', '../../routes/wiki/[slug]/+page.server.ts']) {
			const s = lire(f)
			expect(s).not.toMatch(/if \(!token\) redirect/)
			expect(s).toContain('headers: token ? { Authorization: `Bearer ${token}` } : {}')
		}
	})
})
