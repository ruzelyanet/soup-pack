import { api, qs } from './api'
import type { PaymentMethod } from './resources'

type Paged<T, M = {}> = {
    data: T[]
    meta: { pagination: { page: number; pageSize: number; pageCount: number; total: number } } & M
}
type Lite = { id: number; fullName: string; role?: 'manager' | 'duty' | 'courier' }
type Media = { id: number; url: string; name?: string; mime?: string } | null

export type CategoryKind = 'operating' | 'purchase'
export interface ExpenseCategory {
    id: number
    name: string
    kind: CategoryKind
    color?: string | null
    sort?: number
    active: boolean
    usedIn?: number
}

export interface Expense {
    id: number
    code: string
    amount: number
    method: PaymentMethod
    status: 'completed' | 'cancelled'
    spentAt: string
    supplier?: string | null
    comment?: string | null
    receipt?: Media
    scheduledFor?: string | null
    cancelledAt?: string | null
    cancelReason?: string | null
    category?: ExpenseCategory | null
    paidBy?: Lite | null
    createdByEmployee?: Lite | null
    cancelledBy?: Lite | null
    order?: { id: number; code: string } | null
    recurringExpense?: { id: number; name: string } | null
    createdAt?: string
}

export interface ExpenseSummary {
    total: number
    count: number
    byCategory: Array<{ id: number | null; name: string; color: string | null; kind: CategoryKind; total: number; count: number }>
}

export type ExpenseInput = {
    amount: number
    method: PaymentMethod
    categoryId: number
    spentAt?: string | null
    supplier?: string | null
    comment?: string | null
    paidById?: number | null
    orderCode?: string | null
    /** undefined — не менять, null — убрать. */
    receiptId?: number | null
    idempotencyKey?: string
}

export type Frequency = 'daily' | 'weekly' | 'monthly' | 'yearly'
export interface RecurringExpense {
    id: number
    name: string
    amount: number
    method: PaymentMethod
    supplier?: string | null
    comment?: string | null
    frequency: Frequency
    interval: number
    startsOn: string
    endsOn?: string | null
    nextRunOn?: string | null
    lastRunOn?: string | null
    active: boolean
    category?: ExpenseCategory | null
    paidBy?: Lite | null
    upcoming: string[]
    createdCount: number
    createdTotal: number
}
export type RecurringInput = {
    name: string
    amount: number
    method: PaymentMethod
    supplier?: string | null
    comment?: string | null
    frequency: Frequency
    interval: number
    startsOn: string
    endsOn?: string | null
    categoryId: number
    paidById?: number | null
    active: boolean
}

export interface CashRow {
    employee: Lite & { active: boolean }
    received: number; refunds: number; expenses: number
    handoverIn: number; handoverOut: number; withdrawals: number; deposits: number
    balance: number
}
export type MovementKind = 'handover' | 'withdrawal' | 'deposit'
export interface CashMovement {
    id: number
    code: string
    kind: MovementKind
    amount: number
    status: 'completed' | 'cancelled'
    movedAt: string
    comment?: string | null
    fromEmployee?: Lite | null
    toEmployee?: Lite | null
    createdByEmployee?: Lite | null
    cancelledBy?: Lite | null
    cancelReason?: string | null
}
export interface CashOverview { rows: CashRow[]; total: number; recentMovements: CashMovement[] }
export interface CashLedgerEntry {
    at: string; type: 'payment' | 'refund' | 'expense' | MovementKind
    code: string; amount: number; title: string; status: 'completed' | 'cancelled'; balance: number
    ref: { orderId?: number | null; expenseId?: number; movementId?: number }
}
export interface CashLedger { opening: number; closing: number; entries: CashLedgerEntry[] }

export interface FinanceReport {
    ordersCount: number
    revenue: number
    cogs: number
    grossProfit: number
    grossMarginPercent: number | null
    operatingExpenses: number
    purchases: number
    netProfit: number
    netMarginPercent: number | null
    cashFlow: { receipts: number; expenses: number; net: number }
    coverage: { unitsSold: number; unitsWithoutCost: number; unitsCurrentCost: number; productsWithoutCost: number }
    byCategory: Array<{ id: number | null; name: string; kind: CategoryKind; color: string | null; total: number }>
}

