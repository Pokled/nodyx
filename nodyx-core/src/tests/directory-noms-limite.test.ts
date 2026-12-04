// ─── Annuaire : noms trompeurs refusés, inscriptions limitées par jour ──────
//
// 04/12/2026. Avant : n'importe qui pouvait inscrire « Nodyx Support » à
// l'adresse nodyx-login.nodyx.org (une communauté tierce s'appelle déjà
// « Nodyx » dans l'annuaire), et inscrire des centaines de communautés d'un
// coup depuis la même adresse. Chaque test ci-dessous tombe sur l'ancien code.

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('dns/promises', () => ({ default: { lookup: vi.fn() } }))

vi.mock('../config/database', () => ({
  db: { query: vi.fn() },
  redis: {
    incr: vi.fn(),
    decr: vi.fn(),
    expire: vi.fn(),
    ttl: vi.fn(),
  },
}))

import dns from 'dns/promises'
import { db, redis } from '../config/database'
import { buildApp } from './helpers/buildApp'
import directoryRoutes from '../routes/directory'
import { estTrompeur } from '../utils/nomsTrompeurs'

async function appel(opts: { method: 'GET' | 'POST'; url: string; payload?: object }) {
  const app = await buildApp(async (a) => { await a.register(directoryRoutes, { prefix: '/api' }) })
  const res = await app.inject(opts as any)
  // L'inscription active la communauté en arrière-plan (setImmediate) : on
  // attend qu'elle ait fini, sinon elle mange la réponse du test suivant.
  await new Promise((r) => setImmediate(r))
  await app.close()
  return res
}
const inscrire = (name: string, slug: string) =>
  appel({ method: 'POST', url: '/api/directory/register', payload: { name, slug, url: 'https://ma-communaute.example.org' } })

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(dns.lookup).mockResolvedValue({ address: '93.184.216.34', family: 4 } as never)
  vi.mocked(redis.incr).mockResolvedValue(1)
  vi.mocked(redis.ttl).mockResolvedValue(3600)
  // 1er appel : slug libre ; 2e : l'insertion.
  // Par défaut (activation en arrière-plan comprise) : une réponse vide.
  vi.mocked(db.query).mockResolvedValue({ rows: [] } as never)
  vi.mocked(db.query)
    .mockResolvedValueOnce({ rows: [] } as never)
    .mockResolvedValueOnce({ rows: [{ id: 1, slug: 'x', name: 'x', url: 'https://x', status: 'pending' }] } as never)
})

describe('estTrompeur', () => {
  it('refuse « nodyx » partout, même déguisé', () => {
    for (const n of ['Nodyx', 'nodyx-fans', 'Les amis de NODYX', 'N o d y x', 'n0dyx', 'Nödyx', 'monnodyx']) {
      expect(estTrompeur(n), n).toBe(true)
    }
  })
  it('refuse les mots qui font croire à l’équipe (mot entier)', () => {
    for (const n of ['Support Center', 'mon-login', 'Équipe officielle', 'Admin', 'Modérateur du coin', 'verify-account']) {
      expect(estTrompeur(n), n).toBe(true)
    }
  })
  it('laisse passer les vrais noms, même proches', () => {
    for (const n of ['Badminton Club', 'Les Vieux Looters', 'Polygone', 'SARAI Community', 'Fragora Services', '云社区', 'Supporters du PSG', 'Administratif', '', null]) {
      expect(estTrompeur(n as any), String(n)).toBe(false)
    }
  })
})

