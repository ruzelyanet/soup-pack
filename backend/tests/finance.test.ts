import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeStrapi } from './helpers/fake-strapi'
import { firstOnOrAfter, nextAfter, occurrence, tashkentToday, upcoming } from '../src/utils/finance-dates'
import financeFactory, { computeCashBalances, dueDates } from '../src/api/finance/services/finance'
import { computeUnitCost, hasRecipe } from '../src/api/finance/services/costing'

vi.mock('@strapi/strapi', () => ({
    factories: { createCoreService: (_uid: string, fn: any) => fn },
}))

describe('расписание повторяющихся расходов', () => {
    it('ежемесячно с 31-го прижимается к концу месяца и возвращается к 31-му', () => {
        const s = { frequency: 'monthly' as const, interval: 1, startsOn: '2026-01-31' }
        expect([0, 1, 2, 3].map((k) => occurrence(s, k))).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30'])
        expect(occurrence({ ...s, startsOn: '2028-01-31' }, 1)).toBe('2028-02-29')
    })

    it('раз в 2 недели, ближайшая дата от произвольного дня', () => {
        const s = { frequency: 'weekly' as const, interval: 2, startsOn: '2026-12-01' }
        expect(firstOnOrAfter(s, '2026-12-02')).toBe('2026-12-15')
        expect(firstOnOrAfter(s, '2026-12-15')).toBe('2026-12-15')
        expect(nextAfter(s, '2026-12-15')).toBe('2026-12-29')
    })

    it('ежедневно далеко от начала — без перебора с нуля и без ошибок', () => {
        const s = { frequency: 'daily' as const, interval: 3, startsOn: '2020-01-01' }
        const d = firstOnOrAfter(s, '2026-12-01')!
        expect(d >= '2026-12-01').toBe(true)
        expect(d <= '2026-12-03').toBe(true)
    })

    it('ежегодно и дата окончания', () => {
        const s = { frequency: 'yearly' as const, interval: 1, startsOn: '2024-02-29', endsOn: '2027-12-31' }
        expect(upcoming(s, '2025-01-01', 5)).toEqual(['2025-02-28', '2026-02-28', '2027-02-28'])
    })

    it('сегодня по Ташкенту — UTC+5', () => {
        expect(tashkentToday(new Date('2026-11-30T19:30:00Z'))).toBe('2026-12-01')
        expect(tashkentToday(new Date('2026-11-30T18:59:00Z'))).toBe('2026-11-30')
    })

    it('dueDates догоняет пропущенные даты и отдаёт следующую', () => {
        const s = { frequency: 'monthly' as const, interval: 1, startsOn: '2026-09-05', nextRunOn: '2026-10-05' }
        expect(dueDates(s, '2026-12-01')).toEqual({ dates: ['2026-10-05', '2026-11-05'], next: '2026-12-05' })
        expect(dueDates(s, '2026-10-04')).toEqual({ dates: [], next: '2026-10-05' })
        expect(dueDates({ ...s, endsOn: '2026-10-31' }, '2026-12-01')).toEqual({ dates: ['2026-10-05'], next: null })
    })
})

