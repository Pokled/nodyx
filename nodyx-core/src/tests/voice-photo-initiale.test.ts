/**
 * Vocal : qui est muet doit se voir aussi pour un membre arrivé APRÈS coup.
 *
 * Vu au labo le 01/12/2026 : DrPixel se met en muet dans « Le comptoir », Kev ouvre
 * le chat ensuite. Kev reçoit la photo initiale du vocal (sendVoiceSnapshot), qui
 * ne portait que l'identité : muet / sourd / partage manquaient, et rien ne les
 * renvoyait avant le prochain changement. Le muet restait donc invisible.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { randomUUID } from 'crypto'

vi.mock('../config/database', () => ({
  db: { query: vi.fn(async () => ({ rows: [{ role: 'member' }], rowCount: 1 })) },
  redis: {},
}))
vi.mock('../socket/rateLimiter', () => ({ checkRateLimit: () => false }))
vi.mock('../socket/voiceBascule', () => ({
  channelMode: () => 'mesh', onSeatCount: vi.fn(), onLeave: vi.fn(), onScreenShare: vi.fn(), onSfuReady: vi.fn(),
}))

import { registerVoiceHandlers, sendVoiceSnapshot } from '../socket/voice'

// ── Un faux serveur fidèle à Socket.IO 4 ─────────────────────────────────────
//
// À la déconnexion : `disconnecting` (salons encore là), sortie de tous les
// salons, PUIS `disconnect` (salons vides).

type Envoi = { salons: string[]; ev: string; payload: any }
let salons: Map<string, Set<string>>
let sockets: Map<string, any>
let envois: Envoi[]

function serveur() {
  const cible = (rs: string[]) => ({
    to: (r: string) => cible([...rs, r]),
    emit: (ev: string, payload: unknown) => { envois.push({ salons: rs, ev, payload }) },
  })
  return {
    to: (r: string) => cible([r]),
    in: (r: string) => ({ fetchSockets: async () => [...(salons.get(r) ?? [])].map(id => sockets.get(id)) }),
  }
}

function connecter(server: any, username = 'Doomguy') {
  const id = randomUUID()
  const handlers = new Map<string, Array<(...a: any[]) => any>>()
  const rooms = new Set<string>([id])
  const recus: { ev: string; payload: any }[] = []
  const socket = {
    id, rooms, data: { userId: randomUUID(), username, avatar: null },
    on: (ev: string, fn: any) => { handlers.set(ev, [...(handlers.get(ev) ?? []), fn]) },
    emit: (ev: string, payload: unknown) => { recus.push({ ev, payload }) },
    join: (r: string) => { rooms.add(r); (salons.get(r) ?? salons.set(r, new Set()).get(r)!).add(id) },
    leave: (r: string) => { rooms.delete(r); const s = salons.get(r); s?.delete(id); if (s?.size === 0) salons.delete(r) },
    to: (r: string) => ({ emit: (ev: string, payload: unknown) => { envois.push({ salons: [r], ev, payload }) } }),
  }
  sockets.set(id, socket)
  registerVoiceHandlers(socket as never, server as never)
  const fire = async (ev: string, ...a: unknown[]) => { for (const fn of handlers.get(ev) ?? []) await fn(...a) }
  return {
    socket, recus, fire,
    async rejoindre(canal: string) {
      await fire('voice:join', canal)
      return recus.filter(r => r.ev === 'voice:init').at(-1)!.payload
    },
  }
}

beforeEach(() => { salons = new Map(); sockets = new Map(); envois = [] })

describe('photo initiale du vocal : l’état de chacun voyage avec', () => {
  it('un muet et un sourd, vus par quelqu’un qui arrive ensuite', async () => {
    const server = serveur()
    const canal = randomUUID()
    const muet = connecter(server, 'DrPixel'); await muet.rejoindre(canal)
    await muet.fire('voice:state', { channelId: canal, muted: true, deafened: false, sharing: false })
    const sourd = connecter(server, 'Elouan'); await sourd.rejoindre(canal)
    await sourd.fire('voice:state', { channelId: canal, muted: true, deafened: true, sharing: false })
    const ouvert = connecter(server, 'Bastien'); await ouvert.rejoindre(canal)

    // Kev arrive après coup : il n'a que la photo initiale.
    const recus: any[] = []
    await sendVoiceSnapshot({ emit: (ev: string, p: unknown) => recus.push({ ev, p }) } as never, server as never)
    const photo = recus.find(r => r.ev === 'voice:channel_update' && r.p.channelId === canal)!.p
    const de = (u: string) => photo.members.find((m: any) => m.username === u)
    expect(de('DrPixel')).toMatchObject({ muted: true, deafened: false, sharing: false })
    expect(de('Elouan')).toMatchObject({ muted: true, deafened: true })
    expect(de('Bastien')).toMatchObject({ muted: false, deafened: false, sharing: false })
  })

  it('la photo et la rediffusion donnent exactement la même ligne', async () => {
    const server = serveur()
    const canal = randomUUID()
    const a = connecter(server, 'DrPixel'); await a.rejoindre(canal)
    await a.fire('voice:state', { channelId: canal, muted: true, deafened: false, sharing: true })
    const diffusee = envois.filter(e => e.ev === 'voice:channel_update').at(-1)!.payload.members[0]
    const recus: any[] = []
    await sendVoiceSnapshot({ emit: (ev: string, p: unknown) => recus.push({ ev, p }) } as never, server as never)
    expect(recus.find(r => r.ev === 'voice:channel_update')!.p.members[0]).toEqual(diffusee)
  })
})
