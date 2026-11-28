import { describe, it, expect } from 'vitest'
import { POLYGONE } from './helpers/creationsFixture'
import { validateConfig } from '../services/creations/config'
import { validateDraft, safeHttpsUrl, safeUpload, steamUrl, FicheError } from '../services/creations/fiche'

// Lot C1 du module Créations : une fiche, vérifiée champ par champ contre les réglages.
// Ce qu'on prouve : aucun lien dangereux ni caché, aucune image d'un site tiers, des
// conditions annoncées dès qu'on cherche des mains en plus, rien de tronqué en silence.

const CONFIG = validateConfig(POLYGONE)
const codeOf = (fn: () => unknown) => { try { fn(); return 'ok' } catch (e) { return e instanceof FicheError ? `${e.code} @ ${e.field}` : String(e) } }
const draft = (over: Record<string, unknown> = {}) => validateDraft({ type_key: 'jeu', title: 'Cartouche', ...over }, CONFIG)

describe('safeHttpsUrl : un lien sûr ou un refus', () => {
  it.each([
    ['https://itch.io/cartouche', 'https://itch.io/cartouche'],
    ['  https://www.gog.com/game/cartouche  ', 'https://www.gog.com/game/cartouche'],
    ['', ''],
  ])('%s', (v, attendu) => expect(safeHttpsUrl(v, 'x')).toBe(attendu))

  it.each([
    ['javascript:alert(1)', 'CREATION_LINK_NOT_HTTPS'],
    ['JaVaScRiPt:alert(1)', 'CREATION_LINK_NOT_HTTPS'],
    ['data:text/html,<script>alert(1)</script>', 'CREATION_LINK_NOT_HTTPS'],
    ['http://itch.io/cartouche', 'CREATION_LINK_NOT_HTTPS'],
    ['ftp://example.com/jeu.zip', 'CREATION_LINK_NOT_HTTPS'],
    ['https://user:pass@example.com', 'CREATION_BAD_LINK'],
    ['https://localhost/admin', 'CREATION_BAD_LINK'],
    ['https://bit.ly/3abc', 'CREATION_LINK_SHORTENER'],
    ['https://www.tinyurl.com/x', 'CREATION_LINK_SHORTENER'],
    ['pas une adresse', 'CREATION_BAD_LINK'],
    [`https://example.com/${'a'.repeat(500)}`, 'CREATION_LINK_TOO_LONG'],
  ])('refuse %s', (v, code) => expect(codeOf(() => safeHttpsUrl(v, 'try_url'))).toBe(`${code} @ try_url`))

  it('le lien Steam doit mener à Steam (le bouton dit « liste de souhaits Steam »)', () => {
    expect(steamUrl('https://store.steampowered.com/app/123/Cartouche/')).toBe('https://store.steampowered.com/app/123/Cartouche/')
    expect(codeOf(() => steamUrl('https://store.steampowered.com.evil.example/app/1'))).toBe('CREATION_NOT_STEAM @ steam_url')
    expect(codeOf(() => steamUrl('https://example.com/steam'))).toBe('CREATION_NOT_STEAM @ steam_url')
  })
})

describe('safeUpload : une image de la médiathèque, jamais d’un site tiers', () => {
  it('accepte un fichier de /uploads', () => {
    expect(safeUpload('/uploads/assets/ab/cover.webp', 'cover_url')).toBe('/uploads/assets/ab/cover.webp')
  })
  it.each([
    'https://tracker.example/pixel.gif',
    '//evil.example/a.png',
    '/uploads/../../etc/passwd',
    '/uploads//double.png',
    '/api/v1/admin/x',
    'javascript:alert(1)',
    '/uploads/a b.png',
  ])('refuse %s', v => expect(codeOf(() => safeUpload(v, 'cover_url'))).toBe('CREATION_BAD_IMAGE @ cover_url'))
})

