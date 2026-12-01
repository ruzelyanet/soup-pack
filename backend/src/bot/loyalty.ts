/**
 * Порт бота к программе лояльности: привязка чата к клиенту, баллы, повтор заказа, оценка.
 * Реализация на Strapi — тонкая обёртка над `api::loyalty.loyalty`; в тестах подменяется фейком.
 */
import type { CartLine } from './texts'

export type LoyaltyTerms = {
    cashbackEnabled: boolean
    cashbackPercent: number
    maxSpendPercent: number
    referralEnabled: boolean
    referralFriendDiscount: number
    referralReward: number
}

export type ChatLoyalty =
    | { linked: false; settings: LoyaltyTerms }
    | {
          linked: true
          phone: string
          balance: number
          referralCode: string
          links: { site: string; bot: string | null }
          settings: LoyaltyTerms
      }

export type CheckoutPreview = {
    /** Можно ли списывать баллы: чат привязан именно к этому номеру. */
    canSpend: boolean
    balance: number
    maxSpend: number
    /** Сколько спишется при выбранном «списать». */
    spend: number
    referralDiscount: number
    referralError: string | null
    payable: number
    earn: number
}

export interface LoyaltyPort {
    link(chatId: string, phone: string, names: { fullName?: string | null; username?: string | null }): Promise<void>
    info(chatId: string): Promise<ChatLoyalty>
    preview(chatId: string, phone: string, total: number, usePoints: boolean, referralCode: string | null): Promise<CheckoutPreview>
    repeatCart(chatId: string, orderCode: string): Promise<CartLine[] | null>
    feedback(orderId: number, chatId: string, rating: 'up' | 'down' | null, comment?: string | null): Promise<boolean>
    optOut(chatId: string, value: boolean): Promise<boolean>
}

const svc = (strapi: any) => strapi.service('api::loyalty.loyalty')
const norm = (p: string) => '+998' + String(p || '').replace(/\D/g, '').slice(-9)

export class StrapiLoyalty implements LoyaltyPort {
    constructor(private strapi: any) {}

    async link(chatId: string, phone: string, names: { fullName?: string | null; username?: string | null }) {
        await svc(this.strapi).linkTelegram(chatId, phone, names)
    }

    async info(chatId: string): Promise<ChatLoyalty> {
        return svc(this.strapi).chatInfo(chatId)
    }

    async preview(chatId: string, phone: string, total: number, usePoints: boolean, referralCode: string | null) {
        const s = svc(this.strapi)
        const linked = await s.clientByChat(chatId)
        const canSpend = !!linked && norm(linked.phone) === norm(phone)
        const q = await s.quote({ phone, total, spendPoints: canSpend && usePoints ? Number.MAX_SAFE_INTEGER : 0, referralCode })
        return {
            canSpend,
            balance: canSpend ? q.balance : 0,
            maxSpend: canSpend ? q.maxSpend : 0,
            spend: canSpend && usePoints ? q.spend : 0,
            referralDiscount: q.referralDiscount,
            referralError: q.referralError,
            payable: q.payable,
            earn: q.earn,
        }
    }

    async repeatCart(chatId: string, orderCode: string) {
        return svc(this.strapi).repeatCart(chatId, orderCode)
    }

    async feedback(orderId: number, chatId: string, rating: 'up' | 'down' | null, comment?: string | null) {
        return svc(this.strapi).saveFeedback(orderId, chatId, rating, comment)
    }

    async optOut(chatId: string, value: boolean) {
        return svc(this.strapi).setOptOut(chatId, value)
    }
}
