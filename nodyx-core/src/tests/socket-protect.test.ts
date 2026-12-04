// Robustesse des actions en direct (src/socket/protect.ts).
import { EventEmitter } from 'node:events'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const enPanne = vi.fn(async () => { throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) })
vi.mock('../config/database', () => ({
  db: { query: enPanne, connect: enPanne },
  redis: { exists: enPanne, get: enPanne, set: enPanne, del: enPanne, setex: enPanne, incr: enPanne },
}))

const { registerSocketIO } = await import('../socket/index')
const { registerOverlayNamespace } = await import('../socket/overlay')
const { guarded, reportSocketError } = await import('../socket/protect')

const rejets: unknown[] = []
const noter = (e: unknown) => { rejets.push(e) }
let horloge = 1_000_000
let journal: ReturnType<typeof vi.spyOn>

beforeAll(() => { process.on('unhandledRejection', noter) })
afterAll(() => { process.off('unhandledRejection', noter); vi.restoreAllMocks() })
beforeEach(() => {
  rejets.length = 0; horloge += 60_000
  vi.spyOn(performance, 'now').mockImplementation(() => horloge)
  journal = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.restoreAllMocks() })

const ID = '11111111-1111-4111-8111-111111111111'

class FauxSocket extends EventEmitter {
  id = 's1'; connected = true; handshake = { auth: {} }
  data: Record<string, unknown>
  rooms = new Set([`voice:${ID}`, `canvas:${ID}`, `channel:${ID}`, `whisper:${ID}`])
  constructor(data: Record<string, unknown>) { super(); this.data = data }
  // Le serveur émet vers le client par .to()/.emit ; ici on ne veut QUE recevoir.
  to() { return { emit() {}, to: () => ({ emit() {} }) } }
  broadcast = { to: () => ({ emit() {} }) }
  join() {} leave() {} disconnect() {}
  recoit(ev: string, ...args: unknown[]) { return super.emit(ev, ...args) }
  emit() { return true }
}
function fauxServeur() {
  const s: any = new EventEmitter()
  s.use = (f: unknown) => { s.entree = f }
  s.to = () => ({ emit() {}, to: () => ({ emit() {} }) })
  s.in = () => ({ fetchSockets: async () => [], socketsLeave() {}, disconnectSockets() {} })
  s.of = () => s
  s.sockets = { adapter: { rooms: new Map() }, sockets: new Map() }
  return s
}
let n = 0
function membre() {
  const serveur = fauxServeur()
  registerSocketIO(serveur)
  const socket = new FauxSocket({ userId: `u${++n}`, username: 'lea' }) // compteur de débit neuf
  serveur.emit('connection', socket)
  return socket
}
const laisserFinir = () => new Promise((r) => setTimeout(r, 15))

const illisible = { get channelId() { throw new Error('lecture') }, get boardId() { throw new Error('lecture') } }
const ENTREES: [string, unknown[]][] = [
  ['vide', []], ['null', [null]], ['nombre', [42]], ['texte', ['x']], ['liste', [[]]], ['objet vide', [{}]],
  ['objet qui échoue à la lecture', [illisible]], ['réponse au lieu du contenu', [() => {}]],
  ['identifiant valide, base en panne', [ID, () => {}]],
  ['objet valide, base en panne', [{ channelId: ID, boardId: ID, roomId: ID, conversationId: ID, messageId: ID, msgId: ID, to: ID, targetSocketId: 'x', content: 'bonjour', text: '/de', emoji: 'x', ts: 1 }, () => {}]],
]
const noms = membre().eventNames() as string[]

describe('actions en direct', () => {
  it('toutes les actions écrites dans src/socket sont bien essayées', () => {
    const dir = join(__dirname, '..', 'socket')
    const ecrits = new Set<string>()
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.ts') && f !== 'overlay.ts'))
      for (const m of readFileSync(join(dir, f), 'utf8').matchAll(/socket\.on\(\s*'([^']+)'/g)) ecrits.add(m[1])
    expect(ecrits.size).toBeGreaterThan(60)
    expect([...ecrits].filter((e) => !noms.includes(e))).toEqual([])
  })

  it.each(ENTREES)('chaque action absorbe : %s', async (_nom, args) => {
    for (const ev of noms) {
      const s = membre()
      expect(() => s.recoit(ev, ...args), ev).not.toThrow()
      s.recoit('disconnect')
    }
    await laisserFinir()
    expect(rejets).toEqual([])
  })

  it('une action valide passe toujours, avec ses valeurs et sa promesse', async () => {
    const f = vi.fn(async function (this: unknown, a: number, b: number) { return [this, a + b] })
    const moi = {}
    expect(await guarded('x', f).call(moi, 1, 2)).toEqual([moi, 3])
    expect(guarded('x', () => 7)()).toBe(7)
  })

  it('après une action annulée, la suivante marche', () => {
    let vu = 0
    const h = guarded('x', (v: any) => { vu = v.a })
    h(undefined); h({ a: 5 })
    expect(vu).toBe(5)
  })

  it('le namespace des écrans de streaming est protégé', () => {
    const serveur = fauxServeur(); registerOverlayNamespace(serveur)
    const s = new FauxSocket({ overlayId: 'o', overlayType: 'alert_box', createdBy: null })
    serveur.emit('connection', s)
    ;(s as any).on('essai', () => { throw new Error('boum') })
    expect(() => s.recoit('essai')).not.toThrow()
  })

  it('contrôle d’entrée, Redis en panne : connexion refusée proprement', async () => {
    const jwt = (await import('jsonwebtoken')).default
    process.env.JWT_SECRET ??= 'x'.repeat(32)
    const serveur = fauxServeur(); registerSocketIO(serveur)
    const next = vi.fn()
    serveur.entree({ handshake: { auth: { token: jwt.sign({ userId: 'u' }, process.env.JWT_SECRET) } }, data: {} }, next)
    await laisserFinir()
    expect(next).toHaveBeenCalledTimes(1)
    expect(next.mock.calls[0][0]).toBeInstanceOf(Error)
    expect(rejets).toEqual([])
  })

  it('journal : une ligne par action et par 10 s, sur une ligne, bornée', () => {
    for (let i = 0; i < 100; i++) reportSocketError('y', new Error('a\nb' + 'z'.repeat(5000)))
    expect(journal).toHaveBeenCalledTimes(1)
    const l = String(journal.mock.calls[0][0])
    expect(l).not.toContain('\n'); expect(l.length).toBeLessThan(600)
    horloge += 10_001; reportSocketError('y', undefined)
    expect(journal).toHaveBeenCalledTimes(2)
  })
})

describe('règles du code', () => {
  const dir = join(__dirname, '..', 'socket')
  it.each(['index.ts', 'overlay.ts'])('%s : protectSocket vient juste après la connexion', (f) => {
    const src = readFileSync(join(dir, f), 'utf8')
    expect(src).toMatch(/on\('connection', \(socket: Socket\) => \{\n\s+protectSocket\(socket\)/)
  })
  it('aucun gestionnaire ne cache sa promesse avec « void »', () => {
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.ts')))
      expect(readFileSync(join(dir, f), 'utf8'), f).not.toMatch(/socket\.on\([^\n]*=>\s*void /)
  })
})
