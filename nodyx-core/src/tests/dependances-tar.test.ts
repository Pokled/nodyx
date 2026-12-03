/**
 * re2 → node-gyp → tar 7 : failles corrigées seulement dans tar 8, que node-gyp
 * ne supporte pas. node-gyp est donc remplacé par un paquet vide (vendor/node-gyp-vide),
 * npm fournissant le sien aux scripts d'installation. Ce test empêche un retour discret.
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const racine = resolve(__dirname, '../..')
const lock = JSON.parse(readFileSync(resolve(racine, 'package-lock.json'), 'utf8')) as {
  packages: Record<string, { resolved?: string; link?: boolean }>
}
const entrees = (nom: string) =>
  Object.keys(lock.packages).filter((c) => c === `node_modules/${nom}` || c.endsWith(`/node_modules/${nom}`))

describe('dépendances : tar ne revient pas par node-gyp', () => {
  it('aucun tar dans package-lock.json', () => {
    expect(entrees('tar')).toEqual([])
  })

  it('le seul node-gyp est le paquet vide, et il est dans le dépôt', () => {
    expect(entrees('node-gyp')).toEqual(['node_modules/node-gyp'])
    expect(lock.packages['node_modules/node-gyp']).toMatchObject({ resolved: 'vendor/node-gyp-vide', link: true })
    expect(existsSync(resolve(racine, 'vendor/node-gyp-vide/package.json'))).toBe(true)
  })

  it('re2 est toujours là', () => {
    expect(entrees('re2')).toEqual(['node_modules/re2'])
  })

  it("l'image Docker copie vendor/ avant chaque npm ci", () => {
    const etapes = readFileSync(resolve(racine, 'Dockerfile'), 'utf8').split(/^FROM /m).filter((e) => e.includes('RUN npm ci'))
    expect(etapes.length).toBe(2)
    for (const e of etapes) {
      expect(e).toContain('COPY vendor/')
      expect(e.indexOf('COPY vendor/')).toBeLessThan(e.indexOf('RUN npm ci'))
    }
  })
})