describe('POST /api/directory/register — noms trompeurs', () => {
  it('nom trompeur : 400 NAME_MISLEADING, rien écrit, rien compté', async () => {
    const res = await inscrire('Nodyx Support', 'entraide-jeux')
    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('NAME_MISLEADING')
    expect(db.query).not.toHaveBeenCalled()
    expect(redis.incr).not.toHaveBeenCalled()
  })
  it('slug trompeur : 400 NAME_MISLEADING', async () => {
    const res = await inscrire('Entraide', 'nodyx-login')
    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('NAME_MISLEADING')
  })
  it('l’installeur affiche les 200 premiers octets : le conseil y tient', async () => {
    const res = await inscrire('Nodyx Support', 'entraide-jeux')
    expect(Buffer.from(res.body).subarray(0, 200).toString()).toContain('autre nom')
  })
  it('un nom qui n’est pas du texte ne fait pas planter le contrôle', async () => {
    expect(estTrompeur(42)).toBe(false)
    expect(estTrompeur({ nodyx: 1 })).toBe(false)
  })
  it('un vrai nom passe (201)', async () => {
    const res = await inscrire('Les Vieux Looters', 'vieux-looters-2')
    expect(res.statusCode).toBe(201)
  })
})

describe('POST /api/directory/register — 3 inscriptions par adresse et par jour', () => {
  it('la 3e passe, la 4e est refusée (429 REGISTER_LIMIT) sans rien écrire', async () => {
    vi.mocked(redis.incr).mockResolvedValueOnce(3)
    expect((await inscrire('Club A', 'club-a')).statusCode).toBe(201)

    vi.mocked(db.query).mockReset().mockResolvedValue({ rows: [] } as never).mockResolvedValueOnce({ rows: [] } as never)
    vi.mocked(redis.incr).mockResolvedValueOnce(4)
    const res = await inscrire('Club B', 'club-b')
    expect(res.statusCode).toBe(429)
    expect(res.json().code).toBe('REGISTER_LIMIT')
    expect(res.headers['retry-after']).toBe('3600')
    expect(db.query).toHaveBeenCalledTimes(1) // la vérification du slug, pas d'insertion
  })
  it('le compteur dure 24 h et se compte par adresse', async () => {
    await inscrire('Club A', 'club-a')
    expect(redis.incr).toHaveBeenCalledWith('rate:dir-register:127.0.0.1')
    expect(redis.expire).toHaveBeenCalledWith('rate:dir-register:127.0.0.1', 86400)
  })
  it('une réinstallation (slug déjà pris, 409) ne consomme rien', async () => {
    vi.mocked(db.query).mockReset().mockResolvedValue({ rows: [] } as never).mockResolvedValueOnce({ rows: [{ id: 9 }] } as never)
    const res = await inscrire('Club A', 'club-a')
    expect(res.statusCode).toBe(409)
    expect(redis.incr).not.toHaveBeenCalled()
  })
  it('si l’écriture échoue, le compteur est rendu', async () => {
    vi.mocked(db.query).mockReset().mockResolvedValue({ rows: [] } as never)
      .mockResolvedValueOnce({ rows: [] } as never)
      .mockRejectedValueOnce(new Error('base coupée'))
    const res = await inscrire('Club A', 'club-a')
    expect(res.statusCode).toBe(500)
    expect(redis.decr).toHaveBeenCalledWith('rate:dir-register:127.0.0.1')
  })
})

describe('GET /api/directory/check/:slug — l’installeur l’apprend AVANT de compiler', () => {
  it('slug trompeur : « reserved » (raison déjà connue de l’installeur), sans base', async () => {
    const res = await appel({ method: 'GET', url: '/api/directory/check/nodyx-support' })
    expect(res.json()).toEqual({ slug: 'nodyx-support', available: false, reason: 'reserved' })
    expect(db.query).not.toHaveBeenCalled()
  })
  it('nom trompeur passé en paramètre : « misleading_name »', async () => {
    const res = await appel({ method: 'GET', url: '/api/directory/check/entraide-jeux?name=' + encodeURIComponent('Nodyx Officiel') })
    expect(res.json()).toEqual({ slug: 'entraide-jeux', available: false, reason: 'misleading_name' })
  })
  it('sans nom (ancien installeur) : comportement inchangé', async () => {
    const res = await appel({ method: 'GET', url: '/api/directory/check/entraide-jeux' })
    expect(res.json()).toEqual({ slug: 'entraide-jeux', available: true })
  })
})
