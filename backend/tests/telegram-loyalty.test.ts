import { describe, it, expect, beforeEach, vi } from 'vitest'
import * as t from '../src/bot/texts'
import { ShopBot, BTN } from '../src/bot/bot'
import { MemorySessionStore } from '../src/bot/session'
import type { CatalogPort, PlaceOrderInput } from '../src/bot/catalog'
import type { LoyaltyPort } from '../src/bot/loyalty'
import type { TgUpdate } from '../src/bot/api'

type Call = { method: string; args: any[] }
class FakeApi {
    calls: Call[] = []
    private rec(method: string, args: any[]) {
        this.calls.push({ method, args })
        return Promise.resolve({ message_id: 1, chat: { id: args[0], type: 'private' }, date: 0 })
    }
    sendMessage(...a: any[]) { return this.rec('sendMessage', a) }
    sendChatAction(...a: any[]) { return this.rec('sendChatAction', a) }
    editMessageText(...a: any[]) { return this.rec('editMessageText', a) }
    editMessageReplyMarkup(...a: any[]) { return this.rec('editMessageReplyMarkup', a) }
    answerCallbackQuery(...a: any[]) { return this.rec('answerCallbackQuery', a) }
    sendContact(...a: any[]) { return this.rec('sendContact', a) }
    texts() { return this.calls.filter((c) => c.method === 'sendMessage').map((c) => String(c.args[1])) }
    lastText() { return this.texts().at(-1) || '' }
    lastMarkup() { return [...this.calls].reverse().find((c) => c.method === 'sendMessage')?.args[2]?.reply_markup }
    lastButtons(): string[] { return (this.lastMarkup()?.inline_keyboard || []).flat().map((b: any) => b.callback_data || b.url) }
}

const PRODUCTS = [{ id: 'borsch', name: 'Борщ', price: 30000 }, { id: 'tomyam', name: 'Том Ям', price: 40000 }]
class FakeCatalog implements CatalogPort {
    placed: PlaceOrderInput[] = []
    async categories() { return [{ documentId: 'soups', name: 'Супы' }] }
    async category() { return { documentId: 'soups', name: 'Супы' } }
    async products() { return { items: [], total: 0 } }
    async menu() { return [{ name: 'Супы', items: PRODUCTS.map((p) => ({ id: p.id, name: p.name, basePrice: p.price, finalPrice: p.price })) }] }
    async cartView(cart: t.CartLine[]) {
        const lines = cart.map((l) => {
            const p = PRODUCTS.find((x) => x.id === l.documentId)!
            return { documentId: l.documentId, name: p.name, qty: l.qty, basePrice: p.price }
        })
        const total = lines.reduce((s, l) => s + l.qty * l.basePrice, 0)
        return { cart, lines, subtotal: total, discountTotal: 0, total }
    }
    async contact() { return { phone: '+998 71 200 00 00' } }
    async placeOrder(input: PlaceOrderInput) {
        this.placed.push(input)
        return { code: 'SP-9', total: 100000 - (input.spendPoints || 0), pointsUsed: input.spendPoints || 0, referralDiscount: 0 }
    }
}

class FakeLoyalty implements LoyaltyPort {
    linked = new Map<string, string>()
    feedbacks: any[] = []
    optedOut = false
    settings = { cashbackEnabled: true, cashbackPercent: 5, maxSpendPercent: 30, referralEnabled: true, referralFriendDiscount: 20000, referralReward: 20000 }
    link = vi.fn(async (chatId: string, phone: string) => { this.linked.set(chatId, phone) })
    async info(chatId: string) {
        const phone = this.linked.get(chatId)
        return phone
            ? { linked: true as const, phone, balance: 45000, referralCode: 'AZIZ22', links: { site: 'https://soup-pack.uz/?ref=AZIZ22', bot: 'https://t.me/sp_bot?start=ref_AZIZ22' }, settings: this.settings }
            : { linked: false as const, settings: this.settings }
    }
    async preview(chatId: string, phone: string, total: number, usePoints: boolean, ref: string | null) {
        const canSpend = this.linked.get(chatId) === phone
        const maxSpend = canSpend ? Math.min(45000, Math.floor(total * 0.3)) : 0
        const spend = usePoints ? maxSpend : 0
        const referralDiscount = ref ? 20000 : 0
        return { canSpend, balance: canSpend ? 45000 : 0, maxSpend, spend, referralDiscount, referralError: null, payable: total - spend - referralDiscount, earn: 1000 }
    }
    async repeatCart(_chatId: string, code: string) { return code === 'SP-5' ? [{ documentId: 'borsch', qty: 2 }] : null }
    async feedback(orderId: number, _chatId: string, rating: any, comment?: any) { this.feedbacks.push({ orderId, rating, comment }); return true }
    async optOut(_chatId: string, v: boolean) { this.optedOut = v; return true }
}

const CHAT = 9
const from = { id: CHAT, first_name: 'Азиз', username: 'aziz' }
let seq = 1
const msg = (m: Record<string, any>): TgUpdate =>
    ({ update_id: seq++, message: { message_id: seq, chat: { id: CHAT, type: 'private' }, from, date: 0, ...m } })
const press = (data: string): TgUpdate =>
    ({ update_id: seq++, callback_query: { id: 'q' + seq, from, data, message: { message_id: 700, chat: { id: CHAT, type: 'private' }, date: 0 } } })
