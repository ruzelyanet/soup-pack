import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeStrapi } from './helpers/fake-strapi'
import {
    earnAmount, giftRemainder, makeReferralCode, maxSpendable, median, nextBirthday, normalizeReferralCode, reminderDue,
} from '../src/utils/loyalty-math'

vi.mock('@strapi/strapi', () => ({
    factories: { createCoreService: (_uid: string, fn: any) => fn },
}))
// Telegram в тестах не нужен: перехватываем отправку.
const sent: Array<{ chatId: string; text: string; kb?: any }> = []
vi.mock('../src/bot', () => ({
    sendToChat: async (chatId: string, text: string, kb?: any) => { sent.push({ chatId: String(chatId), text, kb }); return true },
    getShopBotStatus: () => ({ state: 'running', username: 'souppack_bot' }),
}))

import loyaltyFactory from '../src/api/loyalty/services/loyalty'

describe('математика лояльности', () => {
    it('кешбэк и лимит списания', () => {
        expect(earnAmount(147000, 5)).toBe(7350)
        expect(earnAmount(0, 5)).toBe(0)
        expect(maxSpendable(100000, 50000, 30)).toBe(30000)
        expect(maxSpendable(100000, 12000, 30)).toBe(12000)
        expect(maxSpendable(100000, 12000, 0)).toBe(0)
    })

    it('ближайший день рождения, включая 29 февраля', () => {
        expect(nextBirthday('1990-12-04', '2026-12-01')).toEqual({ date: '2026-12-04', daysUntil: 3, year: 2026 })
        expect(nextBirthday('1990-11-30', '2026-12-01')).toEqual({ date: '2027-11-30', daysUntil: 364, year: 2027 })
        expect(nextBirthday('2000-02-29', '2027-02-01')?.date).toBe('2027-02-28')
        expect(nextBirthday('2000-02-29', '2028-02-01')?.date).toBe('2028-02-29')
        expect(nextBirthday('мусор', '2026-12-01')).toBeNull()
    })

    it('медиана', () => {
        expect(median([7, 14, 10])).toBe(10)
        expect(median([7, 9])).toBe(8)
    })

    it('ритм заказов: напоминаем вовремя, один раз за цикл, не при активном заказе', () => {
        const now = new Date('2026-12-01T06:00:00Z')
        const day = (d: string) => ({ createdAt: `2026-${d}T08:00:00Z`, status: 'done' })
        const orders = [day('10-27'), day('11-03'), day('11-10'), day('11-24')]  // ритм ~7 дней, последний 7 дней назад
        expect(reminderDue({ orders, now, minOrders: 2 }).due).toBe(true)
        expect(reminderDue({ orders, now, minOrders: 2, lastReminderAt: '2026-11-30T06:00:00Z' }).reason).toBe('уже напоминали в этом цикле')
        expect(reminderDue({ orders: [...orders, { createdAt: '2026-11-30T08:00:00Z', status: 'new' }], now, minOrders: 2 }).due).toBe(false)
        expect(reminderDue({ orders: [day('11-24')], now, minOrders: 2 }).reason).toBe('мало заказов')
        expect(reminderDue({ orders, now: new Date('2026-11-27T06:00:00Z'), minOrders: 2 }).reason).toBe('рано')
        expect(reminderDue({ orders, now: new Date('2027-02-01T06:00:00Z'), minOrders: 2 }).reason).toBe('давно не заказывал')
    })

    it('реферальный код и остаток подарка', () => {
        expect(makeReferralCode()).toMatch(/^[A-HJ-NP-Z2-9]{6}$/)
        expect(normalizeReferralCode(' ab-c3d5 ')).toBe('ABC3D5')
        expect(normalizeReferralCode('x')).toBeNull()
        expect(giftRemainder(40000, 15000, 100000)).toBe(25000)
        expect(giftRemainder(40000, 50000, 100000)).toBe(0)
        expect(giftRemainder(40000, 0, 10000)).toBe(10000)
    })
})

