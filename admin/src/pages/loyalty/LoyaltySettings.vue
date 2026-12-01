<script setup lang="ts">
import { onMounted, ref } from 'vue'
import AppTopbar from '@/components/AppTopbar.vue'
import Button from 'primevue/button'
import InputNumber from 'primevue/inputnumber'
import ToggleSwitch from 'primevue/toggleswitch'
import { useToast } from 'primevue/usetoast'
import { Loyalty, type LoyaltySettings, pts } from '@/services/loyalty'

const toast = useToast()
const s = ref<LoyaltySettings | null>(null)
const saving = ref(false)
const running = ref(false)

onMounted(async () => {
    try { s.value = await Loyalty.settings() }
    catch (e: any) { toast.add({ severity: 'error', summary: 'Ошибка', detail: e?.message, life: 3000 }) }
})

async function save() {
    if (!s.value) return
    saving.value = true
    try {
        s.value = await Loyalty.saveSettings(s.value)
        toast.add({ severity: 'success', summary: 'Сохранено', life: 1500 })
    } catch (e: any) {
        toast.add({ severity: 'error', summary: 'Ошибка', detail: e?.response?.data?.error?.message || e?.message, life: 3000 })
    } finally {
        saving.value = false
    }
}

async function runNow() {
    running.value = true
    try {
        const r = await Loyalty.runJobs()
        toast.add({
            severity: 'success', summary: 'Готово',
            detail: `Подарков ко ДР: ${r.daily.birthdays}, сгорело подарков: ${r.daily.expired}, напоминаний: ${r.reminders}`,
            life: 5000,
        })
    } catch (e: any) {
        toast.add({ severity: 'error', summary: 'Ошибка', detail: e?.message, life: 3000 })
    } finally {
        running.value = false
    }
}
</script>

