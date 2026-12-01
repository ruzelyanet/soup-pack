/**
 * Финансы: расходы и их категории, повторяющиеся расходы (шаблоны с расписанием),
 * касса наличных по сотрудникам и отчёт о прибыли.
 *
 * Касса сотрудника = наличные оплаты, которые он принял − наличные возвраты − расходы,
 * которые он оплатил наличными + переданное ему − переданное им − изъятия + внесения.
 */

import type { Core } from '@strapi/strapi'
import { errors } from '@strapi/utils'
import {
    firstOnOrAfter, nextAfter, tashkentNoon, tashkentToday, toDateStr, upcoming,
    type Frequency, type Schedule,
} from '../../../utils/finance-dates'

const { ApplicationError } = errors

const EXPENSE = 'api::expense.expense' as const
const CATEGORY = 'api::expense-category.expense-category' as const
const RECURRING = 'api::recurring-expense.recurring-expense' as const
const MOVEMENT = 'api::cash-movement.cash-movement' as const
const TX = 'api::transaction.transaction' as const
const ORDER = 'api::order.order' as const
const EMPLOYEE = 'api::employee.employee' as const

type Role = 'manager' | 'duty' | 'courier'
type Employee = { id: number; role: Role }
type Method = 'cash' | 'card' | 'click' | 'payme' | 'transfer'
const METHODS: Method[] = ['cash', 'card', 'click', 'payme', 'transfer']
const FREQUENCIES: Frequency[] = ['daily', 'weekly', 'monthly', 'yearly']

/** Сколько пропущенных дат догоняем за один проход (если сервер долго был выключен). */
const MAX_CATCH_UP = 60

export const DEFAULT_CATEGORIES: Array<{ name: string; kind: 'operating' | 'purchase'; color: string }> = [
    { name: 'Закуп продуктов',  kind: 'purchase',  color: '#7a8b3a' },
    { name: 'Упаковка',         kind: 'purchase',  color: '#a3b35c' },
    { name: 'Зарплата',         kind: 'operating', color: '#2f4858' },
    { name: 'Доставка',         kind: 'operating', color: '#e07a2f' },
    { name: 'Аренда',           kind: 'operating', color: '#8e5a9e' },
    { name: 'Коммунальные',     kind: 'operating', color: '#3c8dbc' },
    { name: 'Реклама',          kind: 'operating', color: '#d6453d' },
    { name: 'Сервер и сервисы', kind: 'operating', color: '#5b6770' },
    { name: 'Прочее',           kind: 'operating', color: '#9aa3a8' },
]

// ─────────── Чистые функции (покрыты тестами) ───────────

export type CashRow = {
    received: number; refunds: number; expenses: number
    handoverIn: number; handoverOut: number; withdrawals: number; deposits: number
    balance: number
}

function emptyCash(): CashRow {
    return { received: 0, refunds: 0, expenses: 0, handoverIn: 0, handoverOut: 0, withdrawals: 0, deposits: 0, balance: 0 }
}

const rid = (v: any): number | null => {
    if (v == null) return null
    if (typeof v === 'object') return v.id != null ? Number(v.id) : null
    return Number(v) || null
}

/** Остатки наличных по сотрудникам. Учитываются только проведённые (completed) записи. */
export function computeCashBalances(input: { txns: any[]; expenses: any[]; movements: any[] }): Map<number, CashRow> {
    const acc = new Map<number, CashRow>()
    const row = (id: number) => { if (!acc.has(id)) acc.set(id, emptyCash()); return acc.get(id)! }
    for (const t of input.txns) {
        if (t.status !== 'completed' || t.method !== 'cash') continue
        const id = rid(t.receivedBy); if (!id) continue
        const amt = Number(t.amount || 0)
        if (t.kind === 'payment') row(id).received += amt
        else if (t.kind === 'refund') row(id).refunds += amt
    }
    for (const e of input.expenses) {
        if (e.status !== 'completed' || e.method !== 'cash') continue
        const id = rid(e.paidBy); if (!id) continue
        row(id).expenses += Number(e.amount || 0)
    }
    for (const m of input.movements) {
        if (m.status !== 'completed') continue
        const amt = Number(m.amount || 0)
        const from = rid(m.fromEmployee)
        const to = rid(m.toEmployee)
        if (m.kind === 'handover') {
            if (from) row(from).handoverOut += amt
            if (to) row(to).handoverIn += amt
        } else if (m.kind === 'withdrawal') {
            if (from) row(from).withdrawals += amt
        } else if (m.kind === 'deposit') {
            if (to) row(to).deposits += amt
        }
    }
    for (const r of acc.values()) {
        r.balance = r.received - r.refunds - r.expenses + r.handoverIn - r.handoverOut - r.withdrawals + r.deposits
    }
    return acc
}

