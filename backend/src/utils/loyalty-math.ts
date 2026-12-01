/**
 * Чистые функции программы лояльности: кешбэк, лимит списания, день рождения,
 * ритм заказов клиента для напоминаний. Покрыты tests/loyalty.test.ts.
 */

const DAY = 86_400_000

/** Начисление: процент от суммы заказа (после списанных баллов и скидки «от друга»), вниз до целого. */
export function earnAmount(total: number, percent: number): number {
    if (!(total > 0) || !(percent > 0)) return 0
    return Math.floor((total * percent) / 100)
}

/** Сколько баллов можно списать: не больше баланса и не больше `maxPercent` суммы заказа. */
export function maxSpendable(total: number, balance: number, maxPercent: number): number {
    if (!(total > 0) || !(balance > 0) || !(maxPercent > 0)) return 0
    return Math.max(0, Math.min(Math.floor(balance), Math.floor((total * Math.min(100, maxPercent)) / 100)))
}

/** Ближайший день рождения начиная с `today` (обе даты — YYYY-MM-DD). 29 февраля в невисокосный год → 28-е. */
export function nextBirthday(birthDate: string, today: string): { date: string; daysUntil: number; year: number } | null {
    const m = String(birthDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/)
    if (!m) return null
    const month = Number(m[2]); const day = Number(m[3])
    const [ty, tm, td] = today.split('-').map(Number)
    const todayUtc = Date.UTC(ty, tm - 1, td)
    for (const year of [ty, ty + 1]) {
        const dim = new Date(Date.UTC(year, month, 0)).getUTCDate()
        const t = Date.UTC(year, month - 1, Math.min(day, dim))
        if (t >= todayUtc) {
            return { date: new Date(t).toISOString().slice(0, 10), daysUntil: Math.round((t - todayUtc) / DAY), year }
        }
    }
    return null
}

export function median(xs: number[]): number {
    if (!xs.length) return 0
    const s = [...xs].sort((a, b) => a - b)
    const mid = Math.floor(s.length / 2)
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

export type ReminderOrder = { createdAt: string | Date; status: string }

/**
 * Пора ли напомнить «супы заканчиваются».
 * Ритм — медиана интервалов между выполненными заказами (последние до 6). Напоминаем,
 * когда с последнего заказа прошло не меньше ритма минус день, но не раньше чем через 3 дня;
 * не чаще одного раза за «цикл» (после последнего заказа) и не при активном заказе.
 */
export function reminderDue(input: {
    orders: ReminderOrder[]
    now: Date
    lastReminderAt?: string | Date | null
    minOrders: number
}): { due: boolean; cycleDays: number; daysSince: number; reason: string } {
    const done = input.orders
        .filter((o) => o.status === 'done')
        .map((o) => new Date(o.createdAt).getTime())
        .sort((a, b) => a - b)
    const active = input.orders.some((o) => ['new', 'accepted', 'in_progress'].includes(o.status))
    const none = (reason: string, cycleDays = 0, daysSince = 0) => ({ due: false, cycleDays, daysSince, reason })
    if (done.length < Math.max(2, input.minOrders)) return none('мало заказов')
    const recent = done.slice(-7)
    const gaps: number[] = []
    for (let i = 1; i < recent.length; i++) gaps.push((recent[i] - recent[i - 1]) / DAY)
    const cycleDays = Math.round(median(gaps.filter((g) => g >= 1)) || 0)
    const last = done[done.length - 1]
    const daysSince = Math.floor((input.now.getTime() - last) / DAY)
    if (!cycleDays) return none('нет ритма', cycleDays, daysSince)
    if (active) return none('есть активный заказ', cycleDays, daysSince)
    if (input.lastReminderAt && new Date(input.lastReminderAt).getTime() > last) {
        return none('уже напоминали в этом цикле', cycleDays, daysSince)
    }
    // Слишком давно (втрое дольше ритма) — клиент, вероятно, ушёл; навязываться не будем.
    if (daysSince > cycleDays * 3 + 7) return none('давно не заказывал', cycleDays, daysSince)
    const threshold = Math.max(3, cycleDays - 1)
    return daysSince >= threshold
        ? { due: true, cycleDays, daysSince, reason: 'пора' }
        : none('рано', cycleDays, daysSince)
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** Реферальный код: 6 символов без похожих (0/O, 1/I). */
export function makeReferralCode(rand: () => number = Math.random): string {
    let s = ''
    for (let i = 0; i < 6; i++) s += CODE_ALPHABET[Math.floor(rand() * CODE_ALPHABET.length)]
    return s
}

export function normalizeReferralCode(v: unknown): string | null {
    const s = String(v ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
    return s.length >= 4 && s.length <= 12 ? s : null
}

/**
 * Остаток подарочных баллов к сгоранию. Подарочные баллы тратятся первыми,
 * поэтому сгорает подарок минус всё потраченное после его начисления (и не больше текущего баланса).
 */
export function giftRemainder(gift: number, spentSinceGrant: number, balance: number): number {
    return Math.max(0, Math.min(gift - Math.max(0, spentSinceGrant), balance))
}
