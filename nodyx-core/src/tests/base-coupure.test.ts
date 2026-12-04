/**
 * PostgreSQL qui redémarre ne doit pas arrêter le cœur : une erreur émise par le pool,
 * ou par une connexion prêtée (transaction en cours), sans personne pour l'écouter,
 * arrête Node (vécu le 03/12 : tous les cœurs arrêtés).
 */
import { EventEmitter } from 'node:events'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.unmock('../config/database')
vi.mock('ioredis', () => ({ default: class { on() { return this } } }))

const { db } = await import('../config/database')
const coupure = () => Object.assign(new Error('terminating connection, password=secret'), { code: '57P01' })

describe('la base coupe', () => {
  const journal = vi.spyOn(console, 'error').mockImplementation(() => {})
  let horloge = 1_000_000
  vi.spyOn(performance, 'now').mockImplementation(() => horloge)
  beforeEach(() => { horloge += 60_000; journal.mockClear() })
  afterAll(() => { vi.restoreAllMocks() })

  it('connexion au repos : le pool absorbe l’erreur', () => {
    expect(() => db.emit('error', coupure(), {} as never)).not.toThrow()
  })

  it('connexion prêtée : elle est écoutée dès son ouverture, pour tous les appelants', () => {
    const prete = new EventEmitter()
    db.emit('connect', prete as never)
    expect(() => prete.emit('error', coupure())).not.toThrow()
  })

  it('une ligne au journal par coupure, puis de nouveau après  ; le code, pas le texte', () => {
    for (let i = 0; i < 20; i++) db.emit('error', coupure(), {} as never)
    expect(journal).toHaveBeenCalledTimes(1)
    expect(journal.mock.calls[0].join(' ')).toContain('57P01')
    expect(journal.mock.calls[0].join(' ')).not.toContain('secret')
    horloge += 5001
    db.emit('error', coupure(), {} as never)
    expect(journal).toHaveBeenCalledTimes(2)
  })
})