describe('сервис лояльности', () => {
    const CLIENT = 'api::client.client'
    const ORDER = 'api::order.order'
    const ENTRY = 'api::loyalty-entry.loyalty-entry'
    let fake: ReturnType<typeof createFakeStrapi>
    let svc: any
    const balance = (clientId: number) => fake.table(ENTRY)
        .filter((e) => (e.client?.id ?? e.client) === clientId)
        .reduce((s, e) => s + e.amount, 0)

    beforeEach(() => {
        sent.length = 0
        fake = createFakeStrapi()
        fake.register(ORDER, { logEvent: vi.fn(async () => {}) })
        fake.seed(CLIENT, [
            { id: 1, phone: '+998901111111', fullName: 'Азиз Каримов', telegramChatId: '100', referralCode: 'AZIZ22' },
            { id: 2, phone: '+998902222222', fullName: 'Друг', telegramChatId: '200' },
        ])
        svc = (loyaltyFactory as any)({ strapi: fake.strapi })
    })

    it('списание баллов: только с подтверждением и не больше лимита', async () => {
        await svc.addEntry({ clientId: 1, kind: 'adjust', amount: 50000 })
        await expect(svc.prepareOrder({ clientId: 1, total: 100000, spendPoints: 10000, verified: false })).rejects.toThrow('OTP_REQUIRED')
        const p = await svc.prepareOrder({ clientId: 1, total: 100000, spendPoints: 99999, verified: true })
        expect(p.pointsUsed).toBe(30000)
        await svc.commitOrder(10, 1, p, 'SP-1')
        expect(balance(1)).toBe(20000)
        await svc.commitOrder(10, 1, p, 'SP-1') // повтор — без двойного списания
        expect(balance(1)).toBe(20000)
    })

    it('скидка от друга: чужой код, только первый заказ, не свой', async () => {
        fake.seed(CLIENT, [{ id: 3, phone: '+998903333333' }])
        const p = await svc.prepareOrder({ clientId: 3, total: 100000, referralCode: 'aziz22', verified: false })
        expect(p).toMatchObject({ referralDiscount: 20000, referrerId: 1, referralError: null })
        expect((await svc.prepareOrder({ clientId: 1, total: 100000, referralCode: 'AZIZ22', verified: false })).referralError).toBe('REFERRAL_OWN')
        expect((await svc.prepareOrder({ clientId: 3, total: 100000, referralCode: 'NOPE99', verified: false })).referralError).toBe('REFERRAL_NOT_FOUND')
        fake.seed(ORDER, [{ id: 50, client: { id: 3 }, status: 'done' }])
        expect((await svc.prepareOrder({ clientId: 3, total: 100000, referralCode: 'AZIZ22', verified: false })).referralError).toBe('REFERRAL_NOT_FIRST')
    })

    it('доставлен: кешбэк клиенту, награда пригласившему один раз, сообщения в Telegram', async () => {
        fake.table(CLIENT)[1].referredBy = { id: 1, telegramChatId: '100' }
        fake.seed(ORDER, [{ id: 70, code: 'SP-70', status: 'done', total: 100000, pointsUsed: 0, client: fake.table(CLIENT)[1] }])
        await svc.onOrderEvent(70, 'status_changed', { to: 'done' })
        expect(balance(2)).toBe(5000)
        expect(balance(1)).toBe(20000)
        expect(fake.table(ORDER)[0].pointsEarned).toBe(5000)
        const toFriend = sent.find((m) => m.chatId === '200')!
        expect(toFriend.text).toContain('доставлен')
        expect(toFriend.kb.inline_keyboard[0].map((b: any) => b.callback_data)).toEqual(['fb:70:up', 'fb:70:down'])
        expect(sent.find((m) => m.chatId === '100')!.text).toContain('Ваш друг сделал первый заказ')
        await svc.onOrderEvent(70, 'status_changed', { to: 'done' }) // повтор события
        expect(balance(2)).toBe(5000)
        expect(balance(1)).toBe(20000)
    })

    it('отмена: списанные баллы возвращаются', async () => {
        await svc.addEntry({ clientId: 1, kind: 'spend', amount: -15000, key: 'spend:80' })
        fake.seed(ORDER, [{ id: 80, code: 'SP-80', status: 'canceled', total: 50000, pointsUsed: 15000, cancelReason: 'нет дома', client: fake.table(CLIENT)[0] }])
        await svc.onOrderEvent(80, 'status_changed', { to: 'canceled' })
        expect(balance(1)).toBe(0)
        expect(sent[0].text).toContain('Вернули 15 000 баллов')
    })

    it('день рождения: подарок за N дней один раз в год, сгорание непотраченного остатка', async () => {
        fake.table(CLIENT)[0].birthDate = '1990-12-03'
        const now = new Date('2026-12-01T07:00:00Z')
        expect(await svc.runDaily(now, true)).toMatchObject({ birthdays: 1 })
        expect(balance(1)).toBe(40000)
        expect(sent[0].text).toContain('днём рождения')
        expect((await svc.runDaily(now, true)).birthdays).toBe(0)
        // потратил 10 000 после подарка, потом подарок сгорел
        const gift = fake.table(ENTRY).find((e) => e.kind === 'birthday')!
        await svc.addEntry({ clientId: 1, kind: 'spend', amount: -10000 })
        fake.table(ENTRY).at(-1)!.createdAt = new Date(gift.createdAt.getTime() + 1000)
        const later = new Date(gift.expiresAt.getTime() + 3600_000)
        expect((await svc.runDaily(later, true)).expired).toBe(1)
        expect(balance(1)).toBe(0)
    })

    it('привязка чата: один чат — один клиент, новый клиент создаётся', async () => {
        await svc.linkTelegram('100', '+998 90 777 77 77', { fullName: 'Новый' })
        const created = fake.table(CLIENT).find((c) => c.phone === '+998907777777')!
        expect(created.telegramChatId).toBe('100')
        expect(fake.table(CLIENT)[0].telegramChatId).toBe(null) // со старого клиента отвязан
        expect(created.referralCode).toMatch(/^[A-Z2-9]{6}$/)
    })

    it('код подтверждения: без привязанного Telegram нельзя, неверный код не проходит', async () => {
        fake.seed(CLIENT, [{ id: 4, phone: '+998904444444' }])
        await expect(svc.requestOtp('904444444')).rejects.toThrow('TELEGRAM_NOT_LINKED')
        await svc.requestOtp('901111111')
        const code = sent[0].text.match(/<b>(\d{4})<\/b>/)![1]
        expect(svc.checkOtp('+998901111111', '0000')).toBe(false)
        expect(svc.checkOtp('+998901111111', code)).toBe(true)
        expect(svc.checkOtp('+998901111111', code, true)).toBe(true)
        expect(svc.checkOtp('+998901111111', code)).toBe(false) // сожжён
        await expect(svc.requestOtp('901111111')).resolves.toEqual({ sent: true }) // после сжигания — снова можно? нет: лимит раз в минуту
    })
})