<template>
    <AppTopbar title="Лояльность" subtitle="Кешбэк, приглашения, дни рождения, напоминания и статусы в Telegram">
        <template #actions>
            <Button label="Сохранить" icon="pi pi-check" :loading="saving" @click="save" />
        </template>
    </AppTopbar>

    <div v-if="!s" class="p-8 text-ink-400">Загрузка…</div>
    <div v-else class="p-8 grid lg:grid-cols-2 gap-6">
        <section class="bg-white rounded-2xl p-6 space-y-3">
            <div class="flex items-center justify-between gap-3 font-display font-bold"><span>🎁 Кешбэк баллами</span><ToggleSwitch v-model="s.cashbackEnabled" /></div>
            <p class="text-sm text-ink-500 m-0">Баллы начисляются, когда заказ получает статус «Завершён». 1 балл = 1 сум. Тратить баллы можно на сайте (с кодом из Telegram) и в боте.</p>
            <div class="grid grid-cols-2 gap-3">
                <label class="flex flex-col gap-1 text-xs font-bold uppercase tracking-wider text-ink-400">Начислять, % от заказа<InputNumber v-model="s.cashbackPercent" :min="0" :max="50" suffix=" %" input-class="w-full" /></label>
                <label class="flex flex-col gap-1 text-xs font-bold uppercase tracking-wider text-ink-400">Оплачивать баллами до, % заказа<InputNumber v-model="s.maxSpendPercent" :min="0" :max="100" suffix=" %" input-class="w-full" /></label>
            </div>
            <p class="text-sm text-ink-500 m-0">Пример: заказ на 150 000 сум → начислим {{ pts(150000 * s.cashbackPercent / 100) }} баллов; в следующий раз баллами можно оплатить до {{ pts(150000 * s.maxSpendPercent / 100) }} сум.</p>
        </section>

        <section class="bg-white rounded-2xl p-6 space-y-3">
            <div class="flex items-center justify-between gap-3 font-display font-bold"><span>🤝 Приведи друга</span><ToggleSwitch v-model="s.referralEnabled" /></div>
            <p class="text-sm text-ink-500 m-0">У каждого клиента своя ссылка. Друг получает скидку на первый заказ, пригласивший — баллы, когда друг получит заказ.</p>
            <div class="grid grid-cols-2 gap-3">
                <label class="flex flex-col gap-1 text-xs font-bold uppercase tracking-wider text-ink-400">Скидка другу, сум<InputNumber v-model="s.referralFriendDiscount" :min="0" locale="ru-RU" input-class="w-full" /></label>
                <label class="flex flex-col gap-1 text-xs font-bold uppercase tracking-wider text-ink-400">Баллы пригласившему<InputNumber v-model="s.referralReward" :min="0" locale="ru-RU" input-class="w-full" /></label>
            </div>
        </section>

        <section class="bg-white rounded-2xl p-6 space-y-3">
            <div class="flex items-center justify-between gap-3 font-display font-bold"><span>🎂 День рождения</span><ToggleSwitch v-model="s.birthdayEnabled" /></div>
            <p class="text-sm text-ink-500 m-0">Клиент указывает дату рождения в кабинете один раз (исправить может только сотрудник). Подарок приходит в Telegram; непотраченные подарочные баллы сгорают.</p>
            <div class="grid grid-cols-3 gap-3">
                <label class="flex flex-col gap-1 text-xs font-bold uppercase tracking-wider text-ink-400">Подарок, баллов<InputNumber v-model="s.birthdayGift" :min="0" locale="ru-RU" input-class="w-full" /></label>
                <label class="flex flex-col gap-1 text-xs font-bold uppercase tracking-wider text-ink-400">За сколько дней<InputNumber v-model="s.birthdayDaysBefore" :min="0" :max="30" input-class="w-full" /></label>
                <label class="flex flex-col gap-1 text-xs font-bold uppercase tracking-wider text-ink-400">Действует, дней после ДР<InputNumber v-model="s.birthdayValidDays" :min="1" :max="90" input-class="w-full" /></label>
            </div>
        </section>

        <section class="bg-white rounded-2xl p-6 space-y-3">
            <div class="flex items-center justify-between gap-3 font-display font-bold"><span>🔁 Напоминание «супы заканчиваются»</span><ToggleSwitch v-model="s.remindersEnabled" /></div>
            <p class="text-sm text-ink-500 m-0">По истории заказов считаем ритм клиента (обычно раз в N дней) и за день до «пора» присылаем в Telegram прошлый заказ с кнопкой «Повторить». Не чаще раза между заказами, не при активном заказе; клиент может отписаться.</p>
            <div class="grid grid-cols-2 gap-3">
                <label class="flex flex-col gap-1 text-xs font-bold uppercase tracking-wider text-ink-400">Час отправки (Ташкент)<InputNumber v-model="s.reminderHour" :min="0" :max="23" suffix=":00" input-class="w-full" /></label>
                <label class="flex flex-col gap-1 text-xs font-bold uppercase tracking-wider text-ink-400">Минимум выполненных заказов<InputNumber v-model="s.reminderMinOrders" :min="2" :max="20" input-class="w-full" /></label>
            </div>
        </section>

        <section class="bg-white rounded-2xl p-6 space-y-3">
            <div class="flex items-center justify-between gap-3 font-display font-bold"><span>📣 Статусы заказа в Telegram</span><ToggleSwitch v-model="s.statusNotifications" /></div>
            <p class="text-sm text-ink-500 m-0">Принят → подтверждён → в пути → доставлен / отменён. Приходят клиентам, которые привязали Telegram (подтвердили номер в боте), и всем, кто заказал через бота.</p>
            <div class="flex items-center justify-between gap-3 font-display font-bold mt-3"><span class="text-sm">👍/👎 Оценка после доставки</span><ToggleSwitch v-model="s.feedbackEnabled" /></div>
            <p class="text-sm text-ink-500 m-0">Оценка и комментарий видны в карточке заказа.</p>
        </section>

        <section class="bg-white rounded-2xl p-6 space-y-3">
            <div class="font-display font-bold">Проверить сейчас</div>
            <p class="text-sm text-ink-500 m-0">Планировщик сам запускается каждые 15 минут: подарки — с 10:00, напоминания — в заданный час. Кнопка прогоняет всё немедленно, без учёта часа.</p>
            <Button label="Запустить проверку" icon="pi pi-play" severity="secondary" outlined :loading="running" @click="runNow" />
        </section>
    </div>
</template>
