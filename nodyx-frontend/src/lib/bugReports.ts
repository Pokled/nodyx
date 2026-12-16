// Rapports de bug d'un jeu : ce que la page d'administration calcule pour
// l'affichage. Fonctions pures, testées dans bugReports.test.ts.

export const BUG_CATEGORIES = ['crash', 'graphics', 'sound', 'performance', 'gameplay', 'text', 'other'] as const
export const BUG_STATUSES = ['new', 'seen', 'fixed', 'duplicate'] as const
export type BugCategory = typeof BUG_CATEGORIES[number]
export type BugStatus = typeof BUG_STATUSES[number]

export type BugGame = Partial<Record<
	'build' | 'scene' | 'hero' | 'mode' | 'place' | 'hp' | 'contract' | 'position', string
>> & Partial<Record<
	'playtime_s' | 'wave' | 'players' | 'ping_ms' | 'level' | 'enemies' | 'fps' | 'fps_low' | 'seed' | 'uptime_s' | 'mem_mb', number
>>

/** Une ligne du journal : une erreur, un avertissement, ou rien de spécial. */
export function logLineKind(line: string): 'err' | 'warn' | '' {
	if (/exception|error|erreur|fatal|crash|assert(ion)? failed|stack ?trace/i.test(line)) return 'err'
	if (/^\s+at /.test(line)) return 'err'
	if (/warn|avertissement/i.test(line)) return 'warn'
	return ''
}

export type Units = { h: string; min: string; s: string; mb: string; gb: string }

/** 4 → « 4 s », 1843 → « 30 min 43 s », 7300 → « 2 h 01 min » (unités traduites par l'appelant). */
export function formatDuration(seconds: number | undefined | null, u: Units): string {
	if (!seconds || seconds <= 0) return ''
	const s = Math.floor(seconds)
	const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
	if (h > 0) return `${h} ${u.h} ${String(m).padStart(2, '0')} ${u.min}`
	if (m > 0) return `${m} ${u.min}${r ? ` ${r} ${u.s}` : ''}`
	return `${r} ${u.s}`
}

/** Mégaoctets en texte : 1602 → « 1,6 Go », 512 → « 512 Mo ». */
export function formatMb(mb: number | undefined | null, locale: string, u: Units): string {
	if (!mb || mb <= 0) return ''
	if (mb < 1024) return `${mb} ${u.mb}`
	const g = mb / 1024
	return `${g.toLocaleString(locale, { maximumFractionDigits: g < 10 ? 1 : 0 })} ${u.gb}`
}

/** Une image par seconde sous 20 : la saccade se voit. */
export function fpsIsBad(fps: number | undefined | null): boolean {
	return typeof fps === 'number' && fps > 0 && fps < 20
}

/** Le lieu lisible si le jeu l'envoie, sinon la scène technique. */
export function placeOf(game: BugGame): string {
	return game.place || game.scene || ''
}

/** Les champs de la partie qui ont une valeur, dans l'ordre de lecture. */
export function filled<T extends Record<string, unknown>>(rows: Array<[string, T[keyof T] | string | number | undefined | null]>): Array<[string, string]> {
	return rows
		.filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== 0)
		.map(([k, v]) => [k, String(v)])
}

/** Le rapport en texte, pour le coller dans un ticket ou un message à l'équipe. */
export function reportAsText(
	r: { code: string; title: string; description: string; steps?: string | null; game_version: string; log?: string | null },
	sections: Array<[string, Array<[string, string]>]>,
	labels: { description: string; steps: string; log: string },
): string {
	const out: string[] = [`${r.code} : ${r.title}`, '', `${labels.description}`, r.description]
	if (r.steps) out.push('', labels.steps, r.steps)
	for (const [title, rows] of sections) {
		if (!rows.length) continue
		out.push('', title)
		for (const [k, v] of rows) out.push(`  ${k} : ${v}`)
	}
	if (r.log) out.push('', labels.log, r.log)
	return out.join('\n')
}
