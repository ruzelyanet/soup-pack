<script setup lang="ts">
/**
 * Баллы и код друга на оформлении. Отдаёт наружу (v-model) то, что уйдёт в заказ:
 * { spendPoints, otp, referralCode } и суммы для чека (pointsUsed, referralDiscount, earn).
 * Списать баллы можно только с кодом, который бот присылает в привязанный Telegram.
 */
import { computed, ref, watch } from 'vue'
import Icon from '@/components/Icon.vue'
import { useLoyalty, fmtPoints, REFERRAL_ERRORS, type LoyaltyQuote } from '@/stores/loyalty'

export type CheckoutLoyaltyState = {
    spendPoints: number
    otp: string
    referralCode: string
    pointsUsed: number
    referralDiscount: number
    earn: number
}

const props = defineProps<{ phone: string | null; total: number }>()
const model = defineModel<CheckoutLoyaltyState>({ required: true })

const loyalty = useLoyalty()
const q = ref<LoyaltyQuote | null>(null)
const usePoints = ref(false)
const otpStage = ref<'idle' | 'sending' | 'sent' | 'ok'>('idle')
const otp = ref('')
const otpError = ref('')
const refInput = ref(loyalty.refCode || '')
const refOpen = ref(!!loyalty.refCode)

let seq = 0
let timer: ReturnType<typeof setTimeout> | null = null
function refresh() {
    if (timer) clearTimeout(timer)
    timer = setTimeout(async () => {
        if (!props.phone || !(props.total > 0)) { q.value = null; return }
        const my = ++seq
        const res = await loyalty.quote({
            phone: props.phone,
            total: props.total,
            spendPoints: usePoints.value && otpStage.value === 'ok' ? Number.MAX_SAFE_INTEGER : 0,
            referralCode: refInput.value.trim() || null,
        })
        if (my === seq) q.value = res
    }, 300)
}
watch(() => [props.phone, props.total, refInput.value, usePoints.value, otpStage.value], refresh, { immediate: true })
// Сменили номер — подтверждение было для другого номера.
watch(() => props.phone, () => { usePoints.value = false; otpStage.value = 'idle'; otp.value = '' })

watch(q, (v) => {
    model.value = {
        spendPoints: usePoints.value && otpStage.value === 'ok' ? (v?.spend || 0) : 0,
        otp: otpStage.value === 'ok' ? otp.value : '',
        referralCode: v?.referralDiscount ? refInput.value.trim() : '',
        pointsUsed: usePoints.value && otpStage.value === 'ok' ? (v?.spend || 0) : 0,
        referralDiscount: v?.referralDiscount || 0,
        earn: v?.earn || 0,
    }
})

const tgLink = computed(() => loyalty.botLink('link'))
const showReferral = computed(() => !!q.value?.settings?.referralEnabled && !(q.value?.balance && !refInput.value))

async function sendOtp() {
    if (!props.phone) return
    otpError.value = ''
    otpStage.value = 'sending'
    try {
        await loyalty.requestOtp(props.phone)
        otpStage.value = 'sent'
    } catch (e: any) {
        const msg = e?.response?.data?.error?.message
        otpError.value = msg === 'OTP_TOO_OFTEN' ? 'Код уже отправлен — подождите минуту'
            : msg === 'TELEGRAM_NOT_LINKED' ? 'Сначала подтвердите номер в Telegram-боте'
            : msg === 'BOT_OFFLINE' ? 'Бот временно недоступен'
            : 'Не удалось отправить код'
        otpStage.value = msg === 'OTP_TOO_OFTEN' ? 'sent' : 'idle'
    }
}
async function confirmOtp() {
    if (!props.phone || otp.value.trim().length !== 4) return
    if (await loyalty.checkOtp(props.phone, otp.value.trim())) {
        otpStage.value = 'ok'
        usePoints.value = true
        otpError.value = ''
    } else {
        otpError.value = 'Неверный код'
    }
}
function togglePoints() {
    if (usePoints.value) { usePoints.value = false; return }
    if (otpStage.value === 'ok') { usePoints.value = true; return }
    sendOtp()
}
</script>