describe('validateDraft : la fiche contre les réglages', () => {
  it('le minimum : un type et un nom', () => {
    const v = draft()
    expect(v).toMatchObject({ type_key: 'jeu', type_label: 'Un jeu', title: 'Cartouche', status: 'idea', needs: [], terms: '', extra: {}, links: [], screenshots: [] })
  })

  it('la fiche de la maquette, complète', () => {
    const v = draft({
      pitch: 'Un RPG en pixel art où chaque cartouche insérée réécrit les règles du monde.',
      status: 'demo', tool: 'godot', studio: 'Atelier Rémanence',
      cover_url: '/uploads/assets/c/cover.webp', screenshots: ['/uploads/assets/c/1.webp', '/uploads/assets/c/2.webp'],
      try_url: 'https://remanence.itch.io/cartouche', steam_url: 'https://store.steampowered.com/app/1/Cartouche/',
      links: [{ name: 'GOG', url: 'https://www.gog.com/game/cartouche' }],
      needs: ['Retours', 'Testeurs', 'Musique'], terms: 'revenue_share',
      extra: { genre: ['rpg', 'Roguelite'], plateformes: ['PC', 'Linux'] },
    })
    expect(v.tool).toBe('godot')
    expect(v.extra).toEqual({ genre: { name: 'Genre', values: ['RPG', 'Roguelite'] }, plateformes: { name: 'Plateformes', values: ['PC', 'Linux'] } })
    expect(v.needs).toEqual(['Retours', 'Testeurs', 'Musique'])
  })

  it.each([
    ['sans type', { type_key: undefined }, 'CREATION_REQUIRED @ type_key'],
    ['un type éteint par l’admin', { type_key: 'chaine' }, 'CREATION_UNKNOWN_TYPE @ type_key'],
    ['un type qui n’existe pas', { type_key: 'film' }, 'CREATION_UNKNOWN_TYPE @ type_key'],
    ['sans nom', { title: '   ' }, 'CREATION_REQUIRED @ title'],
    ['un nom trop long (jamais tronqué en silence)', { title: 'x'.repeat(81) }, 'CREATION_TOO_LONG @ title'],
    ['une phrase trop longue', { pitch: 'x'.repeat(161) }, 'CREATION_TOO_LONG @ pitch'],
    ['un état inconnu', { status: 'abandonne' }, 'CREATION_BAD_VALUE @ status'],
    ['neuf captures', { screenshots: Array.from({ length: 9 }, (_, i) => `/uploads/a/${i}.png`) }, 'CREATION_TOO_MANY @ screenshots'],
    ['une capture d’un site tiers', { screenshots: ['/uploads/a/1.png', 'https://x.example/2.png'] }, 'CREATION_BAD_IMAGE @ screenshots[1]'],
    ['un lien sans adresse', { links: [{ name: 'GOG', url: '' }] }, 'CREATION_REQUIRED @ links[0].url'],
    ['un lien sans nom', { links: [{ name: '', url: 'https://gog.com' }] }, 'CREATION_REQUIRED @ links[0].name'],
    ['neuf liens', { links: Array.from({ length: 9 }, () => ({ name: 'a', url: 'https://a.example' })) }, 'CREATION_TOO_MANY @ links'],
    ['un besoin hors réglage', { needs: ['Un banquier'] }, 'CREATION_UNKNOWN_NEED @ needs'],
    ['des mains en plus sans conditions (charte)', { needs: ['Programmation'] }, 'CREATION_TERMS_REQUIRED @ terms'],
    ['des conditions inconnues', { needs: ['Programmation'], terms: 'exposure' }, 'CREATION_BAD_VALUE @ terms'],
    ['une valeur hors liste dans un champ fermé', { extra: { plateformes: ['Amiga'] } }, 'CREATION_UNKNOWN_VALUE @ extra.plateformes'],
    ['un champ qui n’est pas une liste', { extra: { genre: 'RPG' } }, 'CREATION_BAD_VALUE @ extra.genre'],
  ])('refuse : %s', (_n, over, attendu) => expect(codeOf(() => draft(over))).toBe(attendu))

  it('des avis seulement : pas besoin de conditions', () => {
    expect(draft({ needs: ['Retours'] }).terms).toBe('')
  })

  it('un champ à un seul choix refuse deux valeurs', () => {
    expect(codeOf(() => validateDraft({ type_key: '3d', title: 'Pack', extra: { licence: ['Libre', 'Payant'] } }, CONFIG))).toBe('CREATION_TOO_MANY @ extra.licence')
  })

  it('un champ qui ne concerne pas ce type est ignoré, pas enregistré', () => {
    expect(validateDraft({ type_key: 'outil', title: 'Générateur', extra: { genre: ['RPG'], plateformes: ['PC'] } }, CONFIG).extra)
      .toEqual({ plateformes: { name: 'Plateformes', values: ['PC'] } })
  })

  it('l’outil n’est gardé que pour un type qui le demande', () => {
    expect(validateDraft({ type_key: 'outil', title: 'Générateur', tool: 'Godot' }, CONFIG).tool).toBe('')
  })

  it('outil hors liste : permis si l’admin l’autorise, sinon refusé ; la casse suit la liste', () => {
    expect(draft({ tool: 'Moteur maison' }).tool).toBe('Moteur maison')
    const fermé = { ...CONFIG, tools: { ...CONFIG.tools, free: false } }
    expect(codeOf(() => validateDraft({ type_key: 'jeu', title: 'C', tool: 'Moteur maison' }, fermé))).toBe('CREATION_UNKNOWN_TOOL @ tool')
    expect(validateDraft({ type_key: 'jeu', title: 'C', tool: 'gOdOt' }, fermé).tool).toBe('Godot')
  })

  it('« autre chose » n’est gardé que si l’admin le permet', () => {
    expect(draft({ need_other: 'Un traducteur' }).need_other).toBe('Un traducteur')
    expect(validateDraft({ type_key: 'jeu', title: 'C', need_other: 'Un traducteur' }, { ...CONFIG, needs: { ...CONFIG.needs, other: false } }).need_other).toBe('')
  })

  it('le libellé du type est un instantané : la fiche le garde si l’admin renomme ensuite', () => {
    expect(draft().type_label).toBe('Un jeu')
  })

  it('un texte reste du texte : ni balise ni caractère de contrôle', () => {
    expect(draft({ title: 'Mon <script>jeu</script>\u0007' }).title).toBe('Mon script jeu /script')
  })
})
