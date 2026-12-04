import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import http from 'http'
import type { AddressInfo } from 'net'

// L'aperçu de lien du fil : le serveur visite lui-même l'adresse qu'un membre
// publie. De VRAIS serveurs écoutent ici en interne (IPv4 et IPv6) : ils ne
// doivent recevoir aucune visite, quelle que soit la façon d'écrire l'adresse.

import { fetchLinkPreview } from '../services/linkPreview'

const PAGE = '<html><head><title>SECRET interne</title></head></html>'
let v4: http.Server, v6: http.Server
let p4 = 0, p6 = 0, hits = 0
const serve = (host: string) => new Promise<http.Server>(r => {
  const s = http.createServer((_q, res) => { hits++; res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE) })
  s.listen(0, host, () => r(s))
})
beforeAll(async () => {
  v4 = await serve('127.0.0.1'); p4 = (v4.address() as AddressInfo).port
  v6 = await serve('::1');       p6 = (v6.address() as AddressInfo).port
})
afterAll(async () => { await new Promise(r => v4.close(r)); await new Promise(r => v6.close(r)) })
beforeEach(() => { hits = 0 })

describe('aperçu de lien : jamais d\'adresse interne', () => {
  it.each([
    () => `http://127.0.0.1:${p4}/`,
    () => `http://localhost:${p4}/`,
    () => `http://2130706433:${p4}/`,               // 127.0.0.1 en décimal
    () => `http://[::ffff:127.0.0.1]:${p4}/`,       // IPv4 emballée dans IPv6
    () => `http://[::ffff:7f00:1]:${p4}/`,
    () => `http://[::1]:${p6}/`,                    // IPv6 locale
    () => `http://[0:0:0:0:0:0:0:1]:${p6}/`,
  ])('%#', async (url) => {
    expect(await fetchLinkPreview(url())).toBeNull()
    expect(hits).toBe(0)
  })
})