describe('касса наличных', () => {
    it('оплаты, возвраты, расходы, передачи, изъятия и внесения; отменённые не учитываются', () => {
        const b = computeCashBalances({
            txns: [
                { status: 'completed', method: 'cash', kind: 'payment', amount: 100000, receivedBy: { id: 3 } },
                { status: 'completed', method: 'cash', kind: 'refund', amount: 10000, receivedBy: { id: 3 } },
                { status: 'completed', method: 'card', kind: 'payment', amount: 50000, receivedBy: { id: 3 } },
                { status: 'cancelled', method: 'cash', kind: 'payment', amount: 70000, receivedBy: { id: 3 } },
            ],
            expenses: [
                { status: 'completed', method: 'cash', amount: 15000, paidBy: { id: 3 } },
                { status: 'completed', method: 'transfer', amount: 999, paidBy: { id: 3 } },
            ],
            movements: [
                { status: 'completed', kind: 'handover', amount: 60000, fromEmployee: { id: 3 }, toEmployee: { id: 1 } },
                { status: 'completed', kind: 'withdrawal', amount: 50000, fromEmployee: { id: 1 } },
                { status: 'completed', kind: 'deposit', amount: 20000, toEmployee: { id: 2 } },
                { status: 'cancelled', kind: 'handover', amount: 5000, fromEmployee: { id: 1 }, toEmployee: { id: 2 } },
            ],
        })
        expect(b.get(3)!.balance).toBe(100000 - 10000 - 15000 - 60000)
        expect(b.get(1)!.balance).toBe(60000 - 50000)
        expect(b.get(2)!.balance).toBe(20000)
    })
})

describe('себестоимость', () => {
    const ings = new Map([
        [1, { id: 1, name: 'Курица', unit: 'kg' as const, price: 45000 }],
        [2, { id: 2, name: 'Сливки', unit: 'l' as const, price: 30000 }],
        [3, { id: 3, name: 'Яйцо', unit: 'pcs' as const, price: 1500 }],
    ])

    it('граммы/мл от цены за кг/л, штуки как есть, плюс прочие расходы', () => {
        const c = computeUnitCost({ lines: [{ ingredientId: 1, qty: 120 }, { ingredientId: 2, qty: 50 }, { ingredientId: 3, qty: 1 }], extraCost: 2500 }, ings)
        expect(c.ingredientsCost).toBe(5400 + 1500 + 1500)
        expect(c.total).toBe(8400 + 2500)
        expect(c.missing).toEqual([])
    })

    it('удалённый ингредиент не ломает расчёт, а отмечается', () => {
        const c = computeUnitCost({ lines: [{ ingredientId: 99, qty: 10 }], extraCost: 0 }, ings)
        expect(c.total).toBe(0)
        expect(c.missing).toEqual([99])
    })

    it('пустая рецептура = не заполнена', () => {
        expect(hasRecipe(null)).toBe(false)
        expect(hasRecipe({ lines: [], extraCost: 0 })).toBe(false)
        expect(hasRecipe({ lines: [], extraCost: 500 })).toBe(true)
    })
})

