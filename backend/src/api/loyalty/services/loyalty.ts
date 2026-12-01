/**
 * Лояльность: кешбэк баллами, «Приведи друга», подарок ко дню рождения, уведомления о статусах
 * заказа и оценка после доставки, напоминание «супы заканчиваются».
 *
 * Баланс клиента — сумма движений `loyalty-entry` (начисления +, списания −). Каждое движение
 * с ключом идемпотентности: повторное событие (дубль статуса, повторный прогон планировщика)
 * второй раз ничего не начислит.
 *
 * Списывать баллы можно только с подтверждением через Telegram: на сайте — кодом, который бот
 * присылает в привязанный чат; в боте — сам привязанный чат. Привязка чата к клиенту — только по
 * номеру, которым человек поделился кнопкой «Отправить мой номер» (Telegram гарантирует, что номер его).
 */

import type { Core } from '@strapi/strapi'
import { errors } from '@strapi/utils'
import { createHash, randomInt } from 'node:crypto'
import { tashkentToday } from '../../../utils/finance-dates'
import {
    earnAmount, giftRemainder, makeReferralCode, maxSpendable, nextBirthday, normalizeReferralCode, reminderDue,
} from '../../../utils/loyalty-math'
import { getShopBotStatus, sendToChat } from '../../../bot'

const { ApplicationError } = errors

const SETTINGS = 'api::loyalty-setting.loyalty-setting' as const
const ENTRY = 'api::loyalty-entry.loyalty-entry' as const
const CLIENT = 'api::client.client' as const
const ORDER = 'api::order.order' as const

export const LOYALTY_DEFAULTS = {
    cashbackEnabled: true,
    cashbackPercent: 5,
    maxSpendPercent: 30,
    referralEnabled: true,
    referralFriendDiscount: 20000,
    referralReward: 20000,
    birthdayEnabled: true,
    birthdayGift: 40000,
    birthdayDaysBefore: 3,
    birthdayValidDays: 14,
    statusNotifications: true,
    feedbackEnabled: true,
    remindersEnabled: true,
    reminderHour: 11,
    reminderMinOrders: 2,
}
export type LoyaltySettings = typeof LOYALTY_DEFAULTS

const INT_LIMITS: Partial<Record<keyof LoyaltySettings, [number, number]>> = {
    cashbackPercent: [0, 50], maxSpendPercent: [0, 100],
    referralFriendDiscount: [0, 10_000_000], referralReward: [0, 10_000_000],
    birthdayGift: [0, 10_000_000], birthdayDaysBefore: [0, 30], birthdayValidDays: [1, 90],
    reminderHour: [0, 23], reminderMinOrders: [2, 20],
}

export function normalizePhone(input: string): string {
    return '+998' + String(input || '').replace(/\D/g, '').slice(-9)
}

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
export const fmtSum = (n: number) => Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' сум'
export const fmtPts = (n: number) => Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')

function siteUrl() {
    return (process.env.PUBLIC_SITE_URL || 'https://soup-pack.uz').replace(/\/$/, '')
}

// Коды подтверждения списания — в памяти процесса (живут 10 минут).
type Otp = { hash: string; expires: number; attempts: number; sentAt: number }
const otps = new Map<string, Otp>()
const hashCode = (phone: string, code: string) => createHash('sha256').update(phone + ':' + code).digest('hex')

/** Ключи-флажки «уже выполнено сегодня» для планировщика. */
async function onceADay(strapi: any, key: string, today: string): Promise<boolean> {
    const store = strapi.store({ type: 'api', name: 'loyalty' })
    const last = await store.get({ key })
    if (last === today) return false
    await store.set({ key, value: today })
    return true
}

