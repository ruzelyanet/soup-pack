import { describe, it, expect, beforeEach, vi } from 'vitest'
import * as t from '../src/bot/texts'
import { ShopBot, BTN, MAX_VOICE_SEC } from '../src/bot/bot'
import { MemorySessionStore } from '../src/bot/session'
import type { CatalogPort, MenuCategoryView, PlaceOrderInput } from '../src/bot/catalog'
import type { TgUpdate } from '../src/bot/api'
import { OrderAi, RateLimiter, buildSystemPrompt, sanitizeParsed, type ParsedOrder } from '../src/bot/ai'

const MENU: MenuCategoryView[] = [
    { name: 'Супы', items: [
        { id: 'borsch', name: 'Борщ', basePrice: 30000, finalPrice: 30000 },
        { id: 'tomyam', name: 'Том Ям', basePrice: 45000, finalPrice: 40000 },
    ] },
    { name: 'Холодные', items: [{ id: 'okroshka', name: 'Окрошка', basePrice: 28000, finalPrice: 28000 }] },
]
const FLAT = MENU.flatMap((c) => c.items.map((i) => ({ id: i.id, name: i.name, category: c.name, price: i.finalPrice })))

describe('меню списком', () => {
    it('категория → «название — цена», скидка зачёркнута, подсказка про голос', () => {
        const [text] = t.menuText(MENU, true)
        expect(text).toContain('<b>Супы</b>\n• Борщ — 30 000 сум\n• Том Ям — <s>45 000 сум</s> 40 000 сум')
        expect(text).toContain('<b>Холодные</b>\n• Окрошка — 28 000 сум')
        expect(text).toContain('Закажите голосом')
        expect(t.menuText(MENU, false)[0]).not.toContain('голосом')
    })

    it('длинное меню делится на сообщения не длиннее лимита Telegram', () => {
        const big: MenuCategoryView[] = Array.from({ length: 12 }, (_, c) => ({
            name: `Категория ${c}`,
            items: Array.from({ length: 15 }, (_, i) => ({ id: `${c}-${i}`, name: `Очень вкусный суп номер ${i} с длинным названием`, basePrice: 30000, finalPrice: 30000 })),
        }))
        const parts = t.menuText(big, true)
        expect(parts.length).toBeGreaterThan(1)
        for (const p of parts) expect(p.length).toBeLessThanOrEqual(4096)
        expect(parts.join('\n')).toContain('Категория 11')
    })

    it('пустое меню', () => {
        expect(t.menuText([], true)).toEqual(['Меню пока пустое. Загляните позже!'])
    })
})

describe('applyParsed', () => {
    const cart = [{ documentId: 'borsch', qty: 1 }, { documentId: 'tomyam', qty: 2 }]
    it('итоговые количества, 0 — убрать, новое — в конец, остальное не трогаем', () => {
        expect(t.applyParsed(cart, [{ id: 'borsch', qty: 3 }, { id: 'okroshka', qty: 1 }], false))
            .toEqual([{ documentId: 'borsch', qty: 3 }, { documentId: 'tomyam', qty: 2 }, { documentId: 'okroshka', qty: 1 }])
        expect(t.applyParsed(cart, [{ id: 'tomyam', qty: 0 }], false)).toEqual([{ documentId: 'borsch', qty: 1 }])
    })
    it('«заново»: корзина очищается', () => {
        expect(t.applyParsed(cart, [{ id: 'okroshka', qty: 2 }], true)).toEqual([{ documentId: 'okroshka', qty: 2 }])
    })
    it('исходная корзина не мутируется, лимит 99', () => {
        const before = JSON.stringify(cart)
        expect(t.applyParsed(cart, [{ id: 'borsch', qty: 500 }], false)[0].qty).toBe(99)
        expect(JSON.stringify(cart)).toBe(before)
    })
})