/** Даты, по которым шаблон должен создать расходы к дню `today` (включительно). */
export function dueDates(
    tpl: Schedule & { nextRunOn?: string | null; active?: boolean },
    today: string,
): { dates: string[]; next: string | null } {
    if (tpl.active === false) return { dates: [], next: toDateStr(tpl.nextRunOn) }
    let d = toDateStr(tpl.nextRunOn) ?? firstOnOrAfter(tpl, tpl.startsOn)
    const dates: string[] = []
    while (d && d <= today && dates.length < MAX_CATCH_UP) {
        if (tpl.endsOn && d > tpl.endsOn) { d = null; break }
        dates.push(d)
        d = nextAfter(tpl, d)
    }
    return { dates, next: d }
}

// ─────────── Вспомогательное ───────────

async function nextCode(strapi: any, uid: string, prefix: string): Promise<string> {
    const last = await strapi.db.query(uid).findMany({ orderBy: { id: 'desc' as const }, limit: 1, select: ['id'] })
    return prefix + String((last[0]?.id ?? 0) + 1).padStart(6, '0')
}

function positiveAmount(v: any): number {
    const n = Math.round(Number(v))
    if (!isFinite(n) || n <= 0) throw new ApplicationError('amount must be positive')
    return n
}

function method(v: any): Method {
    if (!METHODS.includes(v)) throw new ApplicationError('invalid method')
    return v
}

function dateRange(q: { from?: string; to?: string }, field: string) {
    if (!q.from && !q.to) return {}
    const r: any = {}
    if (q.from) r.$gte = new Date(q.from)
    if (q.to) r.$lte = new Date(q.to)
    return { [field]: r }
}

function scheduleOf(r: any): Schedule {
    return {
        frequency: r.frequency,
        interval: Number(r.interval || 1),
        startsOn: toDateStr(r.startsOn)!,
        endsOn: toDateStr(r.endsOn),
    }
}

function text(v: any, max: number): string | null {
    if (v == null) return null
    const s = String(v).trim()
    return s ? s.slice(0, max) : null
}

const EXPENSE_POPULATE = {
    category: true,
    paidBy: { select: ['id', 'fullName', 'role'] },
    createdByEmployee: { select: ['id', 'fullName'] },
    cancelledBy: { select: ['id', 'fullName'] },
    order: { select: ['id', 'code'] },
    recurringExpense: { select: ['id', 'name'] },
    receipt: true,
} as any

