/**
 * Даты для финансов: «сегодня» по Ташкенту и расписание повторяющихся расходов.
 * Все даты расписания — строки `YYYY-MM-DD` (тип `date` в Strapi), без времени и часовых поясов.
 */

/** Ташкент — UTC+5 без перехода на летнее время. */
export const TASHKENT_OFFSET_MIN = 5 * 60

export type Frequency = 'daily' | 'weekly' | 'monthly' | 'yearly'

export type Schedule = {
    frequency: Frequency
    interval: number
    startsOn: string
    endsOn?: string | null
}

/** Сегодняшняя дата по Ташкенту, `YYYY-MM-DD`. */
export function tashkentToday(now: Date = new Date()): string {
    return new Date(now.getTime() + TASHKENT_OFFSET_MIN * 60_000).toISOString().slice(0, 10)
}

/** Полдень по Ташкенту в этот день — как момент для `spentAt` автоматически созданного расхода. */
export function tashkentNoon(date: string): Date {
    return new Date(`${date}T12:00:00+05:00`)
}

/** Нормализовать дату (строка ISO / Date) в `YYYY-MM-DD`. */
export function toDateStr(v: string | Date | null | undefined): string | null {
    if (!v) return null
    if (v instanceof Date) return v.toISOString().slice(0, 10)
    const m = String(v).match(/^(\d{4}-\d{2}-\d{2})/)
    return m ? m[1] : null
}

function parts(d: string): [number, number, number] {
    const [y, m, day] = d.split('-').map(Number)
    return [y, m, day]
}

function fmt(y: number, m: number, d: number): string {
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function daysInMonth(y: number, m: number): number {
    return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

function addDays(d: string, n: number): string {
    const [y, m, day] = parts(d)
    return new Date(Date.UTC(y, m - 1, day + n)).toISOString().slice(0, 10)
}

function diffDays(a: string, b: string): number {
    const [ya, ma, da] = parts(a)
    const [yb, mb, db] = parts(b)
    return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86_400_000)
}

/** k-е повторение (k = 0 — сама дата начала). Для месяцев/лет день берётся из даты начала
 *  и прижимается к концу короткого месяца: 31 янв → 28/29 фев → 31 мар. */
export function occurrence(s: Schedule, k: number): string {
    const step = Math.max(1, Math.floor(Number(s.interval) || 1))
    const [y, m, d] = parts(s.startsOn)
    switch (s.frequency) {
        case 'daily':  return addDays(s.startsOn, k * step)
        case 'weekly': return addDays(s.startsOn, k * step * 7)
        case 'monthly': {
            const total = (m - 1) + k * step
            const ny = y + Math.floor(total / 12)
            const nm = (total % 12) + 1
            return fmt(ny, nm, Math.min(d, daysInMonth(ny, nm)))
        }
        case 'yearly': {
            const ny = y + k * step
            return fmt(ny, m, Math.min(d, daysInMonth(ny, m)))
        }
    }
}

/** Первое повторение в дату `from` или позже; null — если оно позже `endsOn`. */
export function firstOnOrAfter(s: Schedule, from: string): string | null {
    const step = Math.max(1, Math.floor(Number(s.interval) || 1))
    let k = 0
    if (from > s.startsOn) {
        // Оценка снизу, чтобы не перебирать с нуля, затем добираем вперёд.
        const days = diffDays(s.startsOn, from)
        const unitDays = s.frequency === 'daily' ? 1 : s.frequency === 'weekly' ? 7 : s.frequency === 'monthly' ? 31 : 366
        k = Math.max(0, Math.floor(days / (unitDays * step)) - 1)
    }
    for (let guard = 0; guard < 100_000; guard++, k++) {
        const d = occurrence(s, k)
        if (d >= from) {
            if (s.endsOn && d > s.endsOn) return null
            return d
        }
    }
    return null
}

/** Следующее повторение строго после даты `after`. */
export function nextAfter(s: Schedule, after: string): string | null {
    return firstOnOrAfter(s, addDays(after, 1))
}

/** Ближайшие `count` дат начиная с `from` — для предпросмотра в админке. */
export function upcoming(s: Schedule, from: string, count: number): string[] {
    const out: string[] = []
    let d = firstOnOrAfter(s, from)
    while (d && out.length < count) {
        out.push(d)
        d = nextAfter(s, d)
    }
    return out
}