describe('OrderAi', () => {
    it('sanitizeParsed: выбрасывает чужие id, режет количество, убирает дубли', () => {
        const p = sanitizeParsed({
            items: [{ id: 'borsch', qty: 2 }, { id: 'hack', qty: 1 }, { id: 'borsch', qty: 3 }, { id: 'tomyam', qty: -4 }],
            clear_cart: 'yes', unknown: ['  плов '], note: '  к 13:00 ', question: '',
        }, FLAT)
        expect(p).toEqual({ items: [{ id: 'borsch', qty: 3 }, { id: 'tomyam', qty: 0 }], clearCart: false, unknown: ['плов'], note: 'к 13:00', question: null })
    })

    it('в подсказке модели — меню и корзина', () => {
        const sys = buildSystemPrompt(FLAT, [{ id: 'borsch', name: 'Борщ', qty: 1 }])
        expect(sys).toContain('tomyam | Том Ям | Супы | 40000 сум')
        expect(sys).toContain('borsch | Борщ | 1 шт')
    })

    it('parse: принудительный вызов инструмента и разбор ответа', async () => {
        const fetchMock = vi.fn(async (_url: any, init: any) => {
            const req = JSON.parse(init.body)
            expect(init.headers['x-api-key']).toBe('sk-ant')
            expect(req.tool_choice).toEqual({ type: 'tool', name: 'set_cart' })
            expect(req.model).toBe('claude-haiku-5-5')
            return new Response(JSON.stringify({
                content: [{ type: 'tool_use', name: 'set_cart', input: { items: [{ id: 'tomyam', qty: 2 }], clear_cart: false, unknown: [] } }],
            }), { status: 200 })
        })
        const ai = new OrderAi({ enabled: true, anthropicApiKey: 'sk-ant' }, fetchMock as any)
        const r = await ai.parse('два том яма', FLAT, [])
        expect(r.items).toEqual([{ id: 'tomyam', qty: 2 }])
        expect(fetchMock.mock.calls[0][0]).toBe('https://api.anthropic.com/v1/messages')
    })

    it('transcribe: файл и словарь блюд уходят в OpenAI; ошибка API — понятная', async () => {
        const fetchMock = vi.fn(async (_url: any, init: any) => {
            const form = init.body as FormData
            expect(form.get('model')).toBe('gpt-transcribe')
            expect(String(form.get('prompt'))).toContain('Борщ')
            return new Response(JSON.stringify({ text: ' два борща ' }), { status: 200 })
        })
        const ai = new OrderAi({ enabled: true, anthropicApiKey: 'a', openaiApiKey: 'sk-oa' }, fetchMock as any)
        expect(await ai.transcribe(Buffer.from('ogg'), 'v.oga', ['Борщ'])).toBe('два борща')

        const bad = new OrderAi({ enabled: true, anthropicApiKey: 'a', openaiApiKey: 'x' },
            (async () => new Response(JSON.stringify({ error: { message: 'Incorrect API key' } }), { status: 401 })) as any)
        await expect(bad.transcribe(Buffer.from('x'), 'v.oga', [])).rejects.toThrow('Incorrect API key')
    })

    it('флаги готовности: голос требует оба ключа', () => {
        expect(new OrderAi({ enabled: false, anthropicApiKey: 'a', openaiApiKey: 'b' }).configured).toBe(false)
        expect(new OrderAi({ enabled: true, anthropicApiKey: 'a' }).configured).toBe(true)
        expect(new OrderAi({ enabled: true, anthropicApiKey: 'a' }).voiceConfigured).toBe(false)
        expect(new OrderAi({ enabled: true, anthropicApiKey: 'a', openaiApiKey: 'b' }).voiceConfigured).toBe(true)
    })

    it('ограничение частоты на чат', () => {
        const rl = new RateLimiter(2, 1000)
        expect(rl.allow('a', 0)).toBe(true)
        expect(rl.allow('a', 10)).toBe(true)
        expect(rl.allow('a', 20)).toBe(false)
        expect(rl.allow('b', 20)).toBe(true)
        expect(rl.allow('a', 1500)).toBe(true)
    })
})

// ───────────────────────── бот целиком ─────────────────────────

type Call = { method: string; args: any[] }
class FakeApi {
    calls: Call[] = []
    private nextId = 100
    private rec(method: string, args: any[]) {
        this.calls.push({ method, args })
        return Promise.resolve({ message_id: this.nextId++, chat: { id: args[0], type: 'private' }, date: 0 })
    }
    sendMessage(...a: any[]) { return this.rec('sendMessage', a) }
    sendChatAction(...a: any[]) { return this.rec('sendChatAction', a) }
    editMessageText(...a: any[]) { return this.rec('editMessageText', a) }
    editMessageReplyMarkup(...a: any[]) { return this.rec('editMessageReplyMarkup', a) }
    answerCallbackQuery(...a: any[]) { return this.rec('answerCallbackQuery', a) }
    sendContact(...a: any[]) { return this.rec('sendContact', a) }
    async downloadFile(fileId: string) { this.calls.push({ method: 'downloadFile', args: [fileId] }); return { buffer: Buffer.from('ogg'), filename: 'voice.oga' } }
    texts() { return this.calls.filter((c) => c.method === 'sendMessage').map((c) => String(c.args[1])) }
    lastText() { return this.texts().at(-1) || '' }
    lastButtons(): string[] {
        const c = [...this.calls].reverse().find((x) => x.method === 'sendMessage')
        return (c?.args[2]?.reply_markup?.inline_keyboard || []).flat().map((b: any) => b.callback_data)
    }
}