const ownContact = (phone = '+998901234567') => msg({ contact: { phone_number: phone, user_id: CHAT } })

describe('ShopBot: бонусы, статусы, повтор', () => {
    let api: FakeApi
    let catalog: FakeCatalog
    let loyalty: FakeLoyalty
    let sessions: MemorySessionStore
    let bot: ShopBot

    beforeEach(() => {
        api = new FakeApi()
        catalog = new FakeCatalog()
        loyalty = new FakeLoyalty()
        sessions = new MemorySessionStore()
        bot = new ShopBot({ api: api as any, catalog, sessions, loyalty, log: { info() {}, warn() {}, error() {} } })
    })

    async function checkoutToConfirm(phoneMsg: TgUpdate) {
        await sessions.save({ ...(await sessions.get(CHAT)), cart: [{ documentId: 'borsch', qty: 2 }, { documentId: 'tomyam', qty: 1 }] })
        await bot.handleUpdate(press('chk'))
        await bot.handleUpdate(msg({ text: 'Азиз' }))
        await bot.handleUpdate(phoneMsg)
        await bot.handleUpdate(msg({ text: 'Чиланзар 9, дом 5, кв 12' }))
    }

    it('«Бонусы» без привязки: условия и кнопка «Отправить мой номер»', async () => {
        await bot.handleUpdate(msg({ text: BTN.bonus }))
        expect(api.lastText()).toContain('5% с каждого заказа')
        expect(api.lastMarkup().keyboard[0][0]).toMatchObject({ request_contact: true })
    })

    it('свой номер кнопкой → привязка, баланс и ссылка для друзей', async () => {
        await bot.handleUpdate(ownContact())
        expect(loyalty.link).toHaveBeenCalledWith(String(CHAT), '+998901234567', expect.anything())
        expect(api.lastText()).toContain('На счёте: <b>45 000</b>')
        expect(api.lastText()).toContain('ref_AZIZ22')
        expect(api.lastButtons()[0]).toContain('t.me/share/url')
    })

    it('чужой контакт не привязывается', async () => {
        await bot.handleUpdate(msg({ contact: { phone_number: '+998901234567', user_id: 777 } }))
        expect(loyalty.link).not.toHaveBeenCalled()
        expect(api.lastText()).toContain('Нужен именно ваш номер')
    })

    it('оформление со своим номером: можно списать баллы, они уходят в заказ', async () => {
        await checkoutToConfirm(ownContact())
        expect(loyalty.link).toHaveBeenCalled() // номер кнопкой в оформлении тоже привязывает
        expect(api.lastButtons()).toContain('pts:on')
        expect(api.lastText()).toContain('После доставки начислим 1 000 баллов')
        await bot.handleUpdate(press('pts:on'))
        expect(api.lastText()).toContain('Баллами: −30 000 сум')
        expect(api.lastText()).toContain('К оплате: 70 000 сум')
        expect(api.lastButtons()).toContain('pts:off')
        await bot.handleUpdate(press('ok'))
        expect(catalog.placed[0]).toMatchObject({ spendPoints: 30000, pointsVerified: true, chatId: String(CHAT) })
        expect(api.lastText()).toContain('Оплачено баллами: 30 000')
    })

    it('номер введён текстом (не подтверждён) — списать баллы нельзя', async () => {
        await checkoutToConfirm(msg({ text: '+998901234567' }))
        expect(api.lastButtons()).not.toContain('pts:on')
        await bot.handleUpdate(press('ok'))
        expect(catalog.placed[0]).toMatchObject({ spendPoints: 0, pointsVerified: false })
    })

    it('ссылка друга /start ref_КОД: код запоминается и уходит в заказ', async () => {
        await bot.handleUpdate(msg({ text: '/start ref_AZIZ22' }))
        expect(api.texts().join('\n')).toContain('Вас пригласил друг')
        expect((await sessions.get(CHAT)).profile.ref).toBe('AZIZ22')
        await checkoutToConfirm(msg({ text: '+998901234567' }))
        expect(api.lastText()).toContain('Скидка от друга: −20 000 сум')
        await bot.handleUpdate(press('ok'))
        expect(catalog.placed[0].referralCode).toBe('AZIZ22')
        expect((await sessions.get(CHAT)).profile.ref).toBeUndefined()
    })

    it('напоминание: «Повторить заказ» собирает корзину', async () => {
        await bot.handleUpdate(press('rep:SP-5'))
        expect((await sessions.get(CHAT)).cart).toEqual([{ documentId: 'borsch', qty: 2 }])
        expect(api.lastText()).toContain('Ваша корзина')
        await bot.handleUpdate(press('rep:SP-404'))
        expect(api.texts().join('\n')).toContain('Не нашёл этот заказ')
    })

    it('оценка 👎 → просим комментарий, следующее сообщение уходит в отзыв', async () => {
        await bot.handleUpdate(press('fb:70:down'))
        expect(api.lastText()).toContain('что было не так')
        await bot.handleUpdate(msg({ text: 'суп был холодный' }))
        expect(loyalty.feedbacks).toEqual([
            { orderId: 70, rating: 'down', comment: undefined },
            { orderId: 70, rating: null, comment: 'суп был холодный' },
        ])
        expect((await sessions.get(CHAT)).awaiting).toBeNull()
    })

    it('«Не напоминать» отключает напоминания', async () => {
        await bot.handleUpdate(press('optout'))
        expect(loyalty.optedOut).toBe(true)
    })
})
