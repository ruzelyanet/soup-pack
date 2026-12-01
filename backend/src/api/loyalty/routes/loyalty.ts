const publicCfg = { auth: false as const }
const manager = {
    policies: [{ name: 'global::is-staff', config: { roles: ['manager'] } }],
    auth: false as const,
}
const staff = {
    policies: [{ name: 'global::is-staff', config: { roles: ['manager', 'duty'] } }],
    auth: false as const,
}
const H = (name: string) => `api::loyalty.loyalty.${name}`

export default {
    routes: [
        // Сайт
        { method: 'GET',  path: '/loyalty/config',    handler: H('config'),   config: publicCfg },
        { method: 'POST', path: '/loyalty/me',        handler: H('me'),       config: publicCfg },
        { method: 'POST', path: '/loyalty/otp',       handler: H('otp'),      config: publicCfg },
        { method: 'POST', path: '/loyalty/otp/check', handler: H('checkOtp'), config: publicCfg },
        { method: 'POST', path: '/loyalty/quote',     handler: H('quote'),    config: publicCfg },

        // Админка
        { method: 'GET',  path: '/staff/loyalty/settings', handler: H('getSettings'),  config: manager },
        { method: 'PUT',  path: '/staff/loyalty/settings', handler: H('saveSettings'), config: manager },
        { method: 'POST', path: '/staff/loyalty/run',      handler: H('runJobs'),      config: manager },
        { method: 'GET',  path: '/staff/clients/:documentId/loyalty',        handler: H('clientLoyalty'), config: staff },
        { method: 'POST', path: '/staff/clients/:documentId/loyalty/adjust', handler: H('adjust'),        config: manager },
    ],
}