export default ({ strapi }: { strapi: Core.Strapi }) => ({
    computeCashBalances,
    dueDates,

    // ─────────── Категории ───────────

    async ensureDefaultCategories() {
        const count = await strapi.db.query(CATEGORY).count({})
        if (count > 0) return
        let sort = 0
        for (const c of DEFAULT_CATEGORIES) {
            await strapi.db.query(CATEGORY).create({ data: { ...c, sort: (sort += 10), active: true, publishedAt: new Date() } })
        }
        strapi.log.info('[finance] созданы категории расходов по умолчанию')
    },

    async listCategories() {
        const [rows, used] = await Promise.all([
            strapi.db.query(CATEGORY).findMany({ orderBy: [{ sort: 'asc' }, { id: 'asc' }] as any, limit: 1000 }),
            strapi.db.query(EXPENSE).findMany({ select: ['id'], populate: { category: { select: ['id'] } } as any, limit: 100000 }),
        ])
        const usage = new Map<number, number>()
        for (const e of used as any[]) if (e.category?.id) usage.set(e.category.id, (usage.get(e.category.id) || 0) + 1)
        return rows.map((r: any) => ({ ...r, usedIn: usage.get(r.id) || 0 }))
    },

    async saveCategory(id: number | null, input: any) {
        const name = String(input?.name || '').trim()
        if (!name) throw new ApplicationError('name required')
        const data = {
            name: name.slice(0, 120),
            kind: input?.kind === 'purchase' ? 'purchase' : 'operating',
            color: text(input?.color, 20),
            sort: Math.round(Number(input?.sort) || 0),
            active: input?.active !== false,
        }
        if (id) {
            const row = await strapi.db.query(CATEGORY).update({ where: { id }, data })
            if (!row) throw new ApplicationError('category not found')
            return row
        }
        return strapi.db.query(CATEGORY).create({ data: { ...data, publishedAt: new Date() } })
    },

    /** Удалить можно только неиспользуемую категорию; используемую — скрыть (active=false). */
    async deleteCategory(id: number) {
        const used = await strapi.db.query(EXPENSE).count({ where: { category: { id } } as any })
        const usedTpl = await strapi.db.query(RECURRING).count({ where: { category: { id } } as any })
        if (used || usedTpl) throw new ApplicationError('CATEGORY_IN_USE')
        await strapi.db.query(CATEGORY).delete({ where: { id } })
        return { ok: true }
    },

    // ─────────── Расходы ───────────

    async listExpenses(q: any, employee: Employee) {
        const where: Record<string, any> = { ...dateRange(q, 'spentAt') }
        if (q.method) where.method = q.method
        if (q.status) where.status = q.status
        if (q.categoryId) where.category = { id: Number(q.categoryId) }
        if (q.paidById) where.paidBy = { id: Number(q.paidById) }
        if (q.recurringId) where.recurringExpense = { id: Number(q.recurringId) }
        if (q.q) {
            const s = String(q.q).trim()
            where.$or = [{ code: { $containsi: s } }, { supplier: { $containsi: s } }, { comment: { $containsi: s } }]
        }
        if (employee.role === 'courier') where.paidBy = { id: employee.id }

        const page = Math.max(1, Number(q.page) || 1)
        const pageSize = Math.min(100, Math.max(1, Number(q.pageSize) || 25))
        const [rows, total, all] = await Promise.all([
            strapi.db.query(EXPENSE).findMany({
                where, populate: EXPENSE_POPULATE,
                orderBy: [{ spentAt: 'desc' }, { id: 'desc' }] as any,
                limit: pageSize, offset: (page - 1) * pageSize,
            }),
            strapi.db.query(EXPENSE).count({ where }),
            // Итоги по тому же фильтру — только проведённые.
            strapi.db.query(EXPENSE).findMany({
                where: { ...where, status: 'completed' },
                select: ['amount', 'method'],
                populate: { category: { select: ['id', 'name', 'color', 'kind'] } } as any,
                limit: 100000,
            }),
        ])
        const byCategory = new Map<string, { id: number | null; name: string; color: string | null; kind: string; total: number; count: number }>()
        let sum = 0
        for (const e of all as any[]) {
            const amt = Number(e.amount || 0)
            sum += amt
            const key = String(e.category?.id ?? 'none')
            const row = byCategory.get(key) ?? {
                id: e.category?.id ?? null, name: e.category?.name ?? 'Без категории',
                color: e.category?.color ?? null, kind: e.category?.kind ?? 'operating', total: 0, count: 0,
            }
            row.total += amt; row.count += 1
            byCategory.set(key, row)
        }
        return {
            data: rows,
            meta: {
                pagination: { page, pageSize, pageCount: Math.ceil(total / pageSize), total },
                summary: { total: sum, count: all.length, byCategory: [...byCategory.values()].sort((a, b) => b.total - a.total) },
            },
        }
    },

    async getExpense(id: number) {
        const row = await strapi.db.query(EXPENSE).findOne({ where: { id }, populate: EXPENSE_POPULATE })
        if (!row) throw new ApplicationError('expense not found')
        return row
    },

    /** Общая валидация полей расхода → данные для записи. */
    async expenseData(input: any, employee: Employee, opts: { creating: boolean }) {
        const amount = positiveAmount(input?.amount)
        const m = method(input?.method)
        const categoryId = Number(input?.categoryId) || null
        if (!categoryId) throw new ApplicationError('category required')
        const category = await strapi.db.query(CATEGORY).findOne({ where: { id: categoryId } })
        if (!category) throw new ApplicationError('category not found')
        if (opts.creating && category.active === false) throw new ApplicationError('CATEGORY_ARCHIVED')

        let paidById: number | null = input?.paidById != null ? Number(input.paidById) || null : null
        // Наличными — всегда из чьей-то кассы; по умолчанию из кассы того, кто вносит.
        if (m === 'cash' && !paidById) paidById = employee.id
        if (employee.role !== 'manager' && paidById && paidById !== employee.id) throw new ApplicationError('FORBIDDEN_ROLE')
        if (paidById) {
            const emp = await strapi.db.query(EMPLOYEE).findOne({ where: { id: paidById }, select: ['id'] })
            if (!emp) throw new ApplicationError('employee not found')
        }
        let orderId: number | null = null
        if (input?.orderCode) {
            const o = await strapi.db.query(ORDER).findOne({ where: { code: String(input.orderCode).trim() }, select: ['id'] })
            if (!o) throw new ApplicationError('ORDER_NOT_FOUND')
            orderId = o.id
        }
        const spentAt = input?.spentAt ? new Date(input.spentAt) : new Date()
        if (isNaN(spentAt.getTime())) throw new ApplicationError('invalid date')
        return {
            amount,
            method: m,
            category: categoryId,
            paidBy: paidById,
            order: orderId,
            spentAt,
            supplier: text(input?.supplier, 200),
            comment: text(input?.comment, 4000),
            receipt: input?.receiptId ? Number(input.receiptId) : null,
        }
    },

    async createExpense(input: any, employee: Employee) {
        if (employee.role === 'courier') throw new ApplicationError('FORBIDDEN_ROLE')
        if (input?.idempotencyKey) {
            const existing = await strapi.db.query(EXPENSE).findOne({ where: { idempotencyKey: String(input.idempotencyKey) } })
            if (existing) return existing
        }
        const data = await this.expenseData(input, employee, { creating: true })
        const code = await nextCode(strapi, EXPENSE, 'EX-')
        const row = await strapi.db.query(EXPENSE).create({
            data: {
                ...data, code, status: 'completed',
                idempotencyKey: input?.idempotencyKey ? String(input.idempotencyKey) : null,
                createdByEmployee: employee.id, publishedAt: new Date(),
            },
        })
        return this.getExpense(row.id)
    },

    /** Исправление расхода — только главный. Отменённый не правится. */
    async updateExpense(id: number, input: any, employee: Employee) {
        if (employee.role !== 'manager') throw new ApplicationError('FORBIDDEN_ROLE')
        const before = await strapi.db.query(EXPENSE).findOne({ where: { id } })
        if (!before) throw new ApplicationError('expense not found')
        if (before.status === 'cancelled') throw new ApplicationError('ALREADY_CANCELLED')
        const data: any = await this.expenseData(input, employee, { creating: false })
        // Чек: не передан — не трогаем, null — убрать.
        if (input?.receiptId === undefined) delete data.receipt
        await strapi.db.query(EXPENSE).update({ where: { id }, data })
        return this.getExpense(id)
    },

    async cancelExpense(id: number, input: any, employee: Employee) {
        if (employee.role !== 'manager') throw new ApplicationError('FORBIDDEN_ROLE')
        const reason = String(input?.reason || '').trim()
        if (!reason) throw new ApplicationError('reason required')
        const row = await strapi.db.query(EXPENSE).findOne({ where: { id } })
        if (!row) throw new ApplicationError('expense not found')
        if (row.status === 'cancelled') throw new ApplicationError('ALREADY_CANCELLED')
        await strapi.db.query(EXPENSE).update({
            where: { id },
            data: { status: 'cancelled', cancelledAt: new Date(), cancelledBy: employee.id, cancelReason: reason.slice(0, 250) },
        })
        return this.getExpense(id)
    },

    // ─────────── Повторяющиеся расходы ───────────

    async listRecurring() {
        const today = tashkentToday()
        const rows = await strapi.db.query(RECURRING).findMany({
            populate: { category: true, paidBy: { select: ['id', 'fullName'] } } as any,
            orderBy: [{ active: 'desc' }, { nextRunOn: 'asc' }, { id: 'asc' }] as any,
            limit: 1000,
        })
        const created = await strapi.db.query(EXPENSE).findMany({
            where: { status: 'completed', idempotencyKey: { $startsWith: 'rec:' } } as any,
            select: ['amount'],
            populate: { recurringExpense: { select: ['id'] } } as any,
            limit: 100000,
        })
        const stats = new Map<number, { count: number; total: number }>()
        for (const e of created as any[]) {
            const id = e.recurringExpense?.id; if (!id) continue
            const s = stats.get(id) ?? { count: 0, total: 0 }
            s.count += 1; s.total += Number(e.amount || 0)
            stats.set(id, s)
        }
        return rows.map((r: any) => {
            const s = scheduleOf(r)
            const next = toDateStr(r.nextRunOn)
            return {
                ...r,
                startsOn: s.startsOn,
                endsOn: s.endsOn,
                nextRunOn: next,
                lastRunOn: toDateStr(r.lastRunOn),
                upcoming: r.active && next ? upcoming(s, next < today ? today : next, 3) : [],
                createdCount: stats.get(r.id)?.count ?? 0,
                createdTotal: stats.get(r.id)?.total ?? 0,
            }
        })
    },

    async saveRecurring(id: number | null, input: any, employee: Employee) {
        if (employee.role !== 'manager') throw new ApplicationError('FORBIDDEN_ROLE')
        const name = String(input?.name || '').trim()
        if (!name) throw new ApplicationError('name required')
        const amount = positiveAmount(input?.amount)
        const m = method(input?.method)
        if (!FREQUENCIES.includes(input?.frequency)) throw new ApplicationError('invalid frequency')
        const interval = Math.max(1, Math.min(365, Math.floor(Number(input?.interval) || 1)))
        const startsOn = toDateStr(input?.startsOn)
        if (!startsOn) throw new ApplicationError('startsOn required')
        const endsOn = toDateStr(input?.endsOn)
        if (endsOn && endsOn < startsOn) throw new ApplicationError('endsOn before startsOn')
        const categoryId = Number(input?.categoryId) || null
        if (!categoryId) throw new ApplicationError('category required')
        const category = await strapi.db.query(CATEGORY).findOne({ where: { id: categoryId }, select: ['id'] })
        if (!category) throw new ApplicationError('category not found')
        const paidById = Number(input?.paidById) || null
        if (m === 'cash' && !paidById) throw new ApplicationError('PAID_BY_REQUIRED')

        const active = input?.active !== false
        const schedule: Schedule = { frequency: input.frequency, interval, startsOn, endsOn }
        const data: Record<string, any> = {
            name: name.slice(0, 200), amount, method: m,
            supplier: text(input?.supplier, 200),
            comment: text(input?.comment, 4000),
            frequency: schedule.frequency, interval, startsOn, endsOn: endsOn ?? null,
            category: categoryId, paidBy: paidById, active,
        }

        const today = tashkentToday()
        if (id) {
            const before = await strapi.db.query(RECURRING).findOne({ where: { id } })
            if (!before) throw new ApplicationError('recurring expense not found')
            const scheduleChanged = before.frequency !== schedule.frequency
                || Number(before.interval) !== interval
                || toDateStr(before.startsOn) !== startsOn
                || (toDateStr(before.endsOn) ?? null) !== (endsOn ?? null)
            if (scheduleChanged || (active && !before.active) || !before.nextRunOn) {
                // Пересчёт: не раньше сегодня и не раньше дня после последнего созданного.
                let from = startsOn > today ? startsOn : today
                const last = toDateStr(before.lastRunOn)
                if (last && last >= from) from = nextAfter({ ...schedule, endsOn: null }, last) ?? from
                data.nextRunOn = firstOnOrAfter(schedule, from)
            }
            await strapi.db.query(RECURRING).update({ where: { id }, data })
            await this.runDueFor(id, today)
            return id
        }
        // Новый шаблон: прошедшие даты задним числом не создаём.
        data.nextRunOn = firstOnOrAfter(schedule, startsOn > today ? startsOn : today)
        const row = await strapi.db.query(RECURRING).create({
            data: { ...data, createdByEmployee: employee.id, publishedAt: new Date() },
        })
        // Если первая дата — сегодня, расход появится сразу.
        await this.runDueFor(row.id, today)
        return row.id
    },

    /** Удаление шаблона. Уже созданные по нему расходы остаются. */
    async deleteRecurring(id: number, employee: Employee) {
        if (employee.role !== 'manager') throw new ApplicationError('FORBIDDEN_ROLE')
        await strapi.db.query(RECURRING).delete({ where: { id } })
        return { ok: true }
    },

    /** Создать расход по шаблону за дату `date` (идемпотентно по шаблону и дате). */
    async createFromTemplate(tpl: any, date: string, spentAt: Date, createdById: number | null) {
        const key = `rec:${tpl.id}:${date}`
        const existing = await strapi.db.query(EXPENSE).findOne({ where: { idempotencyKey: key }, select: ['id'] })
        if (existing) return null
        const code = await nextCode(strapi, EXPENSE, 'EX-')
        return strapi.db.query(EXPENSE).create({
            data: {
                code, amount: Number(tpl.amount), method: tpl.method, status: 'completed',
                spentAt, scheduledFor: date, idempotencyKey: key,
                supplier: tpl.supplier ?? null,
                comment: tpl.comment ? `${tpl.name}\n${tpl.comment}` : tpl.name,
                category: rid(tpl.category),
                paidBy: rid(tpl.paidBy),
                recurringExpense: tpl.id,
                createdByEmployee: createdById,
                publishedAt: new Date(),
            },
        })
    },

    async runDueFor(id: number, today: string) {
        const tpl = await strapi.db.query(RECURRING).findOne({
            where: { id }, populate: { category: true, paidBy: true, createdByEmployee: true } as any,
        })
        if (!tpl || !tpl.active) return 0
        const s = { ...scheduleOf(tpl), nextRunOn: toDateStr(tpl.nextRunOn), active: true }
        if (!s.nextRunOn) return 0
        const { dates, next } = dueDates(s, today)
        if (!dates.length) return 0
        let created = 0
        for (const d of dates) {
            if (await this.createFromTemplate(tpl, d, tashkentNoon(d), rid(tpl.createdByEmployee))) created++
        }
        await strapi.db.query(RECURRING).update({
            where: { id },
            data: {
                nextRunOn: next,
                lastRunOn: dates[dates.length - 1],
                // Расписание закончилось — выключаем шаблон.
                ...(next ? {} : { active: false }),
            },
        })
        return created
    },

    /** Планировщик: все активные шаблоны с наступившей датой. */
    async runDue(now: Date = new Date()) {
        const today = tashkentToday(now)
        const due = await strapi.db.query(RECURRING).findMany({
            where: { active: true, nextRunOn: { $lte: today } } as any,
            select: ['id'],
            limit: 1000,
        })
        let created = 0
        for (const t of due as any[]) {
            try { created += await this.runDueFor(t.id, today) }
            catch (e: any) { strapi.log.error(`[finance] recurring #${t.id}: ${e?.message || e}`) }
        }
        if (created) strapi.log.info(`[finance] создано повторяющихся расходов: ${created}`)
        return created
    },

    /** «Провести сейчас»: создать ближайший по расписанию расход сегодняшним числом и сдвинуть расписание. */
    async runNow(id: number, employee: Employee) {
        if (employee.role !== 'manager') throw new ApplicationError('FORBIDDEN_ROLE')
        const tpl = await strapi.db.query(RECURRING).findOne({
            where: { id }, populate: { category: true, paidBy: true } as any,
        })
        if (!tpl) throw new ApplicationError('recurring expense not found')
        const date = toDateStr(tpl.nextRunOn)
        if (!tpl.active || !date) throw new ApplicationError('NOTHING_SCHEDULED')
        const row = await this.createFromTemplate(tpl, date, new Date(), employee.id)
        const next = nextAfter(scheduleOf(tpl), date)
        await strapi.db.query(RECURRING).update({
            where: { id },
            data: { nextRunOn: next, lastRunOn: date, ...(next ? {} : { active: false }) },
        })
        return row ? this.getExpense(row.id) : null
    },

    /** Пропустить ближайшую дату без создания расхода. */
    async skipNext(id: number, employee: Employee) {
        if (employee.role !== 'manager') throw new ApplicationError('FORBIDDEN_ROLE')
        const tpl = await strapi.db.query(RECURRING).findOne({ where: { id } })
        if (!tpl) throw new ApplicationError('recurring expense not found')
        const date = toDateStr(tpl.nextRunOn)
        if (!tpl.active || !date) throw new ApplicationError('NOTHING_SCHEDULED')
        const next = nextAfter(scheduleOf(tpl), date)
        await strapi.db.query(RECURRING).update({ where: { id }, data: { nextRunOn: next, ...(next ? {} : { active: false }) } })
        return { nextRunOn: next }
    },

    // ─────────── Касса ───────────

    async cashSources(opts?: { to?: Date }) {
        const before = opts?.to ? { $lte: opts.to } : undefined
        const [txns, expenses, movements] = await Promise.all([
            strapi.db.query(TX).findMany({
                where: { method: 'cash', ...(before ? { paidAt: before } : {}) } as any,
                select: ['id', 'code', 'kind', 'method', 'amount', 'status', 'paidAt'],
                populate: { receivedBy: { select: ['id'] }, order: { select: ['id', 'code'] } } as any,
                limit: 200000,
            }),
            strapi.db.query(EXPENSE).findMany({
                where: { method: 'cash', ...(before ? { spentAt: before } : {}) } as any,
                select: ['id', 'code', 'method', 'amount', 'status', 'spentAt', 'supplier'],
                populate: { paidBy: { select: ['id'] }, category: { select: ['id', 'name'] } } as any,
                limit: 200000,
            }),
            strapi.db.query(MOVEMENT).findMany({
                where: before ? { movedAt: before } as any : {},
                populate: {
                    fromEmployee: { select: ['id', 'fullName'] },
                    toEmployee: { select: ['id', 'fullName'] },
                    createdByEmployee: { select: ['id', 'fullName'] },
                    cancelledBy: { select: ['id', 'fullName'] },
                } as any,
                limit: 200000,
            }),
        ])
        return { txns, expenses, movements }
    },

    async cashOverview() {
        const [src, employees] = await Promise.all([
            this.cashSources(),
            strapi.db.query(EMPLOYEE).findMany({ select: ['id', 'fullName', 'role', 'active'], orderBy: { fullName: 'asc' }, limit: 1000 }),
        ])
        const balances = computeCashBalances(src)
        const rows = (employees as any[])
            .map((e) => ({
                employee: { id: e.id, fullName: e.fullName, role: e.role, active: e.active !== false },
                ...(balances.get(e.id) ?? emptyCash()),
            }))
            .filter((r) => r.employee.active || r.balance !== 0)
            .sort((a, b) => b.balance - a.balance)
        const total = rows.reduce((s, r) => s + r.balance, 0)
        const recentMovements = [...(src.movements as any[])]
            .sort((a, b) => +new Date(b.movedAt) - +new Date(a.movedAt))
            .slice(0, 50)
        return { rows, total, recentMovements }
    },

    /** Движения наличных сотрудника за период с остатком на начало и остатком после каждой операции. */
    async cashLedger(employeeId: number, q: { from?: string; to?: string }) {
        const src = await this.cashSources(q.to ? { to: new Date(q.to) } : undefined)
        const from = q.from ? new Date(q.from) : null
        type Entry = { at: string; type: string; code: string; amount: number; title: string; status: string; ref: any }
        const entries: Entry[] = []
        for (const t of src.txns as any[]) {
            if (rid(t.receivedBy) !== employeeId) continue
            const pay = t.kind === 'payment'
            entries.push({
                at: t.paidAt, code: t.code, status: t.status,
                type: pay ? 'payment' : 'refund',
                amount: pay ? Number(t.amount) : -Number(t.amount),
                title: `${pay ? 'Оплата заказа' : 'Возврат по заказу'} ${t.order?.code || ''}`.trim(),
                ref: { orderId: t.order?.id ?? null },
            })
        }
        for (const e of src.expenses as any[]) {
            if (rid(e.paidBy) !== employeeId) continue
            entries.push({
                at: e.spentAt, code: e.code, status: e.status, type: 'expense',
                amount: -Number(e.amount),
                title: `Расход: ${e.category?.name || 'без категории'}${e.supplier ? ' · ' + e.supplier : ''}`,
                ref: { expenseId: e.id },
            })
        }
        for (const m of src.movements as any[]) {
            const fromId = rid(m.fromEmployee); const toId = rid(m.toEmployee)
            if (fromId !== employeeId && toId !== employeeId) continue
            let amount: number; let title: string
            if (m.kind === 'handover') {
                const incoming = toId === employeeId
                amount = incoming ? Number(m.amount) : -Number(m.amount)
                title = incoming ? `Получено от: ${m.fromEmployee?.fullName || '—'}` : `Передано: ${m.toEmployee?.fullName || '—'}`
            } else if (m.kind === 'withdrawal') {
                amount = -Number(m.amount); title = 'Изъятие из кассы'
            } else {
                amount = Number(m.amount); title = 'Внесение в кассу'
            }
            entries.push({ at: m.movedAt, code: m.code, status: m.status, type: m.kind, amount, title, ref: { movementId: m.id } })
        }
        entries.sort((a, b) => +new Date(a.at) - +new Date(b.at))
        let opening = 0
        for (const e of entries) if (from && new Date(e.at) < from && e.status === 'completed') opening += e.amount
        let running = opening
        const inPeriod: Array<Entry & { balance: number }> = []
        for (const e of entries) {
            if (from && new Date(e.at) < from) continue
            if (e.status === 'completed') running += e.amount
            inPeriod.push({ ...e, balance: running })
        }
        return { opening, closing: running, entries: inPeriod.reverse() }
    },

    async createMovement(input: any, employee: Employee) {
        if (employee.role === 'courier') throw new ApplicationError('FORBIDDEN_ROLE')
        const kind = input?.kind
        if (!['handover', 'withdrawal', 'deposit'].includes(kind)) throw new ApplicationError('invalid kind')
        const amount = positiveAmount(input?.amount)
        const fromId = kind === 'deposit' ? null : Number(input?.fromEmployeeId) || null
        const toId = kind === 'withdrawal' ? null : Number(input?.toEmployeeId) || null
        if (kind === 'handover') {
            if (!fromId || !toId) throw new ApplicationError('from and to required')
            if (fromId === toId) throw new ApplicationError('SAME_EMPLOYEE')
            if (employee.role !== 'manager' && fromId !== employee.id && toId !== employee.id) throw new ApplicationError('FORBIDDEN_ROLE')
        } else {
            if (employee.role !== 'manager') throw new ApplicationError('FORBIDDEN_ROLE')
            if (kind === 'withdrawal' && !fromId) throw new ApplicationError('from required')
            if (kind === 'deposit' && !toId) throw new ApplicationError('to required')
        }
        for (const id of [fromId, toId]) {
            if (!id) continue
            const e = await strapi.db.query(EMPLOYEE).findOne({ where: { id }, select: ['id'] })
            if (!e) throw new ApplicationError('employee not found')
        }
        const movedAt = input?.movedAt ? new Date(input.movedAt) : new Date()
        if (isNaN(movedAt.getTime())) throw new ApplicationError('invalid date')
        const code = await nextCode(strapi, MOVEMENT, 'CM-')
        return strapi.db.query(MOVEMENT).create({
            data: {
                code, kind, amount, status: 'completed', movedAt,
                comment: text(input?.comment, 2000),
                fromEmployee: fromId, toEmployee: toId,
                createdByEmployee: employee.id, publishedAt: new Date(),
            },
        })
    },

    async cancelMovement(id: number, input: any, employee: Employee) {
        if (employee.role !== 'manager') throw new ApplicationError('FORBIDDEN_ROLE')
        const reason = String(input?.reason || '').trim()
        if (!reason) throw new ApplicationError('reason required')
        const row = await strapi.db.query(MOVEMENT).findOne({ where: { id } })
        if (!row) throw new ApplicationError('movement not found')
        if (row.status === 'cancelled') throw new ApplicationError('ALREADY_CANCELLED')
        return strapi.db.query(MOVEMENT).update({
            where: { id },
            data: { status: 'cancelled', cancelledAt: new Date(), cancelledBy: employee.id, cancelReason: reason.slice(0, 250) },
        })
    },

    // ─────────── Отчёт о прибыли ───────────

    /**
     * Выручка − себестоимость проданного − операционные расходы = прибыль.
     * Расходы категорий «закуп» (продукты, упаковка) в прибыль не идут: они уже учтены
     * в себестоимости через рецептуры. В отчёте они показаны отдельно — как деньги, ушедшие на закуп.
     */
    async report(q: { from?: string; to?: string }) {
        const [orders, expenses, txns] = await Promise.all([
            strapi.db.query(ORDER).findMany({
                where: { status: { $ne: 'canceled' }, ...dateRange(q, 'createdAt') } as any,
                select: ['id', 'total'],
                populate: { items: { populate: { product: { select: ['id'] } } } } as any,
                limit: 100000,
            }),
            strapi.db.query(EXPENSE).findMany({
                where: { status: 'completed', ...dateRange(q, 'spentAt') } as any,
                select: ['amount'],
                populate: { category: { select: ['id', 'name', 'kind', 'color'] } } as any,
                limit: 100000,
            }),
            strapi.db.query(TX).findMany({
                where: { status: 'completed', ...dateRange(q, 'paidAt') } as any,
                select: ['kind', 'amount'],
                limit: 100000,
            }),
        ])

        // Себестоимость проданного: снимок unitCost в строке заказа, иначе текущая по рецептуре.
        const needCurrent = new Set<number>()
        for (const o of orders as any[]) for (const it of o.items || []) {
            if (it.unitCost == null && it.product?.id) needCurrent.add(Number(it.product.id))
        }
        const current: Map<number, number | null> = needCurrent.size
            ? await (strapi.service('api::finance.costing') as any).unitCostsByProductIds([...needCurrent])
            : new Map()
        let revenue = 0; let cogs = 0
        let unitsSold = 0; let unitsWithoutCost = 0; let unitsCurrentCost = 0
        const noCostProducts = new Set<number>()
        for (const o of orders as any[]) {
            revenue += Number(o.total || 0)
            for (const it of o.items || []) {
                const qty = Number(it.qty || 0)
                unitsSold += qty
                let unit: number | null = it.unitCost != null ? Number(it.unitCost) : null
                if (unit == null && it.product?.id) {
                    unit = current.get(Number(it.product.id)) ?? null
                    if (unit != null) unitsCurrentCost += qty
                }
                if (unit == null) {
                    unitsWithoutCost += qty
                    if (it.product?.id) noCostProducts.add(Number(it.product.id))
                    continue
                }
                cogs += unit * qty
            }
        }

        const byCategory = new Map<string, { id: number | null; name: string; kind: string; color: string | null; total: number }>()
        let operating = 0; let purchases = 0
        for (const e of expenses as any[]) {
            const amt = Number(e.amount || 0)
            const kind = e.category?.kind === 'purchase' ? 'purchase' : 'operating'
            if (kind === 'purchase') purchases += amt; else operating += amt
            const key = String(e.category?.id ?? 'none')
            const row = byCategory.get(key) ?? {
                id: e.category?.id ?? null, name: e.category?.name ?? 'Без категории', kind, color: e.category?.color ?? null, total: 0,
            }
            row.total += amt
            byCategory.set(key, row)
        }

        let payments = 0; let refunds = 0
        for (const t of txns as any[]) {
            if (t.kind === 'payment') payments += Number(t.amount || 0)
            else if (t.kind === 'refund') refunds += Number(t.amount || 0)
        }

        revenue = Math.round(revenue)
        cogs = Math.round(cogs)
        const grossProfit = revenue - cogs
        const netProfit = grossProfit - operating
        const pct = (v: number) => (revenue > 0 ? Math.round((v / revenue) * 1000) / 10 : null)
        return {
            from: q.from ?? null, to: q.to ?? null,
            ordersCount: orders.length,
            revenue, cogs, grossProfit,
            grossMarginPercent: pct(grossProfit),
            operatingExpenses: operating,
            purchases,
            netProfit,
            netMarginPercent: pct(netProfit),
            cashFlow: { receipts: payments - refunds, expenses: operating + purchases, net: payments - refunds - operating - purchases },
            coverage: { unitsSold, unitsWithoutCost, unitsCurrentCost, productsWithoutCost: noCostProducts.size },
            byCategory: [...byCategory.values()].sort((a, b) => b.total - a.total),
        }
    },
})
