/**
 * La porte des rapports de bug : ouverte ou fermée, et le compteur du menu.
 * À part de routes/bugReports.ts pour que routes/admin.ts (GET /admin/me) le
 * lise sans import circulaire.
 */
import { db } from '../config/database'

/** Ouverte seulement avec BUG_REPORTS_ENABLED=true ET une clé d'au moins 16 signes. */
export function bugReportsEnabled(): boolean {
  return process.env.BUG_REPORTS_ENABLED === 'true' && (process.env.BUG_REPORTS_KEY ?? '').length >= 16
}

/** Le compteur du menu de l'administration : null quand la porte est fermée. */
export async function newBugReportsCount(): Promise<number | null> {
  if (!bugReportsEnabled()) return null
  const { rows } = await db.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM bug_reports WHERE status = 'new'`)
    .catch(() => ({ rows: [{ n: 0 }] }))
  return rows[0]?.n ?? 0
}
