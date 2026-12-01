/**
 * Staff-API финансов: расходы, категории, повторяющиеся расходы, касса, себестоимость, отчёт.
 * Права по ролям проверяются в роутах (policy is-staff) и в сервисах.
 */

import { errors } from '@strapi/utils'

const { ApplicationError } = errors

/** Ошибки бизнес-правил → 400/403, остальное → 500 с логом. */
function wrap(name: string, fn: (ctx: any, strapi: any) => Promise<any>) {
    return ({ strapi }: any) => async (ctx: any) => {
        if (!ctx.state.employee) return ctx.unauthorized()
        try {
            const data = await fn(ctx, strapi)
            if (data !== undefined) ctx.body = data
        } catch (err: any) {
            const msg = err?.message || 'error'
            if (msg === 'FORBIDDEN_ROLE') return ctx.forbidden(msg)
            if (err instanceof ApplicationError) return ctx.badRequest(msg)
            strapi.log.error(`[finance/${name}] ${msg}`)
            return ctx.internalServerError(msg)
        }
    }
}

const fin = (strapi: any) => strapi.service('api::finance.finance')
const cost = (strapi: any) => strapi.service('api::finance.costing')
const body = (ctx: any) => (ctx.request.body?.data || ctx.request.body || {}) as any
const idParam = (ctx: any) => Number(ctx.params.id)

const handlers: Record<string, (ctx: any, strapi: any) => Promise<any>> = {
    // Категории
    listCategories:  async (_ctx, s) => ({ data: await fin(s).listCategories() }),
    createCategory:  async (ctx, s) => ({ data: await fin(s).saveCategory(null, body(ctx)) }),
    updateCategory:  async (ctx, s) => ({ data: await fin(s).saveCategory(idParam(ctx), body(ctx)) }),
    deleteCategory:  async (ctx, s) => ({ data: await fin(s).deleteCategory(idParam(ctx)) }),

    // Расходы
    listExpenses:    async (ctx, s) => fin(s).listExpenses(ctx.query || {}, ctx.state.employee),
    getExpense:      async (ctx, s) => ({ data: await fin(s).getExpense(idParam(ctx)) }),
    createExpense:   async (ctx, s) => ({ data: await fin(s).createExpense(body(ctx), ctx.state.employee) }),
    updateExpense:   async (ctx, s) => ({ data: await fin(s).updateExpense(idParam(ctx), body(ctx), ctx.state.employee) }),
    cancelExpense:   async (ctx, s) => ({ data: await fin(s).cancelExpense(idParam(ctx), body(ctx), ctx.state.employee) }),

    // Повторяющиеся
    listRecurring:   async (_ctx, s) => ({ data: await fin(s).listRecurring() }),
    createRecurring: async (ctx, s) => ({ data: { id: await fin(s).saveRecurring(null, body(ctx), ctx.state.employee) } }),
    updateRecurring: async (ctx, s) => ({ data: { id: await fin(s).saveRecurring(idParam(ctx), body(ctx), ctx.state.employee) } }),
    deleteRecurring: async (ctx, s) => ({ data: await fin(s).deleteRecurring(idParam(ctx), ctx.state.employee) }),
    runRecurringNow: async (ctx, s) => ({ data: await fin(s).runNow(idParam(ctx), ctx.state.employee) }),
    skipRecurring:   async (ctx, s) => ({ data: await fin(s).skipNext(idParam(ctx), ctx.state.employee) }),

    // Касса
    cashOverview:    async (_ctx, s) => ({ data: await fin(s).cashOverview() }),
    cashLedger:      async (ctx, s) => {
        const q = ctx.query || {}
        const employeeId = Number(q.employeeId)
        if (!employeeId) throw new ApplicationError('employeeId required')
        return { data: await fin(s).cashLedger(employeeId, { from: q.from, to: q.to }) }
    },
    createMovement:  async (ctx, s) => ({ data: await fin(s).createMovement(body(ctx), ctx.state.employee) }),
    cancelMovement:  async (ctx, s) => ({ data: await fin(s).cancelMovement(idParam(ctx), body(ctx), ctx.state.employee) }),

    // Отчёт
    report:          async (ctx, s) => {
        const q = ctx.query || {}
        return { data: await fin(s).report({ from: q.from || undefined, to: q.to || undefined }) }
    },

    // Себестоимость
    costingProducts: async (_ctx, s) => ({ data: await cost(s).productsOverview() }),
    getRecipe:       async (ctx, s) => ({ data: await cost(s).getRecipe(String(ctx.params.documentId)) }),
    saveRecipe:      async (ctx, s) => ({ data: await cost(s).saveRecipe(String(ctx.params.documentId), body(ctx), ctx.state.employee) }),
    listIngredients: async (_ctx, s) => ({ data: await cost(s).listIngredients() }),
    createIngredient: async (ctx, s) => ({ data: await cost(s).saveIngredient(null, body(ctx)) }),
    updateIngredient: async (ctx, s) => ({ data: await cost(s).saveIngredient(idParam(ctx), body(ctx)) }),
    deleteIngredient: async (ctx, s) => ({ data: await cost(s).deleteIngredient(idParam(ctx)) }),
}

export default ({ strapi }: any) =>
    Object.fromEntries(Object.entries(handlers).map(([name, fn]) => [name, wrap(name, fn)({ strapi })]))
