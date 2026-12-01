/**
 * Заказ голосом и свободным текстом.
 *
 * 1) Голосовое из Telegram → текст: OpenAI Speech-to-Text (Claude API аудио не принимает).
 *    В подсказку распознавания передаём названия блюд — так «том ям» не превращается в «том ям-ям».
 * 2) Текст → позиции меню: Claude с принудительным вызовом инструмента `set_cart`, поэтому ответ —
 *    всегда структура, а не свободный текст. Модель видит меню (id, название, категория, цена) и текущую
 *    корзину и возвращает итоговые количества упомянутых блюд.
 *
 * Модель ничего не пишет в базу: бот показывает, что понял, и меняет корзину только после «Да».
 */

export type AiConfig = {
    enabled: boolean
    openaiApiKey?: string | null
    anthropicApiKey?: string | null
    /** Модель распознавания речи OpenAI. */
    sttModel?: string | null
    /** Модель Claude для разбора заказа. */
    model?: string | null
}

export const DEFAULT_STT_MODEL = 'gpt-transcribe'
export const DEFAULT_MODEL = 'claude-haiku-5-5'

export type MenuItemForAi = { id: string; name: string; category: string; price: number }
export type CartForAi = Array<{ id: string; name: string; qty: number }>

export type ParsedOrder = {
    /** Итоговое количество по каждому упомянутому блюду (0 — убрать). */
    items: Array<{ id: string; qty: number }>
    /** Клиент просит начать заново: всё, что не упомянуто, убрать. */
    clearCart: boolean
    /** Фразы, которые не удалось сопоставить с меню («окрошка»). */
    unknown: string[]
    /** Пожелания к заказу: время, адрес, «без лука» — уйдут в комментарий заказа. */
    note: string | null
    /** Если заказ не понятен — короткий вопрос клиенту. */
    question: string | null
}

type FetchLike = typeof fetch

export class AiError extends Error {
    constructor(public stage: 'stt' | 'llm', message: string, public status?: number) {
        super(message)
    }
}

const SET_CART_TOOL = {
    name: 'set_cart',
    description: 'Записать, какие блюда и сколько штук клиент хочет в корзине после его сообщения.',
    input_schema: {
        type: 'object',
        properties: {
            items: {
                type: 'array',
                description: 'Каждое упомянутое блюдо с ИТОГОВЫМ количеством в корзине. 0 — убрать из корзины.',
                items: {
                    type: 'object',
                    properties: {
                        id: { type: 'string', description: 'id блюда строго из меню' },
                        qty: { type: 'integer', minimum: 0, maximum: 99 },
                    },
                    required: ['id', 'qty'],
                },
            },
            clear_cart: {
                type: 'boolean',
                description: 'true, если клиент просит собрать заказ заново / очистить корзину.',
            },
            unknown: {
                type: 'array',
                items: { type: 'string' },
                description: 'Названия блюд из сообщения, которых нет в меню, как их сказал клиент.',
            },
            note: {
                type: 'string',
                description: 'Пожелания к заказу на русском (время доставки, адрес, «без лука» и т. п.). Не заполняй, если их нет.',
            },
            question: {
                type: 'string',
                description: 'Короткий ответ или уточняющий вопрос клиенту на русском, если непонятно, что заказать. Не заполняй, если всё понятно.',
            },
        },
        required: ['items', 'clear_cart', 'unknown'],
    },
} as const

export function buildSystemPrompt(menu: MenuItemForAi[], cart: CartForAi): string {
    const menuLines = menu.map((m) => `${m.id} | ${m.name} | ${m.category} | ${m.price} сум`).join('\n')
    const cartLines = cart.length ? cart.map((c) => `${c.id} | ${c.name} | ${c.qty} шт`).join('\n') : '(пусто)'
    return [
        'Ты принимаешь заказы супов SOUP PACK в Telegram (Ташкент). Клиент пишет или говорит по-русски, по-узбекски или вперемешку,',
        'текст может быть распознан из голоса с ошибками. Сопоставь сказанное с меню и вызови set_cart.',
        '',
        'Правила:',
        '- id бери только из меню. Сопоставляй по смыслу и звучанию: «борщик», «борщ украинский» → Борщ; «томям» → Том Ям.',
        '- Количество: «пара» = 2, «парочку» = 2, «штуки три» = 3, «бир» = 1, «икки» = 2, «уч» = 3. Без числа — 1.',
        '- Количества в items — итоговые для корзины. «Добавь ещё два борща», а в корзине борщ 1 → qty 3. «Борщ не надо» → qty 0.',
        '- Блюда из корзины, о которых клиент не говорит, в items не включай (они останутся). Если просит «заново»/«всё убери» — clear_cart=true.',
        '- Если блюдо похоже на несколько позиций меню и выбрать нельзя — не угадывай, задай вопрос в question.',
        '- Если блюда нет в меню — добавь фразу в unknown.',
        '- Время, адрес, пожелания (без лука, остренький, к обеду) — в note, коротко по-русски.',
        '- Если сообщение не про заказ (привет, сколько стоит доставка) — items пустой, ответ клиенту в question.',
        '',
        'Меню (id | название | категория | цена):',
        menuLines,
        '',
        'Корзина клиента сейчас (id | название | количество):',
        cartLines,
    ].join('\n')
}