class FakeCatalog implements CatalogPort {
    placed: PlaceOrderInput[] = []
    async categories() { return [{ documentId: 'soups', name: 'Супы' }] }
    async category() { return { documentId: 'soups', name: 'Супы' } }
    async products() { return { items: [], total: 0 } }
    async menu() { return MENU }
    async cartView(cart: t.CartLine[]) {
        const all = MENU.flatMap((c) => c.items)
        const lines = cart.map((l) => {
            const p = all.find((x) => x.id === l.documentId)!
            return { documentId: l.documentId, name: p.name, qty: l.qty, basePrice: p.finalPrice }
        })
        const total = lines.reduce((s, l) => s + l.qty * l.basePrice, 0)
        return { cart, lines, subtotal: total, discountTotal: 0, total }
    }
    async contact() { return { phone: '+998 71 200 00 00' } }
    async placeOrder(input: PlaceOrderInput) { this.placed.push(input); return { code: 'SP-1', total: 1 } }
}

function fakeAi(parsed: Partial<ParsedOrder>, opts: { heard?: string; voice?: boolean } = {}) {
    return {
        configured: true,
        voiceConfigured: opts.voice !== false,
        transcribe: vi.fn(async () => opts.heard ?? 'два борща и том ям'),
        parse: vi.fn(async () => ({ items: [], clearCart: false, unknown: [], note: null, question: null, ...parsed })),
    } as unknown as OrderAi & { transcribe: any; parse: any }
}

const CHAT = 7
const from = { id: CHAT, first_name: 'Азиз' }
let seq = 1
const msg = (m: Record<string, any>): TgUpdate =>
    ({ update_id: seq++, message: { message_id: seq, chat: { id: CHAT, type: 'private' }, from, date: 0, ...m } })
const press = (data: string): TgUpdate =>
    ({ update_id: seq++, callback_query: { id: 'q' + seq, from, data, message: { message_id: 900, chat: { id: CHAT, type: 'private' }, date: 0 } } })
const voice = (duration = 5) => msg({ voice: { file_id: 'VOICE1', duration } })

