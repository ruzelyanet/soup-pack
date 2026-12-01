<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useToast } from 'primevue/usetoast'
import Icon from '@/components/Icon.vue'
import { useAuth } from '@/stores/auth'
import { useLoyalty, KIND_LABEL, fmtPoints } from '@/stores/loyalty'
import { api } from '@/services/api'

const auth = useAuth()
const loyalty = useLoyalty()
const toast = useToast()
const share = useShare()

const me = computed(() => loyalty.me)
const cfg = computed(() => loyalty.me?.settings || loyalty.config)
const showAll = ref(false)
const entries = computed(() => (showAll.value ? me.value?.entries : me.value?.entries.slice(0, 5)) || [])
const shareUrl = computed(() => me.value?.referralLinks?.site || '')
const tgLink = computed(() => loyalty.botLink('link'))

async function load() {
    if (auth.client?.phone) await loyalty.fetchMe(auth.client.phone)
}
onMounted(load)
watch(() => auth.client?.phone, load)

// Обновить, когда клиент вернулся из Telegram после привязки.
if (import.meta.client) {
    const onVis = () => { if (document.visibilityState === 'visible') load() }
    onMounted(() => document.addEventListener('visibilitychange', onVis))
    onBeforeUnmount(() => document.removeEventListener('visibilitychange', onVis))
}

function onShare() {
    const c = cfg.value
    share({
        title: 'SOUP PACK',
        text: c?.referralEnabled
            ? `Попробуй супы SOUP PACK — по моей ссылке скидка ${fmtPoints(c.referralFriendDiscount)} сум на первый заказ 🍲`
            : 'Попробуй супы SOUP PACK 🍲',
        url: shareUrl.value,
    })
}

/* День рождения — указывается один раз. */
const birth = ref('')
const savingBirth = ref(false)
async function saveBirth() {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birth.value) || !auth.client?.phone) return
    if (!confirm(`Дата рождения ${new Date(birth.value + 'T00:00:00').toLocaleDateString('ru-RU')} — верно? Изменить её потом можно только через поддержку.`)) return
    savingBirth.value = true
    try {
        await api.post('/clients/update-me', { phone: auth.client.phone, birthDate: birth.value })
        await load()
        toast.add({ severity: 'success', summary: 'Сохранили — ждите подарок 🎂', life: 2500 })
    } catch {
        toast.add({ severity: 'error', summary: 'Не удалось сохранить', life: 2500 })
    } finally {
        savingBirth.value = false
    }
}
const birthLabel = computed(() => me.value?.birthDate
    ? new Date(me.value.birthDate + 'T00:00:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })
    : '')

function shortDate(s?: string | null) {
    return s ? new Date(s).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }) : ''
}
</script>

