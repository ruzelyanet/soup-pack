import { errors } from '@strapi/utils'

const { ApplicationError } = errors

const svc = (strapi: any) => strapi.service('api::loyalty.loyalty')
const body = (ctx: any) => (ctx.request.body?.data || ctx.request.body || {}) as any

function wrap(name: string, fn: (ctx: any, strapi: any) => Promise<any>) {
    return ({ strapi }: any) => async (ctx: any) => {
        try {
            const data = await fn(ctx, strapi)
            if (data !== undefined) ctx.body = { data }
        } catch (err: any) {
            const msg = err?.message || 'error'
            if (err instanceof ApplicationError) return ctx.badRequest(msg)
            strapi.log.error(`[loyalty/${name}] ${msg}`)
            return ctx.internalServerError(msg)
        }
    }
}

const phoneOf = (ctx: any) => {
    const p = String(body(ctx).phone || '')
    if (p.replace(/\D/g, '').length < 9) throw new ApplicationError('phone is required')
    return p
}

const handlers: Record<string, (ctx: any, strapi: any) => Promise<any>> = {
    // Публичные (сайт)
    config: async (_ctx, s) => svc(s).publicConfig(),
    me: async (ctx, s) => svc(s).meByPhone(phoneOf(ctx)),
    otp: async (ctx, s) => svc(s).requestOtp(phoneOf(ctx)),
    checkOtp: async (ctx, s) => ({ ok: svc(s).checkOtp(phoneOf(ctx), String(body(ctx).code || '')) }),
    quote: async (ctx, s) => {
        const b = body(ctx)
        return svc(s).quote({
            phone: phoneOf(ctx), total: Number(b.total) || 0,
            spendPoints: Number(b.spendPoints) || 0, referralCode: b.referralCode || null,
        })
    },

    // Админка
    getSettings: async (_ctx, s) => svc(s).settings(),
    saveSettings: async (ctx, s) => svc(s).saveSettings(body(ctx)),
    clientLoyalty: async (ctx, s) => svc(s).clientLoyalty(String(ctx.params.documentId)),
    adjust: async (ctx, s) => {
        const b = body(ctx)
        return svc(s).adjust(String(ctx.params.documentId), Number(b.amount), String(b.comment || ''), ctx.state.employee)
    },
    runJobs: async (_ctx, s) => ({
        daily: await svc(s).runDaily(new Date(), true),
        reminders: await svc(s).runReminders(new Date(), true),
    }),
}

export default ({ strapi }: any) =>
    Object.fromEntries(Object.entries(handlers).map(([name, fn]) => [name, wrap(name, fn)({ strapi })]))
