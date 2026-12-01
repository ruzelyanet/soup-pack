import { api } from './api'

export interface LoyaltySettings {
    cashbackEnabled: boolean
    cashbackPercent: number
    maxSpendPercent: number
    referralEnabled: boolean
    referralFriendDiscount: number
    referralReward: number
    birthdayEnabled: boolean
    birthdayGift: number
    birthdayDaysBefore: number
    birthdayValidDays: number
    statusNotifications: boolean
    feedbackEnabled: boolean
    remindersEnabled: boolean
    reminderHour: number
    reminderMinOrders: number
}

export type LoyaltyKind = 'earn' | 'spend' | 'refund' | 'reversal' | 'referral' | 'birthday' | 'expire' | 'adjust'

export interface LoyaltyEntry {
    id: number
    kind: LoyaltyKind
    amount: number
    comment?: string | null
    expiresAt?: string | null
    createdAt: string
    order?: { id: number; code: string } | null
    createdByEmployee?: { id: number; fullName: string } | null
}

type ClientLite = { id: number; documentId: string; fullName?: string; phone?: string }

export interface ClientLoyalty {
    balance: number
    entries: LoyaltyEntry[]
    invited: ClientLite[]
    referralCode: string | null
    referredBy: ClientLite | null
    telegramLinkedAt: string | null
    marketingOptOut: boolean
    lastReminderAt: string | null
}

const d = (res: any) => res.data?.data

export const Loyalty = {
    async settings(): Promise<LoyaltySettings> { return d(await api.get('/staff/loyalty/settings')) },
    async saveSettings(patch: Partial<LoyaltySettings>): Promise<LoyaltySettings> { return d(await api.put('/staff/loyalty/settings', patch)) },
    async runJobs(): Promise<{ daily: { birthdays: number; expired: number }; reminders: number }> { return d(await api.post('/staff/loyalty/run', {})) },
    async client(documentId: string): Promise<ClientLoyalty> { return d(await api.get(`/staff/clients/${documentId}/loyalty`)) },
    async adjust(documentId: string, amount: number, comment: string): Promise<ClientLoyalty> {
        return d(await api.post(`/staff/clients/${documentId}/loyalty/adjust`, { amount, comment }))
    },
}

export const KIND_LABEL: Record<LoyaltyKind, string> = {
    earn: 'Кешбэк',
    spend: 'Оплата баллами',
    refund: 'Возврат баллов',
    reversal: 'Отмена начисления',
    referral: 'За друга',
    birthday: 'Подарок ко ДР',
    expire: 'Сгорание',
    adjust: 'Корректировка',
}

export function pts(n: number | null | undefined): string {
    return new Intl.NumberFormat('ru-RU').format(Math.round(Number(n || 0)))
}