<template>
    <fieldset v-if="q && (q.balance > 0 || showReferral || q.earn > 0)" class="m-0 p-0 border-0 flex flex-col gap-2.5">
        <legend class="font-display font-extrabold text-[18px] mb-2">Бонусы</legend>

        <!-- Баллы -->
        <div v-if="q.balance > 0" class="bg-sf rounded-[20px] p-4 flex flex-col gap-2.5">
            <div class="flex items-center gap-3">
                <span class="size-10 rounded-xl bg-btr text-ink flex items-center justify-center shrink-0"><Icon name="gift" :size="20" /></span>
                <span class="flex-1 min-w-0">
                    <span class="block font-extrabold text-[15px]">{{ fmtPoints(q.balance) }} баллов</span>
                    <span class="block text-[12px] text-fnt">
                        можно оплатить до {{ fmtPoints(q.maxSpend) }} сум этого заказа
                    </span>
                </span>
                <button v-if="q.telegramLinked && q.maxSpend > 0" type="button" @click="togglePoints"
                        :disabled="otpStage === 'sending'"
                        class="h-10 px-3 rounded-[12px] font-extrabold text-[13px] shrink-0"
                        :class="usePoints && otpStage === 'ok' ? 'bg-ink text-bg' : 'bg-sf2 text-ink'">
                    {{ usePoints && otpStage === 'ok' ? '✓ Списываем' : 'Списать' }}
                </button>
            </div>

            <template v-if="!q.telegramLinked">
                <div class="text-[12px] text-mut">Чтобы оплачивать баллами, подтвердите номер в Telegram — пришлём туда код.</div>
                <a v-if="tgLink" :href="tgLink" target="_blank" rel="noopener"
                   class="h-10 rounded-[12px] bg-[#2AABEE] text-white font-extrabold text-[14px] flex items-center justify-center no-underline">
                    Подтвердить в Telegram
                </a>
            </template>

            <div v-if="otpStage === 'sent'" class="flex flex-col gap-1.5">
                <span class="text-[12px] text-mut">Отправили код в Telegram. Введите его:</span>
                <div class="flex gap-2">
                    <input v-model="otp" inputmode="numeric" maxlength="4" placeholder="0000"
                           class="w-28 h-11 rounded-[12px] bg-sf2 px-3 text-center font-mono font-extrabold text-[18px] tracking-[.3em] text-ink"
                           @keyup.enter="confirmOtp" />
                    <button type="button" @click="confirmOtp" :disabled="otp.trim().length !== 4"
                            class="h-11 px-4 rounded-[12px] bg-ink text-bg font-extrabold text-[14px] disabled:opacity-50">Применить</button>
                    <button type="button" @click="sendOtp" class="h-11 px-2 text-[12px] font-bold text-acct">ещё раз</button>
                </div>
            </div>
            <span v-if="otpError" class="text-[12px] font-bold text-acct">{{ otpError }}</span>
        </div>

        <!-- Код друга -->
        <div v-if="showReferral" class="bg-sf rounded-[20px] p-4 flex flex-col gap-2">
            <button v-if="!refOpen" type="button" class="self-start text-[14px] font-extrabold text-acct" @click="refOpen = true">
                Есть код от друга?
            </button>
            <template v-else>
                <label class="text-[13px] font-extrabold">Код от друга</label>
                <input v-model="refInput" maxlength="12" placeholder="Например, AB7K2Q"
                       class="h-11 rounded-[12px] bg-sf2 px-3 font-mono font-bold uppercase tracking-wider text-ink" />
                <span v-if="q.referralDiscount > 0" class="text-[12px] font-bold text-ok">
                    ✓ Скидка {{ fmtPoints(q.referralDiscount) }} сум на первый заказ
                </span>
                <span v-else-if="q.referralError && refInput.trim()" class="text-[12px] font-bold text-acct">
                    {{ REFERRAL_ERRORS[q.referralError] || 'Код не подошёл' }}
                </span>
            </template>
        </div>

        <div v-if="q.earn > 0" class="text-[12px] text-fnt px-1">
            🎁 После доставки начислим {{ fmtPoints(q.earn) }} баллов
        </div>
    </fieldset>
</template>
