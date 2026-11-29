import { describe, it, expect } from 'vitest'
import { POLYGONE } from './helpers/creationsFixture'
import { validateConfig, normalizeConfig, parseStoredConfig, publicConfig, ConfigError, EMPTY_CONFIG, LIMITS } from '../services/creations/config'

// Lot C1 du module Créations : les réglages de l'instance. Le cœur valide ce que l'admin
// envoie (refus avec un code précis), et relit sans jamais planter ce qui est en base.

const codeOf = (fn: () => unknown) => { try { fn(); return 'ok' } catch (e) { return e instanceof ConfigError ? `${e.code} @ ${e.detail}` : String(e) } }
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))

describe('validateConfig : ce que l’admin envoie', () => {
  it('le réglage de la maquette passe tel quel', () => {
    expect(validateConfig(POLYGONE)).toEqual(POLYGONE)
  })

  it('ce qui passe ressort identique de la relecture (aucune perte en silence)', () => {
    const v = validateConfig(POLYGONE)
    expect(normalizeConfig(JSON.parse(JSON.stringify(v)))).toEqual(v)
  })

  it('un réglage vide est permis (module préparé plus tard)', () => {
    expect(validateConfig({})).toEqual(EMPTY_CONFIG)
  })

  it.each([
    ['clé de type invalide', (c: any) => { c.types[0].key = 'Jeu Vidéo' }, 'CREATIONS_CONFIG_BAD_KEY @ types[0].key'],
    ['deux types avec la même clé', (c: any) => { c.types[1].key = 'jeu' }, 'CREATIONS_CONFIG_DUPLICATE @ types[1].key'],
    ['icône hors liste (jamais un SVG fourni)', (c: any) => { c.types[0].icon = '<svg onload=alert(1)>' }, 'CREATIONS_CONFIG_BAD_ICON @ types[0].icon'],
    ['nom de type vide', (c: any) => { c.types[2].name = '   ' }, 'CREATIONS_CONFIG_EMPTY_LABEL @ types[2].name'],
    ['nom de type trop long', (c: any) => { c.types[2].name = 'x'.repeat(41) }, 'CREATIONS_CONFIG_TOO_LONG @ types[2].name'],
    ['trop de types', (c: any) => { c.types = Array.from({ length: 13 }, (_, i) => ({ key: `t${i}`, name: `T${i}`, icon: 'globe' })) ; c.fields = [] }, 'CREATIONS_CONFIG_TOO_MANY @ types'],
    ['cinq outils en un clic', (c: any) => { c.tools.quick.push('Defold') }, 'CREATIONS_CONFIG_TOO_MANY @ tools.quick'],
    ['un outil en double (casse ignorée)', (c: any) => { c.tools.all.push('bevy') }, 'CREATIONS_CONFIG_DUPLICATE @ tools.all'],
    ['une famille sans besoin', (c: any) => { c.needs.families[0].items = [] }, 'CREATIONS_CONFIG_EMPTY_LIST @ needs.families[0].items'],
    ['un champ pour un type inconnu', (c: any) => { c.fields[0].types = ['film'] }, 'CREATIONS_CONFIG_UNKNOWN_TYPE @ fields[0].types'],
    ['un champ sans valeur et fermé', (c: any) => { c.fields[1].options = [] }, 'CREATIONS_CONFIG_EMPTY_LIST @ fields[1].options'],
    ['deux champs avec le même identifiant', (c: any) => { c.fields[1].id = 'genre' }, 'CREATIONS_CONFIG_DUPLICATE @ fields[1].id'],
    ['catégorie qui n’est pas un identifiant', (c: any) => { c.thread_category = "x' OR 1=1" }, 'CREATIONS_CONFIG_BAD_CATEGORY @ thread_category'],
    ['limite par membre hors bornes', (c: any) => { c.max_per_member = 0 }, 'CREATIONS_CONFIG_BAD_NUMBER @ max_per_member'],
    ['limite par membre décimale', (c: any) => { c.max_per_member = 2.5 }, 'CREATIONS_CONFIG_BAD_NUMBER @ max_per_member'],
    ['nom court trop long', (c: any) => { c.types[0].short = 'x'.repeat(25) }, 'CREATIONS_CONFIG_TOO_LONG @ types[0].short'],
    ['types qui ne sont pas une liste', (c: any) => { c.types = 'jeu' }, 'CREATIONS_CONFIG_INVALID @ types'],
  ])('refuse : %s', (_nom, casse, attendu) => {
    const c = clone(POLYGONE); casse(c)
    expect(codeOf(() => validateConfig(c))).toBe(attendu)
  })

  it('nettoie les libellés : balises et caractères de contrôle remplacés, espaces resserrés', () => {
    const c = clone(POLYGONE); c.types[0].name = '  Un\u0000  <b>jeu</b> '
    expect(validateConfig(c).types[0].name).toBe('Un b jeu /b')
  })
})

describe('normalizeConfig : relire sans jamais planter', () => {
  it('n’importe quoi donne le réglage vide', () => {
    for (const raw of [null, undefined, 42, 'texte', [], { types: 'x', tools: 3, needs: [], fields: {} }]) {
      expect(normalizeConfig(raw)).toEqual(EMPTY_CONFIG)
    }
  })

  it('écarte ce qui est abîmé et garde le reste', () => {
    const n = normalizeConfig({
      types: [{ key: 'jeu', name: 'Un jeu', icon: 'inconnue' }, { key: 'BAD KEY', name: 'x' }, { key: 'jeu', name: 'doublon' }, { key: 'son', name: '' }],
      fields: [{ id: 'genre', name: 'Genre', options: ['RPG'], types: ['jeu', 'fantome'] }, { id: 'vide', name: 'Vide', options: [], types: ['jeu'] }],
      max_per_member: 5000,
    })
    expect(n.types).toEqual([{ key: 'jeu', name: 'Un jeu', short: '', icon: 'globe', needs_tool: false, enabled: true }])
    expect(n.fields).toEqual([{ id: 'genre', name: 'Genre', multi: false, options: ['RPG'], types: ['jeu'], allow_add: false }])
    expect(n.max_per_member).toBe(LIMITS.perMemberMax)
  })

  it('une valeur en base illisible : réglage vide', () => {
    expect(parseStoredConfig('{pas du json')).toEqual(EMPTY_CONFIG)
    expect(parseStoredConfig(null)).toEqual(EMPTY_CONFIG)
    expect(parseStoredConfig(JSON.stringify(POLYGONE))).toEqual(POLYGONE)
  })
})

describe('publicConfig : ce que voit le formulaire d’un membre', () => {
  it('les types éteints disparaissent, et les champs qui ne concernaient qu’eux aussi', () => {
    const p = publicConfig(validateConfig(POLYGONE))
    expect(p.types.map(t => t.key)).toEqual(['jeu', '3d', 'son', 'outil', 'vfx'])
    expect(p.fields.find(f => f.id === 'licence')!.types).toEqual(['3d', 'son'])
  })
  it('ni la catégorie des sujets ni la limite par membre ne sortent', () => {
    const p = publicConfig(validateConfig(POLYGONE)) as Record<string, unknown>
    expect(p.thread_category).toBeUndefined()
    expect(p.max_per_member).toBeUndefined()
  })
})
