import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api } from '@/services/api'

export type LoyaltyConfig = {
    cashbackEnabled: boolean
    cashbackPercent: number
    maxSpendPercent: number
    referralEnabled: boolean
    referralFriendDiscount: number
    referralReward: number
    birthdayEnabled: boolean
    birthdayGift: number
    botUsername: string | null
}

export type LoyaltyEntry = {
    id: number
    kind: 'earn' | 'spend' | 'refund' | 'reversal' | 'referral' | 'birthday' | 'expire' | 'adjust'
    amount: number
    comment?: string | null
    createdAt: string
    expiresAt?: string | null
    orderCode?: string | null
}

export type LoyaltyMe = {
    found: boolean
    balance: number
    telegramLinked?: boolean
    birthDate?: string | null
    referralCode?: string
    referralLinks?: { site: string; bot: string | null }
    invitedCount?: number
    canUseReferral?: boolean
    giftExpiresAt?: string | null
    entries: LoyaltyEntry[]
    settings: LoyaltyConfig
}

export type LoyaltyQuote = {
    balance: number
    maxSpend: number
    spend: number
    telegramLinked: boolean
    referralDiscount: number
    referralError: string | null
    payable: number
    earn: number
    settings: LoyaltyConfig
}

const REF_KEY = 'souppack.ref.v1'

export const KIND_LABEL: Record<LoyaltyEntry['kind'], string> = {
    earn: 'Кешбэк за заказ',
    spend: 'Оплата баллами',
    refund: 'Возврат баллов',
    reversal: 'Отмена начисления',
    referral: 'За приглашённого друга',
    birthday: 'Подарок ко дню рождения',
    expire: 'Сгорели подарочные',
    adjust: 'Начисление от магазина',
}

export const REFERRAL_ERRORS: Record<string, string> = {
    REFERRAL_NOT_FOUND: 'Такого кода нет',
    REFERRAL_OWN: 'Это ваш собственный код',
    REFERRAL_NOT_FIRST: 'Код друга действует только на первый заказ',
}

export function fmtPoints(n: number | null | undefined): string {
    return new Intl.NumberFormat('ru-RU').format(Math.round(Number(n || 0)))
}

export const useLoyalty = defineStore('loyalty', () => {
    const config = ref<LoyaltyConfig | null>(null)
    const me = ref<LoyaltyMe | null>(null)
    /** Код друга из ссылки ?ref=КОД — живёт до первого заказа. */
    const refCode = ref<string>('')

    if (import.meta.client) {
        try { refCode.value = localStorage.getItem(REF_KEY) || '' } catch { /* noop */ }
    }

    function rememberRef(code: string) {
        const c = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12)
        refCode.value = c
        if (import.meta.client) {
            try { c ? localStorage.setItem(REF_KEY, c) : localStorage.removeItem(REF_KEY) } catch { /* noop */ }
        }
    }

    async function fetchConfig() {
        if (config.value) return config.value
        try { config.value = (await api.get('/loyalty/config')).data?.data ?? null } catch { config.value = null }
        return config.value
    }

    async function fetchMe(phone: string) {
        try {
            me.value = (await api.post('/loyalty/me', { phone })).data?.data ?? null
            if (me.value?.settings) config.value = me.value.settings
        } catch { me.value = null }
        return me.value
    }

    async function quote(input: { phone: string; total: number; spendPoints?: number; referralCode?: string | null }): Promise<LoyaltyQuote | null> {
        try { return (await api.post('/loyalty/quote', input)).data?.data ?? null } catch { return null }
    }

    async function requestOtp(phone: string) {
        await api.post('/loyalty/otp', { phone })
    }

    async function checkOtp(phone: string, code: string): Promise<boolean> {
        try { return !!(await api.post('/loyalty/otp/check', { phone, code })).data?.data?.ok } catch { return false }
    }

    function botLink(start: string): string | null {
        const u = config.value?.botUsername || me.value?.settings?.botUsername
        return u ? `https://t.me/${u}?start=${start}` : null
    }

    return { config, me, refCode, rememberRef, fetchConfig, fetchMe, quote, requestOtp, checkOtp, botLink }
})
