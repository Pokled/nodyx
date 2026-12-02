/**
 * Une origine refusée : 403 (un refus), pas 500 (une panne), et la requête n'est PAS exécutée.
 * Le refus par une erreur est une protection (pas d'action d'un site étranger avec les cookies
 * d'un membre) : la correction change le statut, jamais l'arrêt.
 */
import { describe, it, expect } from 'vitest'
import Fastify from 'fastify'
import fastifyCors from '@fastify/cors'
import { corsRefused } from '../utils/corsRefused'

const APP = 'https://instance.example'

async function app() {
  let executions = 0
  const a = Fastify({ logger: false })
  await a.register(fastifyCors, {
    credentials: true,
    origin: (origin: string | undefined, cb: (e: Error | null, ok: boolean) => void) =>
      !origin || origin === APP ? cb(null, true) : cb(corsRefused(), false),
  })
  a.post('/api/v1/action', async () => { executions++; return { ok: true } })
  await a.ready()
  return { a, executions: () => executions }
}

describe('CORS : origine refusée', () => {
  it('répond 403 avec un code stable, pas 500', async () => {
    const { a } = await app()
    const res = await a.inject({ method: 'POST', url: '/api/v1/action', headers: { origin: 'https://evil.example' } })
    expect(res.statusCode).toBe(403)
    expect(res.json().code).toBe('CORS_ORIGIN_REFUSED')
  })

  it('la requête refusée n\'est jamais exécutée', async () => {
    const { a, executions } = await app()
    await a.inject({ method: 'POST', url: '/api/v1/action', headers: { origin: 'https://evil.example' } })
    expect(executions()).toBe(0)
  })

  it('l\'origine de l\'instance et les appels sans origine (SSR, curl) passent', async () => {
    const { a, executions } = await app()
    expect((await a.inject({ method: 'POST', url: '/api/v1/action', headers: { origin: APP } })).statusCode).toBe(200)
    expect((await a.inject({ method: 'POST', url: '/api/v1/action' })).statusCode).toBe(200)
    expect(executions()).toBe(2)
  })
})
