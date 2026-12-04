// Robustesse des actions en direct : une action qui échoue est annulée et notée au journal.
//
// protectSocket() passe AVANT tout `socket.on`, une fois par connexion : chaque gestionnaire
// posé ensuite est couvert. Un gestionnaire doit RENDRE sa promesse (pas de `void`).
import type { Socket } from 'socket.io'

const LOG_EVERY_MS = 10_000
const lastLog = new Map<string, number>() // clés = noms écrits dans le code, jamais ceux du client

/** Une ligne au plus par action et par 10 s : un envoi en boucle ne remplit pas le disque. */
export function reportSocketError(event: string, err: unknown): void {
  try {
    const now = performance.now()
    if (now - (lastLog.get(event) ?? -Infinity) < LOG_EVERY_MS) return
    lastLog.set(event, now)
    const e = err instanceof Error ? err : new Error('valeur inattendue')
    const where = /\n\s+at (.+)/.exec(e.stack ?? '')?.[1] ?? ''
    const text = `${(e as { code?: string }).code ?? ''} ${e.message}`.replace(/\s+/g, ' ').trim().slice(0, 200)
    console.error(`[socket] action « ${event} » annulée : ${text} (${where})`)
  } catch { /* le journal ne doit pas devenir lui-même la panne */ }
}

type Handler = (...args: any[]) => unknown

/** Le gestionnaire, qui n'envoie plus jamais d'erreur à l'extérieur. */
export function guarded(event: string, handler: Handler): Handler {
  return function (this: unknown, ...args: any[]) {
    try {
      const r = handler.apply(this, args) as { then?: unknown } | undefined
      if (r && typeof r.then === 'function') {
        return Promise.resolve(r).catch((err) => reportSocketError(event, err))
      }
      return r
    } catch (err) {
      reportSocketError(event, err)
    }
  }
}

export function protectSocket(socket: Socket): void {
  const on = socket.on.bind(socket) as (event: string, handler: Handler) => Socket
  socket.on = ((event: string, handler: Handler) => on(event, guarded(event, handler))) as unknown as Socket['on']
}
