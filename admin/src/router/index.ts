import { createRouter, createWebHistory } from 'vue-router'
import AdminLayout from '@/layouts/AdminLayout.vue'
import { useAuth, type StaffRole } from '@/stores/auth'

type Meta = { roles?: StaffRole[] }

const router = createRouter({
    history: createWebHistory(),
    routes: [
        { path: '/login', name: 'login', component: () => import('@/pages/LoginPage.vue'), meta: { public: true } },
        { path: '/courier', name: 'courier', component: () => import('@/pages/courier/CourierApp.vue'), meta: { roles: ['courier'] } satisfies Meta },
        {
            path: '/',
            component: AdminLayout,
            children: [
                { path: '',                   name: 'dashboard',     component: () => import('@/pages/Dashboard.vue'), meta: { roles: ['manager', 'duty'] } satisfies Meta },
                { path: 'banners',            name: 'banners',       component: () => import('@/pages/Banners.vue'), meta: { roles: ['manager'] } satisfies Meta },

                { path: 'catalog/categories', name: 'categories',    component: () => import('@/pages/catalog/Categories.vue'), meta: { roles: ['manager'] } satisfies Meta },
                { path: 'catalog/home-sections', name: 'home-sections', component: () => import('@/pages/catalog/HomeSections.vue'), meta: { roles: ['manager'] } satisfies Meta },
                { path: 'catalog/products',   name: 'products',      component: () => import('@/pages/catalog/Products.vue'), meta: { roles: ['manager'] } satisfies Meta },
                { path: 'catalog/products/:id', name: 'product',     component: () => import('@/pages/catalog/ProductEditor.vue'), meta: { roles: ['manager'] } satisfies Meta },
                { path: 'catalog/sets',       name: 'sets',          component: () => import('@/pages/constructor/OrderSets.vue'), meta: { roles: ['manager'] } satisfies Meta },
                { path: 'catalog/sets/:documentId', name: 'set-card',  component: () => import('@/pages/constructor/OrderSetPage.vue'), meta: { roles: ['manager'] } satisfies Meta },

                { path: 'requests',           name: 'requests',      component: () => import('@/pages/requests/Board.vue'), meta: { roles: ['manager', 'duty'] } satisfies Meta },
                { path: 'requests/all',       name: 'requests-all',  component: () => import('@/pages/requests/AllRequests.vue'), meta: { roles: ['manager', 'duty'] } satisfies Meta },
                { path: 'requests/:id',       name: 'request',       component: () => import('@/pages/requests/RequestDetails.vue'), meta: { roles: ['manager', 'duty'] } satisfies Meta },

                { path: 'orders',             name: 'orders',        component: () => import('@/pages/orders/Orders.vue') },
                { path: 'orders/new',         name: 'order-new',     component: () => import('@/pages/orders/OrderCreatePage.vue'), meta: { roles: ['manager', 'duty'] } },
                { path: 'orders/:id(\\d+)',    name: 'order',         component: () => import('@/pages/orders/OrderPage.vue') },
                { path: 'orders/:id(\\d+)/edit', name: 'order-edit', component: () => import('@/pages/orders/OrderEditPage.vue'), meta: { roles: ['manager', 'duty'] } satisfies Meta },
                { path: 'transactions',       name: 'transactions',  component: () => import('@/pages/transactions/Transactions.vue'), meta: { roles: ['manager', 'duty'] } satisfies Meta },
                { path: 'finance/expenses',   name: 'expenses',      component: () => import('@/pages/finance/Expenses.vue'),  meta: { roles: ['manager', 'duty'] } satisfies Meta },
                { path: 'finance/cash',       name: 'cash',          component: () => import('@/pages/finance/Cash.vue'),      meta: { roles: ['manager', 'duty'] } satisfies Meta },
                { path: 'finance/recurring',  name: 'recurring',     component: () => import('@/pages/finance/Recurring.vue'), meta: { roles: ['manager'] } satisfies Meta },
                { path: 'finance/costing',    name: 'costing',       component: () => import('@/pages/finance/Costing.vue'),   meta: { roles: ['manager'] } satisfies Meta },
                { path: 'loyalty',            name: 'loyalty',       component: () => import('@/pages/loyalty/LoyaltySettings.vue'), meta: { roles: ['manager'] } satisfies Meta },
                { path: 'discounts',          name: 'discounts',       component: () => import('@/pages/discounts/List.vue'),   meta: { roles: ['manager'] } satisfies Meta },
                { path: 'discounts/new',      name: 'discount-new',    component: () => import('@/pages/discounts/Editor.vue'), meta: { roles: ['manager'] } satisfies Meta },
                { path: 'discounts/:id',      name: 'discount',        component: () => import('@/pages/discounts/Card.vue'),   meta: { roles: ['manager'] } satisfies Meta },
                { path: 'discounts/:id/edit', name: 'discount-edit',   component: () => import('@/pages/discounts/Editor.vue'), meta: { roles: ['manager'] } satisfies Meta },
                { path: 'promotions',         redirect: '/discounts' },
                { path: 'promotions/:id',     redirect: (to) => `/discounts/${to.params.id}` },

                { path: 'clients',            name: 'clients',       component: () => import('@/pages/clients/Clients.vue'), meta: { roles: ['manager', 'duty'] } satisfies Meta },
                { path: 'clients/:id',        name: 'client',        component: () => import('@/pages/clients/ClientCard.vue'), meta: { roles: ['manager', 'duty'] } satisfies Meta },

                { path: 'employees',          name: 'employees',     component: () => import('@/pages/employees/Employees.vue'), meta: { roles: ['manager'] } satisfies Meta },
                { path: 'employees/:id',      name: 'employee',      component: () => import('@/pages/employees/EmployeeCard.vue'), meta: { roles: ['manager'] } satisfies Meta },

                { path: 'request-forms',       name: 'request-forms',  component: () => import('@/pages/request-forms/List.vue'),   meta: { roles: ['manager'] } satisfies Meta },
                { path: 'request-forms/:id',   name: 'request-form',   component: () => import('@/pages/request-forms/Editor.vue'), meta: { roles: ['manager'] } satisfies Meta },
                { path: 'settings/sla',        name: 'settings-sla',   component: () => import('@/pages/request-settings/Editor.vue'), meta: { roles: ['manager'] } satisfies Meta },
                { path: 'settings/contacts',   name: 'settings-contacts', component: () => import('@/pages/ShopContact.vue'), meta: { roles: ['manager'] } satisfies Meta },
                { path: 'delivery-methods',    name: 'delivery-methods', component: () => import('@/pages/delivery-methods/DeliveryMethods.vue'), meta: { roles: ['manager'] } satisfies Meta },
            ],
        },
    ],
    scrollBehavior(to, from, savedPosition) {
        if (savedPosition) return savedPosition
        // Смена только query/hash на той же странице (например, ?open=<id>) — скролл не трогаем.
        if (from && to.path === from.path) return false
        return { top: 0 }
    },
})