describe('сервис расходов', () => {
    const EXPENSE = 'api::expense.expense'
    const CATEGORY = 'api::expense-category.expense-category'
    const EMPLOYEE = 'api::employee.employee'
    const RECURRING = 'api::recurring-expense.recurring-expense'
    const manager = { id: 1, role: 'manager' as const }
    const duty = { id: 2, role: 'duty' as const }
    const courier = { id: 3, role: 'courier' as const }

    let fake: ReturnType<typeof createFakeStrapi>
    let svc: any

    beforeEach(() => {
        fake = createFakeStrapi()
        fake.seed(CATEGORY, [{ id: 7, name: 'Аренда', kind: 'operating', active: true }, { id: 8, name: 'Старое', kind: 'operating', active: false }])
        fake.seed(EMPLOYEE, [{ id: 1, role: 'manager' }, { id: 2, role: 'duty' }, { id: 3, role: 'courier' }])
        svc = (financeFactory as any)({ strapi: fake.strapi })
        // getExpense с populate в фейке не нужен — возвращаем строку как есть.
        svc.getExpense = async (id: number) => fake.table(EXPENSE).find((r) => r.id === id)
    })

    it('наличный расход без «кто платил» списывается с кассы того, кто вносит', async () => {
        const e = await svc.createExpense({ amount: 25000.4, method: 'cash', categoryId: 7 }, duty)
        expect(e.amount).toBe(25000)
        expect(e.paidBy).toBe(2)
        expect(e.code).toMatch(/^EX-\d{6}$/)
    })

    it('оператор не может списать с чужой кассы, курьер не создаёт расходы', async () => {
        await expect(svc.createExpense({ amount: 1000, method: 'cash', categoryId: 7, paidById: 1 }, duty)).rejects.toThrow('FORBIDDEN_ROLE')
        await expect(svc.createExpense({ amount: 1000, method: 'cash', categoryId: 7 }, courier)).rejects.toThrow('FORBIDDEN_ROLE')
    })

    it('валидация: сумма, категория, архивная категория', async () => {
        await expect(svc.createExpense({ amount: 0, method: 'cash', categoryId: 7 }, manager)).rejects.toThrow('amount')
        await expect(svc.createExpense({ amount: 10, method: 'cash' }, manager)).rejects.toThrow('category required')
        await expect(svc.createExpense({ amount: 10, method: 'cash', categoryId: 8 }, manager)).rejects.toThrow('CATEGORY_ARCHIVED')
    })

    it('сторно — только главный и с причиной', async () => {
        const e = await svc.createExpense({ amount: 1000, method: 'card', categoryId: 7 }, manager)
        await expect(svc.cancelExpense(e.id, { reason: 'ошибка' }, duty)).rejects.toThrow('FORBIDDEN_ROLE')
        await expect(svc.cancelExpense(e.id, { reason: ' ' }, manager)).rejects.toThrow('reason')
        await svc.cancelExpense(e.id, { reason: 'ошибка' }, manager)
        expect(fake.table(EXPENSE)[0].status).toBe('cancelled')
    })

    it('передача наличных: оператор — только со своим участием; изъятие — только главный', async () => {
        await expect(svc.createMovement({ kind: 'handover', amount: 5000, fromEmployeeId: 3, toEmployeeId: 1 }, duty)).rejects.toThrow('FORBIDDEN_ROLE')
        const m = await svc.createMovement({ kind: 'handover', amount: 5000, fromEmployeeId: 3, toEmployeeId: 2 }, duty)
        expect(m.code).toMatch(/^CM-/)
        await expect(svc.createMovement({ kind: 'withdrawal', amount: 5000, fromEmployeeId: 2 }, duty)).rejects.toThrow('FORBIDDEN_ROLE')
        await expect(svc.createMovement({ kind: 'handover', amount: 5000, fromEmployeeId: 2, toEmployeeId: 2 }, manager)).rejects.toThrow('SAME_EMPLOYEE')
    })

    it('повторяющийся расход: догоняет пропуски один раз и сдвигает расписание', async () => {
        fake.seed(RECURRING, [{
            id: 50, name: 'Аренда цеха', amount: 3000000, method: 'transfer', active: true,
            frequency: 'monthly', interval: 1, startsOn: '2026-09-01', nextRunOn: '2026-10-01',
            category: { id: 7 }, paidBy: null, createdByEmployee: { id: 1 },
        }])
        const n = await svc.runDueFor(50, '2026-12-01')
        expect(n).toBe(3)
        const rows = fake.table(EXPENSE)
        expect(rows.map((r) => r.scheduledFor)).toEqual(['2026-10-01', '2026-11-01', '2026-12-01'])
        expect(rows.every((r) => r.recurringExpense === 50 && r.category === 7 && r.amount === 3000000)).toBe(true)
        const tpl = fake.table(RECURRING)[0]
        expect(tpl.nextRunOn).toBe('2027-01-01')
        expect(tpl.lastRunOn).toBe('2026-12-01')
        // Повторный прогон в тот же день ничего не создаёт.
        expect(await svc.runDueFor(50, '2026-12-01')).toBe(0)
        expect(fake.table(EXPENSE)).toHaveLength(3)
    })

    it('повторяющийся расход наличными требует указать, из чьей кассы', async () => {
        await expect(svc.saveRecurring(null, {
            name: 'Вода', amount: 50000, method: 'cash', frequency: 'weekly', interval: 1, startsOn: '2026-12-01', categoryId: 7,
        }, manager)).rejects.toThrow('PAID_BY_REQUIRED')
    })
})