export default ({ strapi }: { strapi: Core.Strapi }) => ({
    // ─────────── Настройки ───────────

    async settings(): Promise<LoyaltySettings> {
        const row = await strapi.db.query(SETTINGS).findOne({ where: {} })
        const out: any = { ...LOYALTY_DEFAULTS }
        if (row) for (const k of Object.keys(LOYALTY_DEFAULTS)) if (row[k] != null) out[k] = row[k]
        return out
    },

    async saveSettings(patch: any): Promise<LoyaltySettings> {
        const data: Record<string, any> = {}
        for (const [k, def] of Object.entries(LOYALTY_DEFAULTS)) {
            if (!(k in (patch || {}))) continue
            if (typeof def === 'boolean') data[k] = Boolean(patch[k])
            else {
                const [lo, hi] = INT_LIMITS[k as keyof LoyaltySettings] ?? [0, 1e9]
                data[k] = Math.max(lo, Math.min(hi, Math.round(Number(patch[k]) || 0)))
            }
        }
        const row = await strapi.db.query(SETTINGS).findOne({ where: {} })
        if (row) await strapi.db.query(SETTINGS).update({ where: { id: row.id }, data })
        else await strapi.db.query(SETTINGS).create({ data: { ...data, publishedAt: new Date() } })
        return this.settings()
    },

    /** Что можно показать на сайте всем: условия программы и бот для привязки. */
    async publicConfig() {
        const s = await this.settings()
        const bot = getShopBotStatus()
        return {
            cashbackEnabled: s.cashbackEnabled, cashbackPercent: s.cashbackPercent, maxSpendPercent: s.maxSpendPercent,
            referralEnabled: s.referralEnabled, referralFriendDiscount: s.referralFriendDiscount, referralReward: s.referralReward,
            birthdayEnabled: s.birthdayEnabled, birthdayGift: s.birthdayGift,
            botUsername: bot.state === 'running' ? bot.username ?? null : null,
        }
    },

    // ─────────── Баланс и движения ───────────

    async balance(clientId: number): Promise<number> {
        const rows = await strapi.db.query(ENTRY).findMany({
            where: { client: { id: clientId } } as any, select: ['amount'], limit: 100000,
        })
        return rows.reduce((s: number, r: any) => s + Number(r.amount || 0), 0)
    },

    async entries(clientId: number, limit = 50) {
        return strapi.db.query(ENTRY).findMany({
            where: { client: { id: clientId } } as any,
            populate: { order: { select: ['id', 'code'] }, createdByEmployee: { select: ['id', 'fullName'] } } as any,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] as any,
            limit,
        })
    },

    /** Добавить движение. С ключом — идемпотентно: повтор вернёт null. */
    async addEntry(e: {
        clientId: number; kind: string; amount: number; orderId?: number | null; comment?: string | null
        expiresAt?: Date | null; key?: string | null; employeeId?: number | null
    }) {
        if (e.key) {
            const existing = await strapi.db.query(ENTRY).findOne({ where: { idempotencyKey: e.key }, select: ['id'] })
            if (existing) return null
        }
        return strapi.db.query(ENTRY).create({
            data: {
                kind: e.kind, amount: Math.round(e.amount), comment: e.comment ? String(e.comment).slice(0, 250) : null,
                expiresAt: e.expiresAt ?? null, idempotencyKey: e.key ?? null,
                client: e.clientId, order: e.orderId ?? null, createdByEmployee: e.employeeId ?? null,
                publishedAt: new Date(),
            },
        })
    },

    async ensureReferralCode(clientId: number): Promise<string> {
        const c = await strapi.db.query(CLIENT).findOne({ where: { id: clientId }, select: ['id', 'referralCode'] })
        if (c?.referralCode) return c.referralCode
        for (let i = 0; i < 20; i++) {
            const code = makeReferralCode()
            const taken = await strapi.db.query(CLIENT).findOne({ where: { referralCode: code }, select: ['id'] })
            if (taken) continue
            await strapi.db.query(CLIENT).update({ where: { id: clientId }, data: { referralCode: code } })
            return code
        }
        throw new Error('cannot generate referral code')
    },

    referralLinks(code: string) {
        const bot = getShopBotStatus()
        return {
            site: `${siteUrl()}/?ref=${code}`,
            bot: bot.state === 'running' && bot.username ? `https://t.me/${bot.username}?start=ref_${code}` : null,
        }
    },

    /** Кабинет клиента на сайте (вход по номеру, как и история заказов). */
    async meByPhone(phoneRaw: string) {
        const phone = normalizePhone(phoneRaw)
        const c = await strapi.db.query(CLIENT).findOne({
            where: { phone }, select: ['id', 'fullName', 'birthDate', 'telegramLinkedAt', 'referralCode', 'marketingOptOut'],
            populate: { referredBy: { select: ['id'] } } as any,
        })
        const s = await this.settings()
        if (!c) return { found: false, balance: 0, entries: [], settings: await this.publicConfig() }
        const [balance, entries, code, ordersCount, invited] = await Promise.all([
            this.balance(c.id),
            this.entries(c.id, 30),
            this.ensureReferralCode(c.id),
            strapi.db.query(ORDER).count({ where: { client: { id: c.id }, status: { $ne: 'canceled' } } as any }),
            strapi.db.query(CLIENT).count({ where: { referredBy: { id: c.id } } as any }),
        ])
        const now = Date.now()
        const gifts = (entries as any[]).filter((e) => e.kind === 'birthday' && e.expiresAt && +new Date(e.expiresAt) > now)
        return {
            found: true,
            balance,
            telegramLinked: !!c.telegramLinkedAt,
            birthDate: c.birthDate ?? null,
            referralCode: code,
            referralLinks: this.referralLinks(code),
            invitedCount: invited,
            canUseReferral: s.referralEnabled && ordersCount === 0 && !c.referredBy,
            giftExpiresAt: gifts[0]?.expiresAt ?? null,
            entries: (entries as any[]).map((e) => ({
                id: e.id, kind: e.kind, amount: e.amount, comment: e.comment, createdAt: e.createdAt,
                expiresAt: e.expiresAt, orderCode: e.order?.code ?? null,
            })),
            settings: await this.publicConfig(),
        }
    },

    // ─────────── Подтверждение списания (сайт) ───────────

    async requestOtp(phoneRaw: string) {
        const phone = normalizePhone(phoneRaw)
        const c = await strapi.db.query(CLIENT).findOne({ where: { phone }, select: ['id', 'telegramChatId'] })
        if (!c?.telegramChatId) throw new ApplicationError('TELEGRAM_NOT_LINKED')
        const prev = otps.get(phone)
        if (prev && Date.now() - prev.sentAt < 60_000) throw new ApplicationError('OTP_TOO_OFTEN')
        const code = String(randomInt(1000, 10000))
        const sent = await sendToChat(c.telegramChatId,
            `🔐 Код для оплаты баллами: <b>${code}</b>\nДействует 10 минут. Если это не вы — просто проигнорируйте.`)
        if (!sent) throw new ApplicationError('BOT_OFFLINE')
        otps.set(phone, { hash: hashCode(phone, code), expires: Date.now() + 10 * 60_000, attempts: 0, sentAt: Date.now() })
        return { sent: true }
    },

    /** Проверить код (не сжигает его — сжигается при оформлении заказа). */
    checkOtp(phoneRaw: string, code: string, consume = false): boolean {
        const phone = normalizePhone(phoneRaw)
        const o = otps.get(phone)
        if (!o || o.expires < Date.now() || o.attempts >= 5) return false
        if (o.hash !== hashCode(phone, String(code || '').trim())) { o.attempts++; return false }
        if (consume) otps.delete(phone)
        return true
    },

    // ─────────── Скидки при оформлении ───────────

    /**
     * Расчёт баллов и скидки «от друга» для суммы заказа `total` (без доставки).
     * Скидка «от друга» — только на самый первый заказ нового клиента, по чужому коду.
     */
    async prepareOrder(input: {
        clientId: number | null; total: number; spendPoints?: number | null; referralCode?: string | null; verified: boolean
    }) {
        const s = await this.settings()
        const res = { pointsUsed: 0, referralDiscount: 0, referrerId: null as number | null, referralError: null as string | null }
        let remaining = Math.max(0, Math.round(input.total))

        const code = normalizeReferralCode(input.referralCode)
        if (code && s.referralEnabled && s.referralFriendDiscount > 0) {
            const referrer = await strapi.db.query(CLIENT).findOne({ where: { referralCode: code }, select: ['id'] })
            if (!referrer) res.referralError = 'REFERRAL_NOT_FOUND'
            else if (input.clientId && referrer.id === input.clientId) res.referralError = 'REFERRAL_OWN'
            else {
                const prior = input.clientId
                    ? await strapi.db.query(ORDER).count({ where: { client: { id: input.clientId }, status: { $ne: 'canceled' } } as any })
                    : 0
                if (prior > 0) res.referralError = 'REFERRAL_NOT_FIRST'
                else {
                    res.referralDiscount = Math.min(s.referralFriendDiscount, remaining)
                    res.referrerId = referrer.id
                    remaining -= res.referralDiscount
                }
            }
        }

        const want = Math.max(0, Math.floor(Number(input.spendPoints) || 0))
        if (want > 0) {
            if (!input.verified) throw new ApplicationError('OTP_REQUIRED')
            if (!input.clientId) throw new ApplicationError('NOT_ENOUGH_POINTS')
            const balance = await this.balance(input.clientId)
            const cap = maxSpendable(remaining, balance, s.maxSpendPercent)
            res.pointsUsed = Math.min(want, cap)
        }
        return res
    },

    /** После создания заказа: списать баллы и запомнить, кто пригласил. */
    async commitOrder(orderId: number, clientId: number, prep: { pointsUsed: number; referrerId: number | null }, code: string) {
        if (prep.pointsUsed > 0) {
            await this.addEntry({
                clientId, kind: 'spend', amount: -prep.pointsUsed, orderId,
                comment: `Оплата заказа ${code}`, key: `spend:${orderId}`,
            })
        }
        if (prep.referrerId) {
            await strapi.db.query(CLIENT).update({ where: { id: clientId }, data: { referredBy: prep.referrerId } })
        }
    },

    /** Предпросмотр для чекаута сайта. */
    async quote(input: { phone: string; total: number; spendPoints?: number; referralCode?: string | null }) {
        const s = await this.settings()
        const phone = normalizePhone(input.phone)
        const c = await strapi.db.query(CLIENT).findOne({ where: { phone }, select: ['id', 'telegramChatId'] })
        const prep = await this.prepareOrder({
            clientId: c?.id ?? null, total: input.total, spendPoints: 0, referralCode: input.referralCode, verified: false,
        })
        const balance = c ? await this.balance(c.id) : 0
        const afterReferral = Math.max(0, Math.round(input.total) - prep.referralDiscount)
        const maxSpend = maxSpendable(afterReferral, balance, s.maxSpendPercent)
        const spend = Math.min(maxSpend, Math.max(0, Math.floor(Number(input.spendPoints) || 0)))
        const payable = afterReferral - spend
        return {
            balance,
            maxSpend,
            spend,
            telegramLinked: !!c?.telegramChatId,
            referralDiscount: prep.referralDiscount,
            referralError: prep.referralError,
            payable,
            earn: s.cashbackEnabled ? earnAmount(payable, s.cashbackPercent) : 0,
            settings: await this.publicConfig(),
        }
    },

    // ─────────── События заказа: уведомления, начисление, возврат ───────────

    async onOrderEvent(orderId: number, kind: string, payload: any) {
        if (kind !== 'created' && kind !== 'status_changed') return
        const s = await this.settings()
        const o = await strapi.db.query(ORDER).findOne({
            where: { id: orderId },
            select: ['id', 'code', 'status', 'total', 'pointsUsed', 'pointsEarned', 'telegramChatId', 'source', 'cancelReason'],
            populate: { client: { select: ['id', 'fullName', 'telegramChatId'], populate: { referredBy: { select: ['id', 'telegramChatId'] } } } } as any,
        })
        if (!o) return
        const client = (o as any).client
        const chat: string | null = o.telegramChatId || client?.telegramChatId || null
        const code = esc(o.code)
        const notify = (text: string, kb?: any) => (chat && s.statusNotifications ? sendToChat(chat, text, kb) : Promise.resolve(false))

        if (kind === 'created') {
            // Бот сам отвечает на заказ из Telegram; сообщаем о заказах с сайта и от операторов.
            if (o.source !== 'telegram') {
                await notify(`🧾 Заказ <b>${code}</b> принят — ${fmtSum(Number(o.total))}.\nМы позвоним, чтобы подтвердить.`)
            }
            return
        }

        const to = payload?.to
        if (to === 'accepted') await notify(`✅ Заказ <b>${code}</b> подтверждён — готовим.`)
        else if (to === 'in_progress') await notify(`🚗 Заказ <b>${code}</b> в пути.`)
        else if (to === 'canceled') {
            let refunded = 0
            if (client?.id && Number(o.pointsUsed) > 0) {
                const row = await this.addEntry({
                    clientId: client.id, kind: 'refund', amount: Number(o.pointsUsed), orderId,
                    comment: `Возврат за отменённый заказ ${o.code}`, key: `refund:${orderId}`,
                })
                if (row) refunded = Number(o.pointsUsed)
            }
            await notify(`✖ Заказ <b>${code}</b> отменён${o.cancelReason ? `: ${esc(o.cancelReason)}` : ''}.` +
                (refunded ? `\nВернули ${fmtPts(refunded)} баллов.` : ''))
        } else if (to === 'done') {
            let earned = 0
            if (client?.id && s.cashbackEnabled) {
                const amount = earnAmount(Number(o.total), s.cashbackPercent)
                if (amount > 0) {
                    const row = await this.addEntry({
                        clientId: client.id, kind: 'earn', amount, orderId,
                        comment: `Кешбэк ${s.cashbackPercent}% за заказ ${o.code}`, key: `earn:${orderId}`,
                    })
                    if (row) {
                        earned = amount
                        await strapi.db.query(ORDER).update({ where: { id: orderId }, data: { pointsEarned: amount } })
                    }
                }
            }
            // Друг сделал первый заказ — награда пригласившему (один раз на друга).
            const referrer = client?.referredBy
            if (referrer?.id && s.referralEnabled && s.referralReward > 0) {
                const doneCount = await strapi.db.query(ORDER).count({ where: { client: { id: client.id }, status: 'done' } as any })
                if (doneCount === 1) {
                    const row = await this.addEntry({
                        clientId: referrer.id, kind: 'referral', amount: s.referralReward, orderId,
                        comment: `Друг сделал первый заказ`, key: `referral:${client.id}`,
                    })
                    if (row && referrer.telegramChatId) {
                        await sendToChat(referrer.telegramChatId,
                            `🎉 Ваш друг сделал первый заказ — дарим <b>${fmtPts(s.referralReward)}</b> баллов!`)
                    }
                }
            }
            const balance = client?.id ? await this.balance(client.id) : 0
            const kb = s.feedbackEnabled ? {
                inline_keyboard: [[
                    { text: '👍 Вкусно', callback_data: `fb:${orderId}:up` },
                    { text: '👎 Есть замечания', callback_data: `fb:${orderId}:down` },
                ]],
            } : undefined
            await notify(
                `🍲 Заказ <b>${code}</b> доставлен. Приятного аппетита!` +
                (earned ? `\n🎁 Начислили <b>${fmtPts(earned)}</b> баллов, на счёте ${fmtPts(balance)}.` : '') +
                (kb ? '\n\nКак вам супы?' : ''),
                kb,
            )
        }
    },

    // ─────────── Telegram ───────────

    /** Привязать чат к клиенту по номеру, подтверждённому Telegram. Один чат — один клиент. */
    async linkTelegram(chatId: string, phoneRaw: string, names: { fullName?: string | null; username?: string | null }) {
        const phone = normalizePhone(phoneRaw)
        let c = await strapi.db.query(CLIENT).findOne({ where: { phone } })
        if (!c) {
            c = await strapi.db.query(CLIENT).create({
                data: { phone, fullName: names.fullName || '', source: 'telegram', publishedAt: new Date() },
            })
        }
        const others = await strapi.db.query(CLIENT).findMany({ where: { telegramChatId: String(chatId) }, select: ['id'] })
        for (const x of others as any[]) {
            if (x.id !== c.id) await strapi.db.query(CLIENT).update({ where: { id: x.id }, data: { telegramChatId: null, telegramLinkedAt: null } })
        }
        await strapi.db.query(CLIENT).update({
            where: { id: c.id },
            data: {
                telegramChatId: String(chatId),
                telegramLinkedAt: c.telegramChatId === String(chatId) && c.telegramLinkedAt ? c.telegramLinkedAt : new Date(),
                ...(c.fullName ? {} : { fullName: names.fullName || '' }),
                ...(names.username ? { telegramUsername: names.username } : {}),
            },
        })
        await this.ensureReferralCode(c.id)
        return c.id as number
    },

    async clientByChat(chatId: string) {
        return strapi.db.query(CLIENT).findOne({
            where: { telegramChatId: String(chatId) },
            select: ['id', 'phone', 'fullName', 'referralCode', 'marketingOptOut'],
        })
    },

    async chatInfo(chatId: string) {
        const s = await this.settings()
        const c = await this.clientByChat(chatId)
        if (!c) return { linked: false as const, settings: s }
        const [balance, code] = await Promise.all([this.balance(c.id), this.ensureReferralCode(c.id)])
        return { linked: true as const, clientId: c.id as number, phone: c.phone as string, balance, referralCode: code, links: this.referralLinks(code), settings: s }
    },

    /** Состав заказа клиента для кнопки «Повторить» в напоминании. */
    async repeatCart(chatId: string, orderCode: string) {
        const c = await this.clientByChat(chatId)
        const o = await strapi.db.query(ORDER).findOne({
            where: { code: orderCode },
            select: ['id', 'telegramChatId'],
            populate: { client: { select: ['id'] }, items: { populate: { product: { select: ['id', 'documentId'] } } } } as any,
        })
        if (!o) return null
        const mine = (c && (o as any).client?.id === c.id) || o.telegramChatId === String(chatId)
        if (!mine) return null
        const byDoc = new Map<string, number>()
        for (const it of (o as any).items || []) {
            const doc = it.product?.documentId
            if (doc) byDoc.set(doc, (byDoc.get(doc) || 0) + Number(it.qty || 0))
        }
        return [...byDoc.entries()].map(([documentId, qty]) => ({ documentId, qty }))
    },

    async saveFeedback(orderId: number, chatId: string, rating: 'up' | 'down' | null, comment?: string | null) {
        const o = await strapi.db.query(ORDER).findOne({
            where: { id: orderId }, select: ['id', 'telegramChatId'], populate: { client: { select: ['id', 'telegramChatId'] } } as any,
        })
        if (!o) return false
        const mine = o.telegramChatId === String(chatId) || (o as any).client?.telegramChatId === String(chatId)
        if (!mine) return false
        const data: any = { feedbackAt: new Date() }
        if (rating) data.feedbackRating = rating
        if (comment != null) data.feedbackComment = String(comment).slice(0, 2000)
        await strapi.db.query(ORDER).update({ where: { id: orderId }, data })
        try {
            await strapi.service('api::order.order').logEvent(orderId, 'feedback', { rating, comment: comment ?? undefined }, null)
        } catch { /* история — не критично */ }
        return true
    },

    async setOptOut(chatId: string, optOut: boolean) {
        const c = await this.clientByChat(chatId)
        if (!c) return false
        await strapi.db.query(CLIENT).update({ where: { id: c.id }, data: { marketingOptOut: optOut } })
        return true
    },

    // ─────────── Планировщик ───────────

    /** Раз в сутки: подарки ко дню рождения и сгорание подарков. */
    async runDaily(now = new Date(), force = false) {
        const today = tashkentToday(now)
        // Поздравления — днём (с 10:00 по Ташкенту), а не в полночь.
        const hour = Number(new Date(now.getTime() + 5 * 3600_000).toISOString().slice(11, 13))
        if (!force && hour < 10) return { birthdays: 0, expired: 0 }
        if (!force && !(await onceADay(strapi, 'daily', today))) return { birthdays: 0, expired: 0 }
        const s = await this.settings()
        let birthdays = 0
        if (s.birthdayEnabled && s.birthdayGift > 0) {
            const clients = await strapi.db.query(CLIENT).findMany({
                where: { birthDate: { $notNull: true } } as any,
                select: ['id', 'fullName', 'birthDate', 'telegramChatId'], limit: 100000,
            })
            for (const c of clients as any[]) {
                const nb = nextBirthday(String(c.birthDate), today)
                if (!nb || nb.daysUntil > s.birthdayDaysBefore) continue
                const expiresAt = new Date(`${nb.date}T23:59:59+05:00`)
                expiresAt.setUTCDate(expiresAt.getUTCDate() + s.birthdayValidDays)
                const row = await this.addEntry({
                    clientId: c.id, kind: 'birthday', amount: s.birthdayGift, expiresAt,
                    comment: `Подарок ко дню рождения ${nb.year}`, key: `birthday:${c.id}:${nb.year}`,
                })
                if (!row) continue
                birthdays++
                if (c.telegramChatId) {
                    const name = String(c.fullName || '').split(' ')[0]
                    await sendToChat(c.telegramChatId,
                        `🎂 ${name ? esc(name) + ', с' : 'С'} наступающим днём рождения!\n` +
                        `Дарим <b>${fmtPts(s.birthdayGift)}</b> баллов — ими можно оплатить заказ до ` +
                        `${expiresAt.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: 'Asia/Tashkent' })}.`,
                        { inline_keyboard: [[{ text: '🍲 Выбрать супы', callback_data: 'menu' }]] })
                }
            }
        }
        // Сгорание подарков: подарок тратится первым, сгорает непотраченный остаток.
        let expired = 0
        const gifts = await strapi.db.query(ENTRY).findMany({
            where: { kind: 'birthday', expiresAt: { $lt: now } } as any,
            populate: { client: { select: ['id'] } } as any, limit: 100000,
        })
        for (const g of (gifts as any[]).filter((x) => x.expiresAt && new Date(x.expiresAt) < now)) {
            const key = `expire:${g.id}`
            if (await strapi.db.query(ENTRY).findOne({ where: { idempotencyKey: key }, select: ['id'] })) continue
            const clientId = typeof g.client === 'object' ? g.client?.id : g.client
            if (!clientId) continue
            const after = await strapi.db.query(ENTRY).findMany({
                where: { client: { id: clientId }, createdAt: { $gt: g.createdAt }, kind: { $in: ['spend', 'refund'] } } as any,
                select: ['amount', 'kind', 'createdAt'], limit: 100000,
            })
            const spent = -(after as any[])
                .filter((e) => (e.kind === 'spend' || e.kind === 'refund') && new Date(e.createdAt) > new Date(g.createdAt))
                .reduce((sum: number, e: any) => sum + Number(e.amount || 0), 0)
            const remainder = giftRemainder(Number(g.amount), spent, await this.balance(clientId))
            await this.addEntry({ clientId, kind: 'expire', amount: -remainder, comment: 'Сгорел подарок ко дню рождения', key })
            if (remainder > 0) expired++
        }
        return { birthdays, expired }
    },

    /** Раз в сутки в заданный час: напоминания «супы заканчиваются». */
    async runReminders(now = new Date(), force = false) {
        const s = await this.settings()
        if (!s.remindersEnabled) return 0
        const hour = Number(new Date(now.getTime() + 5 * 3600_000).toISOString().slice(11, 13))
        if (!force && hour < s.reminderHour) return 0
        if (!force && !(await onceADay(strapi, 'reminders', tashkentToday(now)))) return 0
        const clients = await strapi.db.query(CLIENT).findMany({
            where: { telegramChatId: { $notNull: true }, marketingOptOut: { $ne: true } } as any,
            select: ['id', 'fullName', 'telegramChatId', 'lastReminderAt'], limit: 100000,
        })
        let sent = 0
        for (const c of clients as any[]) {
            const orders = await strapi.db.query(ORDER).findMany({
                where: { client: { id: c.id } } as any,
                select: ['id', 'code', 'status', 'createdAt', 'total'],
                populate: { items: { select: ['name', 'qty'] } } as any,
                orderBy: { createdAt: 'desc' }, limit: 20,
            })
            const r = reminderDue({ orders: orders as any[], now, lastReminderAt: c.lastReminderAt, minOrders: s.reminderMinOrders })
            if (!r.due) continue
            const last = (orders as any[]).find((o) => o.status === 'done')
            if (!last) continue
            const name = String(c.fullName || '').split(' ')[0]
            const lines = (last.items || []).slice(0, 8).map((i: any) => `• ${esc(i.name)} × ${i.qty}`).join('\n')
            const ok = await sendToChat(c.telegramChatId,
                `${name ? esc(name) + ', п' : 'П'}рошло ${r.daysSince} ${r.daysSince % 10 === 1 && r.daysSince % 100 !== 11 ? 'день' : 'дн.'} с прошлого заказа — похоже, супы заканчиваются 🙂\n\n` +
                `Повторим?\n${lines}\nПримерно ${fmtSum(Number(last.total))}`,
                { inline_keyboard: [
                    [{ text: '🔁 Повторить заказ', callback_data: `rep:${last.code}` }],
                    [{ text: '📋 Меню', callback_data: 'menu' }, { text: '🔕 Не напоминать', callback_data: 'optout' }],
                ] })
            if (ok) {
                sent++
                await strapi.db.query(CLIENT).update({ where: { id: c.id }, data: { lastReminderAt: now } })
            }
        }
        if (sent) strapi.log.info(`[loyalty] напоминаний отправлено: ${sent}`)
        return sent
    },

    // ─────────── Админка ───────────

    async clientLoyalty(clientDocumentId: string) {
        const c = await strapi.db.query(CLIENT).findOne({
            where: { documentId: clientDocumentId },
            select: ['id', 'referralCode', 'telegramLinkedAt', 'marketingOptOut', 'lastReminderAt'],
            populate: { referredBy: { select: ['id', 'documentId', 'fullName', 'phone'] } } as any,
        })
        if (!c) throw new ApplicationError('client not found')
        const [balance, entries, invited] = await Promise.all([
            this.balance(c.id),
            this.entries(c.id, 100),
            strapi.db.query(CLIENT).findMany({ where: { referredBy: { id: c.id } } as any, select: ['id', 'documentId', 'fullName', 'phone'], limit: 200 }),
        ])
        return {
            balance, entries, invited,
            referralCode: c.referralCode ?? null,
            referredBy: (c as any).referredBy ?? null,
            telegramLinkedAt: c.telegramLinkedAt ?? null,
            marketingOptOut: !!c.marketingOptOut,
            lastReminderAt: c.lastReminderAt ?? null,
        }
    },

    async adjust(clientDocumentId: string, amount: number, comment: string, employee: { id: number }) {
        const c = await strapi.db.query(CLIENT).findOne({ where: { documentId: clientDocumentId }, select: ['id'] })
        if (!c) throw new ApplicationError('client not found')
        const n = Math.round(Number(amount))
        if (!n) throw new ApplicationError('amount required')
        if (!String(comment || '').trim()) throw new ApplicationError('reason required')
        if (n < 0 && (await this.balance(c.id)) + n < 0) throw new ApplicationError('NOT_ENOUGH_POINTS')
        await this.addEntry({ clientId: c.id, kind: 'adjust', amount: n, comment, employeeId: employee.id })
        return this.clientLoyalty(clientDocumentId)
    },
})