function homeForRole(role: StaffRole | null | undefined) {
    if (role === 'courier') return { name: 'courier' }
    return { name: 'dashboard' }
}

router.beforeEach((to) => {
    const auth = useAuth()
    // Залогинен и пытается открыть /login → на свою «домашнюю» (или ?redirect).
    if (to.name === 'login' && auth.isAuthed) {
        const r = to.query?.redirect
        return typeof r === 'string' && r !== '/login' ? r : homeForRole(auth.role)
    }
    if (to.meta?.public) return true
    if (!auth.isAuthed) {
        return { name: 'login', query: { redirect: to.fullPath } }
    }
    // Курьер пытается в любой admin-раздел → на свою /courier.
    if (auth.role === 'courier' && to.name !== 'courier') {
        return { name: 'courier' }
    }
    const allowed = (to.meta?.roles as StaffRole[] | undefined) ?? null
    if (allowed && auth.role && !allowed.includes(auth.role)) {
        return homeForRole(auth.role)
    }
    return true
})

// Stale chunk после Vite-инвалидации или деплоя: dynamic import падает TypeError'ом,
// Vue Router отдаёт его через onError, а не reject навигации. Жёстко перезагружаем.
router.onError((err, to) => {
    const msg = String(err?.message || err)
    if (/dynamically imported module|Importing a module script failed|Failed to fetch dynamically/i.test(msg)) {
        window.location.href = to?.fullPath || '/'
    }
})

export default router