describe('ShopBot: заказ голосом', () => {
    let api: FakeApi
    let catalog: FakeCatalog
    let sessions: MemorySessionStore
    const quiet = { info() {}, warn() {}, error() {} }
    const make = (ai: any) => new ShopBot({ api: api as any, catalog, sessions, log: quiet, ai })

    beforeEach(() => {
        api = new FakeApi()
        catalog = new FakeCatalog()
        sessions = new MemorySessionStore()
    })

    it('кнопка «Меню списком» — всё меню одним сообщением, без картинок', async () => {
        const bot = make(null)
        await bot.handleUpdate(msg({ text: BTN.menu }))
        expect(api.lastText()).toContain('• Борщ — 30 000 сум')
        expect(api.calls.some((c) => c.method === 'sendPhoto')).toBe(false)
        await bot.handleUpdate(msg({ text: '/menu' }))
        expect(api.lastText()).toContain('📋 <b>Меню</b>')
    })

    it('голосовое → «я услышал» + будущая корзина → «Да» → корзина обновлена', async () => {
        const ai = fakeAi({ items: [{ id: 'borsch', qty: 2 }, { id: 'tomyam', qty: 1 }], note: 'к 13:00' })
        const bot = make(ai)
        await bot.handleUpdate(voice())
        expect(api.calls.some((c) => c.method === 'downloadFile' && c.args[0] === 'VOICE1')).toBe(true)
        expect(ai.transcribe.mock.calls[0][2]).toContain('Том Ям') // словарь блюд для распознавания
        const text = api.lastText()
        expect(text).toContain('Я услышал')
        expect(text).toContain('Борщ × 2 — 60 000 сум')
        expect(text).toContain('Итого: 100 000 сум')
        expect(text).toContain('Пожелание: к 13:00')
        expect(api.lastButtons()).toEqual(['aiok', 'aino', 'menu'])
        expect((await sessions.get(CHAT)).cart).toEqual([]) // до подтверждения корзина не меняется

        await bot.handleUpdate(press('aiok'))
        const s = await sessions.get(CHAT)
        expect(s.cart).toEqual([{ documentId: 'borsch', qty: 2 }, { documentId: 'tomyam', qty: 1 }])
        expect(s.ai.note).toBe('к 13:00')
        expect(api.lastText()).toContain('Ваша корзина')
        expect(api.lastButtons()).toContain('chk')
    })

    it('пожелание из голосового попадает в подтверждение и в комментарий заказа', async () => {
        const bot = make(fakeAi({ items: [{ id: 'borsch', qty: 1 }], note: 'без сметаны' }))
        await bot.handleUpdate(voice())
        await bot.handleUpdate(press('aiok'))
        await bot.handleUpdate(press('chk'))
        await bot.handleUpdate(msg({ text: 'Азиз' }))
        await bot.handleUpdate(msg({ text: '+998901234567' }))
        await bot.handleUpdate(msg({ text: 'Чиланзар 9, дом 5, кв 12' }))
        expect(api.lastText()).toContain('Пожелание: без сметаны')
        await bot.handleUpdate(press('ok'))
        expect(catalog.placed[0].comment).toContain('Пожелание клиента: без сметаны')
        expect((await sessions.get(CHAT)).ai).toEqual({})
    })

    it('«Нет» — корзина не меняется, повторное «Да» по старой кнопке ничего не делает', async () => {
        const bot = make(fakeAi({ items: [{ id: 'borsch', qty: 2 }] }))
        await bot.handleUpdate(voice())
        await bot.handleUpdate(press('aino'))
        expect((await sessions.get(CHAT)).cart).toEqual([])
        await bot.handleUpdate(press('aiok'))
        expect((await sessions.get(CHAT)).cart).toEqual([])
    })

    it('добавление к существующей корзине: модель видит корзину', async () => {
        const ai = fakeAi({ items: [{ id: 'borsch', qty: 3 }] })
        const bot = make(ai)
        await sessions.save({ ...(await sessions.get(CHAT)), cart: [{ documentId: 'borsch', qty: 1 }, { documentId: 'okroshka', qty: 1 }] })
        await bot.handleUpdate(msg({ text: 'добавь ещё два борща' }))
        expect(ai.parse.mock.calls[0][2]).toEqual([
            { id: 'borsch', name: 'Борщ', qty: 1 }, { id: 'okroshka', name: 'Окрошка', qty: 1 },
        ])
        await bot.handleUpdate(press('aiok'))
        expect((await sessions.get(CHAT)).cart).toEqual([{ documentId: 'borsch', qty: 3 }, { documentId: 'okroshka', qty: 1 }])
    })

    it('не понял / нет в меню — вопрос и кнопка меню, корзина не тронута', async () => {
        const bot = make(fakeAi({ unknown: ['плов'] }))
        await bot.handleUpdate(voice())
        expect(api.lastText()).toContain('Не нашёл в меню: плов')
        expect(api.lastButtons()).toContain('menu')
        expect((await sessions.get(CHAT)).ai.draft ?? null).toBe(null)
    })

    it('слишком длинное голосовое не распознаётся', async () => {
        const ai = fakeAi({})
        const bot = make(ai)
        await bot.handleUpdate(voice(MAX_VOICE_SEC + 1))
        expect(ai.transcribe).not.toHaveBeenCalled()
        expect(api.lastText()).toContain('слишком длинное')
    })

    it('голосовое посреди оформления — подсказка, оформление не ломается', async () => {
        const ai = fakeAi({})
        const bot = make(ai)
        await sessions.save({ ...(await sessions.get(CHAT)), cart: [{ documentId: 'borsch', qty: 1 }] })
        await bot.handleUpdate(press('chk'))
        await bot.handleUpdate(voice())
        expect(ai.transcribe).not.toHaveBeenCalled()
        expect((await sessions.get(CHAT)).step).toBe('name')
    })

    it('ИИ выключен: голосовое → подсказка выбрать кнопками; текст → как раньше', async () => {
        const bot = make(null)
        await bot.handleUpdate(voice())
        expect(api.texts().join('\n')).toContain('Голосовые заказы пока не включены')
        await bot.handleUpdate(msg({ text: 'два борща' }))
        expect(api.texts().join('\n')).toContain('Выберите раздел')
    })

    it('ошибка распознавания — понятное сообщение', async () => {
        const ai = fakeAi({})
        ai.transcribe.mockRejectedValueOnce(new Error('boom'))
        const bot = make(ai)
        await bot.handleUpdate(voice())
        expect(api.lastText()).toContain('Не получилось разобрать голосовое')
    })

    it('приветствие подсказывает про голос, если он включён', async () => {
        const bot = make(fakeAi({}))
        await bot.handleUpdate(msg({ text: '/start' }))
        expect(api.texts()[0]).toContain('Можно заказать голосом')
    })
})
