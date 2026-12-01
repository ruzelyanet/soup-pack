type Role = 'manager' | 'duty' | 'courier'
const only = (...roles: Role[]) => ({
    policies: [{ name: 'global::is-staff', config: { roles } }],
    auth: false as const,
})
const manager = only('manager')
const staff = only('manager', 'duty')

const H = (name: string) => `api::finance.finance.${name}`

export default {
    routes: [
        // Категории расходов
        { method: 'GET',    path: '/staff/expense-categories',     handler: H('listCategories'),  config: staff },
        { method: 'POST',   path: '/staff/expense-categories',     handler: H('createCategory'),  config: manager },
        { method: 'PUT',    path: '/staff/expense-categories/:id', handler: H('updateCategory'),  config: manager },
        { method: 'DELETE', path: '/staff/expense-categories/:id', handler: H('deleteCategory'),  config: manager },

        // Расходы
        { method: 'GET',    path: '/staff/expenses',             handler: H('listExpenses'),  config: staff },
        { method: 'GET',    path: '/staff/expenses/:id',         handler: H('getExpense'),    config: staff },
        { method: 'POST',   path: '/staff/expenses',             handler: H('createExpense'), config: staff },
        { method: 'PUT',    path: '/staff/expenses/:id',         handler: H('updateExpense'), config: manager },
        { method: 'POST',   path: '/staff/expenses/:id/cancel',  handler: H('cancelExpense'), config: manager },

        // Повторяющиеся расходы
        { method: 'GET',    path: '/staff/recurring-expenses',          handler: H('listRecurring'),   config: manager },
        { method: 'POST',   path: '/staff/recurring-expenses',          handler: H('createRecurring'), config: manager },
        { method: 'PUT',    path: '/staff/recurring-expenses/:id',      handler: H('updateRecurring'), config: manager },
        { method: 'DELETE', path: '/staff/recurring-expenses/:id',      handler: H('deleteRecurring'), config: manager },
        { method: 'POST',   path: '/staff/recurring-expenses/:id/run',  handler: H('runRecurringNow'), config: manager },
        { method: 'POST',   path: '/staff/recurring-expenses/:id/skip', handler: H('skipRecurring'),   config: manager },

        // Касса
        { method: 'GET',  path: '/staff/cash',                      handler: H('cashOverview'),   config: staff },
        { method: 'GET',  path: '/staff/cash/ledger',               handler: H('cashLedger'),     config: staff },
        { method: 'POST', path: '/staff/cash/movements',            handler: H('createMovement'), config: staff },
        { method: 'POST', path: '/staff/cash/movements/:id/cancel', handler: H('cancelMovement'), config: manager },

        // Прибыль
        { method: 'GET', path: '/staff/finance/report', handler: H('report'), config: manager },

        // Себестоимость
        { method: 'GET',    path: '/staff/costing/products',                   handler: H('costingProducts'),  config: manager },
        { method: 'GET',    path: '/staff/costing/products/:documentId/recipe', handler: H('getRecipe'),       config: manager },
        { method: 'PUT',    path: '/staff/costing/products/:documentId/recipe', handler: H('saveRecipe'),      config: manager },
        { method: 'GET',    path: '/staff/ingredients',     handler: H('listIngredients'),  config: manager },
        { method: 'POST',   path: '/staff/ingredients',     handler: H('createIngredient'), config: manager },
        { method: 'PUT',    path: '/staff/ingredients/:id', handler: H('updateIngredient'), config: manager },
        { method: 'DELETE', path: '/staff/ingredients/:id', handler: H('deleteIngredient'), config: manager },
    ],
}
