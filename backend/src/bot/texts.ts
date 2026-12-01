/** Чистые функции бота: тексты, форматирование, операции с корзиной. Покрыты tests/telegram-bot.test.ts. */

/** Товар в корзине храним по `documentId`: числовой id опубликованной версии в Strapi 5
 *  меняется при каждой повторной публикации товара. */
export type CartLine = { documentId: string; qty: number }

export const MAX_QTY = 99

export function escapeHtml(input: unknown): string {
    return String(input ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
}

/** 55000 → «55 000 сум». */
export function fmtMoney(n: number): string {
    const v = Math.round(Number(n) || 0)
    return v.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' сум'
}

/** Состав в БД — json: массив строк (новый формат) или строка (старый). */
export function compositionText(composition: unknown): string {
    if (Array.isArray(composition)) {
        return composition.map((x) => String(x).trim()).filter(Boolean).join(', ')
    }
    if (typeof composition === 'string') return composition.trim()
    return ''
}

/** Приводит номер к +998XXXXXXXXX. null — если это не узбекский номер. */
export function normalizeUzPhone(input: string | null | undefined): string | null {
    const digits = String(input || '').replace(/\D/g, '')
    if (digits.length === 9) return '+998' + digits
    if (digits.length === 12 && digits.startsWith('998')) return '+' + digits
    return null
}

/** +998901234567 → «+998 90 123 45 67». */
export function fmtPhone(phone: string): string {
    const d = String(phone || '').replace(/\D/g, '')
    if (d.length === 12 && d.startsWith('998')) {
        return `+998 ${d.slice(3, 5)} ${d.slice(5, 8)} ${d.slice(8, 10)} ${d.slice(10, 12)}`
    }
    return phone
}

export function cartQty(cart: CartLine[], documentId: string): number {
    return cart.find((l) => l.documentId === documentId)?.qty ?? 0
}

export function cartCount(cart: CartLine[]): number {
    return cart.reduce((s, l) => s + l.qty, 0)
}

/** Изменить количество товара на delta (новая корзина; при qty ≤ 0 строка удаляется). */
export function changeQty(cart: CartLine[], documentId: string, delta: number): CartLine[] {
    const current = cartQty(cart, documentId)
    const next = Math.min(MAX_QTY, Math.max(0, current + delta))
    const rest = cart.filter((l) => l.documentId !== documentId)
    if (next === 0) return rest
    if (current === 0) return [...cart, { documentId, qty: next }]
    return cart.map((l) => (l.documentId === documentId ? { ...l, qty: next } : l))
}

export function removeLine(cart: CartLine[], documentId: string): CartLine[] {
    return cart.filter((l) => l.documentId !== documentId)
}

export function truncate(s: string, max: number): string {
    return s.length <= max ? s : s.slice(0, Math.max(0, max - 1)).trimEnd() + '…'
}

export type ProductView = {
    /** documentId товара */
    id: string
    name: string
    composition?: unknown
    description?: string | null
    weight?: number | null
    basePrice: number
    finalPrice: number
}

/** Подпись под фото товара. Лимит Telegram на caption — 1024 символа. */
export function productCaption(p: ProductView): string {
    const lines: string[] = [`<b>${escapeHtml(p.name)}</b>`]
    const meta: string[] = []
    if (p.weight) meta.push(`${p.weight} г`)
    if (p.finalPrice > 0 && p.finalPrice < p.basePrice) {
        meta.push(`<s>${fmtMoney(p.basePrice)}</s> <b>${fmtMoney(p.finalPrice)}</b>`)
    } else if (p.basePrice > 0) {
        meta.push(`<b>${fmtMoney(p.basePrice)}</b>`)
    }
    if (meta.length) lines.push(meta.join(' · '))
    const comp = compositionText(p.composition)
    if (comp) lines.push('', `<i>Состав:</i> ${escapeHtml(truncate(comp, 700))}`)
    else if (p.description) lines.push('', escapeHtml(truncate(p.description, 700)))
    return lines.join('\n')
}

export type CartViewLine = { documentId: string; name: string; qty: number; basePrice: number }
export type CartView = {
    lines: CartViewLine[]
    subtotal: number
    discountTotal: number
    total: number
    /** Товары, которые выпали из корзины (сняты с продажи / удалены). */
    removedNames?: string[]
}

export function cartText(v: CartView): string {
    if (!v.lines.length) {
        const removed = v.removedNames?.length
            ? `\n\nУбрали недоступные товары: ${escapeHtml(v.removedNames.join(', '))}.`
            : ''
        return '🛒 <b>Корзина пуста</b>\n\nВыберите категорию и добавьте товары.' + removed
    }
    const rows = v.lines.map((l, i) =>
        `${i + 1}. ${escapeHtml(l.name)} — ${l.qty} × ${fmtMoney(l.basePrice)} = ${fmtMoney(l.basePrice * l.qty)}`)
    const out = ['🛒 <b>Ваша корзина</b>', '', ...rows, '']
    if (v.discountTotal > 0) {
        out.push(`Сумма: ${fmtMoney(v.subtotal)}`)
        out.push(`Скидка: −${fmtMoney(v.discountTotal)}`)
    }
    out.push(`<b>Итого: ${fmtMoney(v.total)}</b>`)
    if (v.removedNames?.length) {
        out.push('', `⚠ Убрали недоступные товары: ${escapeHtml(v.removedNames.join(', '))}.`)
    }
    return out.join('\n')
}

export type CheckoutForm = {
    /** Списать баллы при оформлении. */
    usePoints?: boolean
    fullName?: string
    phone?: string
    lat?: number
    lng?: number
    address?: string
}

export type ConfirmLoyalty = { pointsUsed: number; referralDiscount: number; payable: number; balance: number; earn: number }

export function confirmText(form: CheckoutForm, cart: CartView, note?: string | null, loyalty?: ConfirmLoyalty | null): string {
    const l = loyalty && (loyalty.pointsUsed > 0 || loyalty.referralDiscount > 0) ? loyalty : null
    return [
        '📝 <b>Проверьте заказ</b>',
        '',
        `<b>Имя:</b> ${escapeHtml(form.fullName)}`,
        `<b>Телефон:</b> ${escapeHtml(fmtPhone(form.phone || ''))}`,
        `<b>Адрес:</b> ${escapeHtml(form.address)}`,
        form.lat != null && form.lng != null
            ? `<b>Точка на карте:</b> <a href="https://maps.google.com/?q=${form.lat},${form.lng}">открыть 📍</a>`
            : '📍 Точка на карте не указана — уточним при звонке.',
        '',
        ...cart.lines.map((l) => `• ${escapeHtml(l.name)} × ${l.qty}`),
        note ? `📝 Пожелание: ${escapeHtml(note)}` : '',
        '',
        cart.discountTotal > 0 ? `Скидка: −${fmtMoney(cart.discountTotal)}` : '',
        `<b>Итого: ${fmtMoney(cart.total)}</b>`,
        l && l.referralDiscount > 0 ? `🤝 Скидка от друга: −${fmtMoney(l.referralDiscount)}` : '',
        l && l.pointsUsed > 0 ? `🎁 Баллами: −${fmtMoney(l.pointsUsed)}` : '',
        l ? `<b>К оплате: ${fmtMoney(l.payable)}</b>` : '',
        loyalty && loyalty.earn > 0 ? `После доставки начислим ${fmtPoints(loyalty.earn)} баллов.` : '',
        'Оплата при получении.',
    ].filter((x, i, arr) => !(x === '' && arr[i - 1] === '')).join('\n')
}

export type ShopContactView = { phone?: string | null; workHours?: string | null; city?: string | null }

export function contactText(c: ShopContactView): string {
    const lines = ['📞 <b>Контакты магазина</b>']
    if (c.phone) lines.push(`Телефон: ${escapeHtml(c.phone)}`)
    if (c.workHours) lines.push(`Часы работы: ${escapeHtml(c.workHours)}`)
    if (c.city) lines.push(`Город: ${escapeHtml(c.city)}`)
    if (lines.length === 1) lines.push('Телефон пока не указан.')
    return lines.join('\n')
}

export function welcomeText(greeting: string, c: ShopContactView, voice = false): string {
    const lines = [escapeHtml(greeting)]
    if (c.phone) lines.push('', `📞 Телефон магазина: <b>${escapeHtml(c.phone)}</b>`)
    if (c.workHours) lines.push(`🕒 ${escapeHtml(c.workHours)}`)
    if (voice) lines.push('', '🎤 Можно заказать голосом: отправьте голосовое, например «два борща и один том ям». Список блюд — «📋 Меню списком».')
    lines.push('', 'Выберите категорию 👇')
    return lines.join('\n')
}

// ───────────── Меню списком и заказ голосом ─────────────

export type MenuTextCategory = { name: string; items: Array<{ name: string; basePrice: number; finalPrice: number }> }

/** «Категория → название — цена» без картинок. Делится на сообщения ≤ 3800 символов (лимит Telegram 4096). */
export function menuText(menu: MenuTextCategory[], voiceHint: boolean): string[] {
    const blocks: string[] = []
    for (const c of menu) {
        if (!c.items.length) continue
        const lines = c.items.map((i) => {
            const price = i.finalPrice > 0 && i.finalPrice < i.basePrice
                ? `<s>${fmtMoney(i.basePrice)}</s> ${fmtMoney(i.finalPrice)}`
                : fmtMoney(i.basePrice)
            return `• ${escapeHtml(i.name)} — ${price}`
        })
        blocks.push(`<b>${escapeHtml(c.name)}</b>\n${lines.join('\n')}`)
    }
    if (!blocks.length) return ['Меню пока пустое. Загляните позже!']
    const head = '📋 <b>Меню</b>'
    const tail = voiceHint
        ? '🎤 <b>Закажите голосом</b>: отправьте голосовое, например «два борща и один том ям». Можно и текстом.'
        : 'Добавить в корзину можно через «📂 Категории».'
    const out: string[] = []
    let cur = head
    for (const b of [...blocks, tail]) {
        if ((cur + '\n\n' + b).length > 3800) { out.push(cur); cur = b } else cur += '\n\n' + b
    }
    out.push(cur)
    return out
}

/** Применить разбор ИИ к корзине: итоговые количества упомянутых, остальное — как было (или очистить). */
export function applyParsed(cart: CartLine[], items: Array<{ id: string; qty: number }>, clear: boolean): CartLine[] {
    const next: CartLine[] = clear ? [] : cart.map((l) => ({ ...l }))
    for (const it of items) {
        const qty = Math.max(0, Math.min(MAX_QTY, Math.floor(it.qty)))
        const idx = next.findIndex((l) => l.documentId === it.id)
        if (qty === 0) { if (idx >= 0) next.splice(idx, 1) }
        else if (idx >= 0) next[idx].qty = qty
        else next.push({ documentId: it.id, qty })
    }
    return next
}

export function aiDraftText(opts: {
    heard: string
    fromVoice: boolean
    view: CartView
    before: CartLine[]
    after: CartLine[]
    unknown: string[]
    note: string | null
}): string {
    const out: string[] = []
    out.push(opts.fromVoice ? `🎤 Я услышал: <i>«${escapeHtml(truncate(opts.heard, 400))}»</i>` : '📝 Понял так:')
    out.push('')
    const changed = opts.view.lines.filter((l) => cartQty(opts.before, l.documentId) !== l.qty)
    const removed = opts.before.filter((b) => !opts.after.some((a) => a.documentId === b.documentId))
    out.push('<b>Корзина будет такой:</b>')
    for (const l of opts.view.lines) {
        const mark = changed.some((c) => c.documentId === l.documentId) ? ' 🆕' : ''
        out.push(`• ${escapeHtml(l.name)} × ${l.qty} — ${fmtMoney(l.basePrice * l.qty)}${mark}`)
    }
    if (!opts.view.lines.length) out.push('(пусто)')
    if (removed.length) out.push(`Уберу: ${removed.length} ${removed.length === 1 ? 'позицию' : 'позиции'}`)
    if (opts.view.discountTotal > 0) out.push(`Скидка: −${fmtMoney(opts.view.discountTotal)}`)
    out.push(`<b>Итого: ${fmtMoney(opts.view.total)}</b>`)
    if (opts.unknown.length) out.push('', `❓ Не нашёл в меню: ${escapeHtml(opts.unknown.join(', '))}`)
    if (opts.note) out.push('', `📝 Пожелание: ${escapeHtml(opts.note)}`)
    out.push('', 'Всё верно?')
    return out.join('\n')
}

// ───────────── Баллы ─────────────

export function fmtPoints(n: number): string {
    return Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
}

export function bonusText(info: {
    linked: boolean
    balance?: number
    links?: { site: string; bot: string | null }
    settings: { cashbackEnabled: boolean; cashbackPercent: number; maxSpendPercent: number; referralEnabled: boolean; referralFriendDiscount: number; referralReward: number }
}): string {
    const s = info.settings
    const out: string[] = ['🎁 <b>Бонусы SOUP PACK</b>', '']
    if (info.linked) out.push(`На счёте: <b>${fmtPoints(info.balance || 0)}</b> баллов (1 балл = 1 сум)`, '')
    if (s.cashbackEnabled) {
        out.push(`• ${s.cashbackPercent}% с каждого заказа возвращаются баллами`)
        out.push(`• Баллами можно оплатить до ${s.maxSpendPercent}% заказа`)
    }
    if (s.referralEnabled) {
        out.push(`• Приведите друга: ему скидка ${fmtMoney(s.referralFriendDiscount)} на первый заказ, вам ${fmtPoints(s.referralReward)} баллов, когда он получит заказ`)
    }
    if (info.linked && s.referralEnabled && info.links) {
        out.push('', 'Ваша ссылка для друзей:', escapeHtml(info.links.bot || info.links.site))
    }
    if (!info.linked) {
        out.push('', 'Чтобы копить и тратить баллы, подтвердите номер — нажмите кнопку «📱 Отправить мой номер» ниже.')
    }
    return out.join('\n')
}