export type IngredientUnit = 'kg' | 'l' | 'pcs'
export interface Ingredient {
    id: number
    name: string
    unit: IngredientUnit
    price: number
    active: boolean
    comment?: string | null
    priceUpdatedAt?: string | null
    usedIn: number
}
export interface CostingProduct {
    documentId: string
    name: string
    category: string | null
    available: boolean
    published: boolean
    price: number
    cost: number | null
    ingredientsCost: number | null
    extraCost: number | null
    margin: number | null
    marginPercent: number | null
    linesCount: number
    missingIngredients: number
}
export interface RecipeLine { ingredientId: number; qty: number }
export interface RecipeView {
    product: { documentId: string; name: string; weight?: number | null; price: number }
    recipe: { lines: RecipeLine[]; extraCost: number; note: string | null; updatedAt: string | null }
    cost: {
        ingredientsCost: number; extraCost: number; total: number; missing: number[]
        breakdown: Array<{ ingredientId: number; name: string; qty: number; unit: IngredientUnit; cost: number }>
    }
    filled: boolean
}

const d = (res: any) => res.data?.data

export const ExpenseCategories = {
    async list(): Promise<ExpenseCategory[]> { return d(await api.get('/staff/expense-categories')) ?? [] },
    async create(data: Partial<ExpenseCategory>) { return d(await api.post('/staff/expense-categories', data)) },
    async update(id: number, data: Partial<ExpenseCategory>) { return d(await api.put(`/staff/expense-categories/${id}`, data)) },
    async remove(id: number) { return d(await api.delete(`/staff/expense-categories/${id}`)) },
}

export type ExpenseFilters = {
    from?: string; to?: string
    categoryId?: number; method?: PaymentMethod; status?: 'completed' | 'cancelled'
    paidById?: number; recurringId?: number; q?: string
    page?: number; pageSize?: number
}

export const Expenses = {
    async list(f: ExpenseFilters = {}): Promise<Paged<Expense, { summary: ExpenseSummary }>> {
        const res = await api.get('/staff/expenses' + qs(f))
        return res.data
    },
    async get(id: number): Promise<Expense> { return d(await api.get(`/staff/expenses/${id}`)) },
    async create(data: ExpenseInput): Promise<Expense> { return d(await api.post('/staff/expenses', data)) },
    async update(id: number, data: ExpenseInput): Promise<Expense> { return d(await api.put(`/staff/expenses/${id}`, data)) },
    async cancel(id: number, reason: string): Promise<Expense> { return d(await api.post(`/staff/expenses/${id}/cancel`, { reason })) },
}

export const RecurringExpenses = {
    async list(): Promise<RecurringExpense[]> { return d(await api.get('/staff/recurring-expenses')) ?? [] },
    async create(data: RecurringInput) { return d(await api.post('/staff/recurring-expenses', data)) },
    async update(id: number, data: RecurringInput) { return d(await api.put(`/staff/recurring-expenses/${id}`, data)) },
    async remove(id: number) { return d(await api.delete(`/staff/recurring-expenses/${id}`)) },
    async runNow(id: number): Promise<Expense | null> { return d(await api.post(`/staff/recurring-expenses/${id}/run`, {})) },
    async skip(id: number): Promise<{ nextRunOn: string | null }> { return d(await api.post(`/staff/recurring-expenses/${id}/skip`, {})) },
}

export const Cash = {
    async overview(): Promise<CashOverview> { return d(await api.get('/staff/cash')) },
    async ledger(employeeId: number, f: { from?: string; to?: string } = {}): Promise<CashLedger> {
        return d(await api.get('/staff/cash/ledger' + qs({ employeeId, ...f })))
    },
    async move(data: { kind: MovementKind; amount: number; fromEmployeeId?: number | null; toEmployeeId?: number | null; comment?: string | null; movedAt?: string | null }) {
        return d(await api.post('/staff/cash/movements', data))
    },
    async cancelMovement(id: number, reason: string) { return d(await api.post(`/staff/cash/movements/${id}/cancel`, { reason })) },
}

export const Finance = {
    async report(f: { from?: string; to?: string } = {}): Promise<FinanceReport> {
        return d(await api.get('/staff/finance/report' + qs(f)))
    },
}