/** Проверить ответ модели: только существующие id, разумные количества, без дублей. */
export function sanitizeParsed(raw: any, menu: MenuItemForAi[]): ParsedOrder {
    const ids = new Set(menu.map((m) => m.id))
    const byId = new Map<string, number>()
    for (const it of Array.isArray(raw?.items) ? raw.items : []) {
        const id = String(it?.id ?? '')
        if (!ids.has(id)) continue
        const qty = Math.max(0, Math.min(99, Math.floor(Number(it?.qty) || 0)))
        byId.set(id, qty)
    }
    const str = (v: any) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 500) : null)
    return {
        items: [...byId.entries()].map(([id, qty]) => ({ id, qty })),
        clearCart: raw?.clear_cart === true,
        unknown: (Array.isArray(raw?.unknown) ? raw.unknown : []).map((x: any) => String(x).trim()).filter(Boolean).slice(0, 10),
        note: str(raw?.note),
        question: str(raw?.question),
    }
}

export class OrderAi {
    constructor(private cfg: AiConfig, private fetchImpl: FetchLike = fetch) {}

    get configured(): boolean {
        return !!(this.cfg.enabled && this.cfg.anthropicApiKey)
    }
    get voiceConfigured(): boolean {
        return this.configured && !!this.cfg.openaiApiKey
    }

    async transcribe(audio: Buffer, filename: string, menuNames: string[]): Promise<string> {
        if (!this.cfg.openaiApiKey) throw new AiError('stt', 'OpenAI API key не задан')
        const form = new FormData()
        form.append('model', this.cfg.sttModel?.trim() || DEFAULT_STT_MODEL)
        // Telegram отдаёт голосовые как .oga — OpenAI такое расширение не принимает, а .ogg (тот же формат) — да.
        form.append('file', new Blob([new Uint8Array(audio)], { type: 'audio/ogg' }), filename.replace(/\.oga$/i, '.ogg'))
        // Подсказка со словарём блюд повышает точность названий.
        form.append('prompt', ('Заказ супов. Меню: ' + menuNames.join(', ')).slice(0, 800))
        const res = await this.fetchImpl('https://api.openai.com/v1/audio/transcriptions', {
            method: 'POST',
            headers: { Authorization: `Bearer ${this.cfg.openaiApiKey}` },
            body: form,
            signal: AbortSignal.timeout(60_000),
        })
        const body: any = await res.json().catch(() => null)
        if (!res.ok) throw new AiError('stt', body?.error?.message || res.statusText, res.status)
        return String(body?.text || '').trim()
    }

    async parse(text: string, menu: MenuItemForAi[], cart: CartForAi): Promise<ParsedOrder> {
        if (!this.cfg.anthropicApiKey) throw new AiError('llm', 'Anthropic API key не задан')
        const res = await this.fetchImpl('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'x-api-key': this.cfg.anthropicApiKey,
                'anthropic-version': '2023-06-01',
            },
            body: JSON.stringify({
                model: this.cfg.model?.trim() || DEFAULT_MODEL,
                max_tokens: 1024,
                system: buildSystemPrompt(menu, cart),
                tools: [SET_CART_TOOL],
                tool_choice: { type: 'tool', name: SET_CART_TOOL.name },
                messages: [{ role: 'user', content: text.slice(0, 2000) }],
            }),
            signal: AbortSignal.timeout(60_000),
        })
        const body: any = await res.json().catch(() => null)
        if (!res.ok) throw new AiError('llm', body?.error?.message || res.statusText, res.status)
        const tool = (body?.content || []).find((c: any) => c.type === 'tool_use' && c.name === SET_CART_TOOL.name)
        if (!tool) throw new AiError('llm', 'модель не вернула заказ')
        return sanitizeParsed(tool.input, menu)
    }
}

/** Простое ограничение частоты на чат: не больше `limit` запросов за `windowMs`. */
export class RateLimiter {
    private hits = new Map<string, number[]>()
    constructor(private limit = 12, private windowMs = 10 * 60_000) {}
    allow(key: string, now = Date.now()): boolean {
        const arr = (this.hits.get(key) || []).filter((t) => now - t < this.windowMs)
        if (arr.length >= this.limit) { this.hits.set(key, arr); return false }
        arr.push(now)
        this.hits.set(key, arr)
        return true
    }
}