<template>
    <section v-if="me && cfg" class="px-4 pt-[22px] flex flex-col gap-2.5">
        <h2 class="m-0 font-display font-extrabold text-[20px] -tracking-[.02em] px-1">Бонусы</h2>

        <!-- Баланс -->
        <div class="bg-deep text-deepink rounded-[24px] p-[18px] flex flex-col gap-2">
            <div class="flex items-center gap-2 text-[12px] font-extrabold uppercase tracking-wider opacity-80">
                <Icon name="gift" :size="16" /> На счёте
            </div>
            <div class="font-display font-black text-[34px] leading-none">
                {{ fmtPoints(me.balance) }} <span class="text-[16px] font-extrabold opacity-80">баллов</span>
            </div>
            <div class="text-[13px] opacity-85 leading-snug">
                <template v-if="cfg.cashbackEnabled">
                    {{ cfg.cashbackPercent }}% с каждого заказа возвращаются баллами. 1 балл = 1 сум, оплатить можно до {{ cfg.maxSpendPercent }}% заказа.
                </template>
            </div>
            <div v-if="me.giftExpiresAt" class="rounded-[14px] bg-btr text-ink px-3 py-2 text-[13px] font-bold">
                🎂 Подарок ко дню рождения действует до {{ shortDate(me.giftExpiresAt) }}
            </div>
        </div>

        <!-- Telegram -->
        <div v-if="!me.telegramLinked" class="bg-sf rounded-[20px] p-4 flex flex-col gap-2.5">
            <div class="font-extrabold text-[15px]">Подключите Telegram</div>
            <ul class="m-0 pl-4 text-[13px] text-mut flex flex-col gap-1">
                <li>статусы заказа: подтвердили, в пути, доставлен</li>
                <li>оплата заказа баллами</li>
                <li>подарок ко дню рождения и напоминание, когда супы заканчиваются</li>
            </ul>
            <a v-if="tgLink" :href="tgLink" target="_blank" rel="noopener"
               class="h-12 rounded-[14px] bg-[#2AABEE] text-white font-extrabold flex items-center justify-center gap-2 no-underline">
                Открыть бота и подтвердить номер
            </a>
            <span v-else class="text-[12px] text-fnt">Бот временно недоступен — попробуйте позже.</span>
            <span class="text-[11px] text-fnt">В боте нажмите «Отправить мой номер» — номер должен совпадать с {{ auth.client?.phone }}.</span>
        </div>
        <div v-else class="bg-sf rounded-[16px] px-4 py-3 flex items-center gap-2 text-[14px] font-bold">
            <span class="pi pi-check-circle text-ok"></span> Telegram подключён
        </div>

        <!-- Приведи друга -->
        <div v-if="cfg.referralEnabled && me.referralCode" class="bg-sf rounded-[20px] p-4 flex flex-col gap-2.5">
            <div class="font-extrabold text-[15px]">Приведите друга</div>
            <div class="text-[13px] text-mut leading-snug">
                Другу — скидка {{ fmtPoints(cfg.referralFriendDiscount) }} сум на первый заказ, вам — {{ fmtPoints(cfg.referralReward) }} баллов, когда он получит заказ.
            </div>
            <div class="flex items-center gap-2">
                <span class="flex-1 min-w-0 rounded-[12px] bg-sf2 px-3 py-2.5 font-mono font-bold text-[15px] tracking-wider">{{ me.referralCode }}</span>
                <button type="button" @click="onShare"
                        class="h-11 px-4 rounded-[12px] bg-ink text-bg font-extrabold text-[14px] flex items-center gap-2">
                    <Icon name="share" :size="16" /> Поделиться
                </button>
            </div>
            <div v-if="me.invitedCount" class="text-[12px] text-fnt">Вы пригласили: {{ me.invitedCount }}</div>
        </div>

        <!-- День рождения -->
        <div v-if="cfg.birthdayEnabled" class="bg-sf rounded-[20px] p-4 flex flex-col gap-2">
            <div class="font-extrabold text-[15px]">🎂 День рождения</div>
            <template v-if="me.birthDate">
                <div class="text-[14px] text-mut">{{ birthLabel }} — пришлём подарок {{ fmtPoints(cfg.birthdayGift) }} баллов.</div>
            </template>
            <template v-else>
                <div class="text-[13px] text-mut">Укажите дату — к празднику подарим {{ fmtPoints(cfg.birthdayGift) }} баллов. Указать можно один раз.</div>
                <div class="flex gap-2">
                    <input v-model="birth" type="date" class="flex-1 h-11 rounded-[12px] bg-sf2 px-3 text-ink font-bold" />
                    <button type="button" :disabled="!birth || savingBirth" @click="saveBirth"
                            class="h-11 px-4 rounded-[12px] bg-ink text-bg font-extrabold text-[14px] disabled:opacity-50">Сохранить</button>
                </div>
            </template>
        </div>

        <!-- История -->
        <div v-if="me.entries.length" class="bg-sf rounded-[20px] p-4 flex flex-col gap-1">
            <div class="font-extrabold text-[15px] mb-1">История баллов</div>
            <div v-for="e in entries" :key="e.id" class="flex items-center gap-3 py-1.5 text-[13px]">
                <span class="flex-1 min-w-0">
                    <span class="font-bold">{{ KIND_LABEL[e.kind] || e.kind }}</span>
                    <span v-if="e.orderCode" class="text-fnt"> · {{ e.orderCode }}</span>
                </span>
                <span class="font-extrabold whitespace-nowrap" :class="e.amount < 0 ? 'text-mut' : 'text-ok'">
                    {{ e.amount > 0 ? '+' : '' }}{{ fmtPoints(e.amount) }}
                </span>
                <span class="w-14 text-right text-[11px] text-fnt">{{ shortDate(e.createdAt) }}</span>
            </div>
            <button v-if="me.entries.length > 5" type="button" class="self-start text-[12px] font-bold text-acct mt-1"
                    @click="showAll = !showAll">{{ showAll ? 'Свернуть' : 'Показать всё' }}</button>
        </div>
    </section>
</template>