export const Costing = {
    async products(): Promise<CostingProduct[]> { return d(await api.get('/staff/costing/products')) ?? [] },
    async recipe(documentId: string): Promise<RecipeView> { return d(await api.get(`/staff/costing/products/${documentId}/recipe`)) },
    async saveRecipe(documentId: string, data: { lines: RecipeLine[]; extraCost: number; note?: string | null }): Promise<RecipeView> {
        return d(await api.put(`/staff/costing/products/${documentId}/recipe`, data))
    },
}

export const Ingredients = {
    async list(): Promise<Ingredient[]> { return d(await api.get('/staff/ingredients')) ?? [] },
    async create(data: Partial<Ingredient>) { return d(await api.post('/staff/ingredients', data)) },
    async update(id: number, data: Partial<Ingredient>) { return d(await api.put(`/staff/ingredients/${id}`, data)) },
    async remove(id: number) { return d(await api.delete(`/staff/ingredients/${id}`)) },
}

// ─────────── Подписи и форматирование ───────────

export const METHOD_LABELS: Record<PaymentMethod, string> = {
    cash: 'Наличные', card: 'Карта', click: 'Click', payme: 'Payme', transfer: 'Перевод',
}
export const UNIT_LABELS: Record<IngredientUnit, { price: string; qty: string }> = {
    kg:  { price: 'за кг', qty: 'г' },
    l:   { price: 'за л', qty: 'мл' },
    pcs: { price: 'за шт', qty: 'шт' },
}
export const KIND_LABELS: Record<CategoryKind, string> = {
    operating: 'Операционный',
    purchase: 'Закуп (в себестоимости)',
}
export const FREQ_LABELS: Record<Frequency, { one: string; many: string }> = {
    daily:   { one: 'Каждый день',    many: 'дн.' },
    weekly:  { one: 'Каждую неделю',  many: 'нед.' },
    monthly: { one: 'Каждый месяц',   many: 'мес.' },
    yearly:  { one: 'Каждый год',     many: 'г.' },
}

export function money(n: number | null | undefined, withCurrency = true): string {
    const s = new Intl.NumberFormat('ru-RU').format(Math.round(Number(n || 0)))
    return withCurrency ? `${s} сум` : s
}

export function scheduleText(r: { frequency: Frequency; interval: number; startsOn: string }): string {
    const n = Number(r.interval || 1)
    const start = new Date(r.startsOn + 'T00:00:00')
    let base = n === 1 ? FREQ_LABELS[r.frequency].one : `Раз в ${n} ${FREQ_LABELS[r.frequency].many}`
    if (r.frequency === 'monthly') base += `, ${start.getDate()}-го числа`
    if (r.frequency === 'weekly') base += `, ${start.toLocaleDateString('ru-RU', { weekday: 'long' })}`
    if (r.frequency === 'yearly') base += `, ${start.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}`
    return base
}

export function dateLabel(s?: string | null): string {
    if (!s) return '—'
    return new Date(s.length === 10 ? s + 'T00:00:00' : s).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' })
}

/** Сегодняшняя дата в формате YYYY-MM-DD по локальному времени браузера. */
export function todayStr(): string {
    const t = new Date()
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`
}

export function apiError(e: any): string {
    const msg = e?.response?.data?.error?.message || e?.message || 'Ошибка'
    const map: Record<string, string> = {
        FORBIDDEN_ROLE: 'Недостаточно прав',
        CATEGORY_IN_USE: 'Категория уже используется — её можно только скрыть',
        CATEGORY_ARCHIVED: 'Категория скрыта — выберите другую',
        INGREDIENT_IN_USE: 'Ингредиент используется в рецептурах — его можно только скрыть',
        DUPLICATE_INGREDIENT: 'Ингредиент указан в рецептуре дважды',
        INGREDIENT_NOT_FOUND: 'Ингредиент не найден',
        ORDER_NOT_FOUND: 'Заказ с таким номером не найден',
        ALREADY_CANCELLED: 'Уже отменено',
        PAID_BY_REQUIRED: 'Для наличных укажите, из чьей кассы платим',
        SAME_EMPLOYEE: 'Нельзя передать наличные самому себе',
        NOTHING_SCHEDULED: 'Нет запланированной даты',
        'amount must be positive': 'Сумма должна быть больше нуля',
        'category required': 'Выберите категорию',
        'reason required': 'Укажите причину',
        'endsOn before startsOn': 'Дата окончания раньше даты начала',
    }
    return map[msg] || msg
}
