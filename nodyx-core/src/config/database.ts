import * as dotenv from 'dotenv'
import { Pool } from 'pg'
import Redis from 'ioredis'

dotenv.config()

export const db = new Pool({
  host:     process.env.DB_HOST,
  port:     Number(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME,
  user:     process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  max:                    20,    // default 10 — raised for parallel admin + layout queries
  idleTimeoutMillis:   30000,
  connectionTimeoutMillis: 5000, // fail fast instead of blocking indefinitely
  // DB_SSL=true active le TLS pour les connexions PostgreSQL distantes (ex: managed DB)
  ...(process.env.DB_SSL === 'true' ? { ssl: { rejectUnauthorized: true } } : {}),
})

// Quand PostgreSQL redémarre, chaque connexion perdue émet une erreur. Sans écoute, Node
// s'arrête : le 03/12 une mise à jour d'Ubuntu a ainsi fait tomber tous les cœurs.
// Le pool jette les connexions perdues et en rouvre. Une connexion PRÊTÉE (db.connect(),
// transaction) n'est plus écoutée par le pool : on écoute donc chaque connexion, pour tous
// les appelants. Une requête en cours échoue toujours chez son appelant, sans être rejouée.
let dernierMot = -Infinity
export function connexionPerdue(err: Error & { code?: string }): void {
  const maintenant = performance.now()
  if (maintenant - dernierMot < 5000) return // une ligne par coupure, pas une par connexion
  dernierMot = maintenant
  console.error(`[db] connexion à PostgreSQL perdue (${err.code ?? err.message})`)
}
db.on('connect', (client) => { client.on('error', connexionPerdue) })
db.on('error', connexionPerdue)

export const redis = new Redis({
  host: process.env.REDIS_HOST || 'localhost',
  port: Number(process.env.REDIS_PORT) || 6379,
  password: process.env.REDIS_PASSWORD || undefined,
  // Isolation multi-instance : chaque instance a son préfixe (ex 'sleemstudio:').
  // Sans ça, plusieurs instances sur le même Redis partagent sessions + cache.
  keyPrefix: process.env.REDIS_KEY_PREFIX || 'nodyx:',
})
