<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputNumber from 'primevue/inputnumber'
import InputText from 'primevue/inputtext'
import SelectButton from 'primevue/selectbutton'
import { useToast } from 'primevue/usetoast'
import { Loyalty, KIND_LABEL, pts, type ClientLoyalty } from '@/services/loyalty'
import { useAuth } from '@/stores/auth'

const props = defineProps<{ documentId: string }>()
const toast = useToast()
const auth = useAuth()
const data = ref<ClientLoyalty | null>(null)
const loading = ref(true)
const showAll = ref(false)

async function load() {
    loading.value = true
    try { data.value = await Loyalty.client(props.documentId) }
    catch (e: any) { toast.add({ severity: 'error', summary: 'Баллы', detail: e?.response?.data?.error?.message || e?.message, life: 3000 }) }
    finally { loading.value = false }
}
onMounted(load)
watch(() => props.documentId, load)

const entries = computed(() => (showAll.value ? data.value?.entries : data.value?.entries.slice(0, 6)) || [])

const dialog = ref(false)
const sign = ref<'+' | '-'>('+')
const amount = ref<number | null>(null)
const comment = ref('')
async function adjust() {
    if (!amount.value || !comment.value.trim()) return
    try {
        data.value = await Loyalty.adjust(props.documentId, sign.value === '+' ? amount.value : -amount.value, comment.value.trim())
        dialog.value = false
        amount.value = null
        comment.value = ''
        toast.add({ severity: 'success', summary: 'Баланс изменён', life: 1500 })
    } catch (e: any) {
        const msg = e?.response?.data?.error?.message
        toast.add({ severity: 'error', summary: 'Ошибка', detail: msg === 'NOT_ENOUGH_POINTS' ? 'Недостаточно баллов' : msg || e?.message, life: 3000 })
    }
}
function fmtDate(s?: string | null) {
    return s ? new Date(s).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '—'
}
</script>

<template>
    <div class="bg-white rounded-3xl p-5 space-y-4">
        <div class="flex items-center gap-3 flex-wrap">
            <div class="font-display font-bold text-lg flex-1">Баллы и привязки</div>
            <Button v-if="auth.role === 'manager'" label="Начислить / списать" icon="pi pi-plus-minus" size="small" severity="secondary" outlined
                    @click="dialog = true" />
        </div>
        <div v-if="loading && !data" class="text-sm text-ink-400">Загрузка…</div>
        <template v-else-if="data">
            <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div class="rounded-2xl bg-ink-50 p-4">
                    <div class="text-[10px] font-bold uppercase tracking-wider text-ink-400">Баланс</div>
                    <div class="font-display font-extrabold text-2xl mt-1">{{ pts(data.balance) }}</div>
                </div>
                <div class="rounded-2xl bg-ink-50 p-4">
                    <div class="text-[10px] font-bold uppercase tracking-wider text-ink-400">Telegram</div>
                    <div class="mt-1 text-sm font-semibold" :class="data.telegramLinkedAt ? 'text-olive-600' : 'text-ink-400'">
                        {{ data.telegramLinkedAt ? `привязан ${fmtDate(data.telegramLinkedAt)}` : 'не привязан' }}
                    </div>
                    <div v-if="data.marketingOptOut" class="text-[11px] text-ink-400">напоминания отключены</div>
                </div>
                <div class="rounded-2xl bg-ink-50 p-4">
                    <div class="text-[10px] font-bold uppercase tracking-wider text-ink-400">Код для друзей</div>
                    <div class="mt-1 font-mono font-semibold">{{ data.referralCode || '—' }}</div>
                    <div class="text-[11px] text-ink-400">пригласил: {{ data.invited.length }}</div>
                </div>
                <div class="rounded-2xl bg-ink-50 p-4">
                    <div class="text-[10px] font-bold uppercase tracking-wider text-ink-400">Пришёл по приглашению</div>
                    <RouterLink v-if="data.referredBy" :to="{ name: 'client', params: { id: data.referredBy.documentId } }"
                                class="mt-1 block text-sm font-semibold text-tomato-600 truncate">
                        {{ data.referredBy.fullName || data.referredBy.phone }}
                    </RouterLink>
                    <div v-else class="mt-1 text-sm text-ink-400">—</div>
                </div>
            </div>

            <div v-if="!data.entries.length" class="text-sm text-ink-400">Движений по баллам пока нет.</div>
            <div v-else class="divide-y divide-ink-100">
                <div v-for="e in entries" :key="e.id" class="py-2 flex items-center gap-3 text-sm">
                    <span class="w-28 shrink-0 text-ink-500">{{ KIND_LABEL[e.kind] || e.kind }}</span>
                    <span class="flex-1 min-w-0 truncate text-ink-600">
                        {{ e.comment }}
                        <span v-if="e.createdByEmployee" class="text-ink-400"> · {{ e.createdByEmployee.fullName }}</span>
                        <span v-if="e.expiresAt" class="text-ink-400"> · до {{ fmtDate(e.expiresAt) }}</span>
                    </span>
                    <span class="font-semibold whitespace-nowrap" :class="e.amount < 0 ? 'text-tomato-600' : 'text-olive-600'">
                        {{ e.amount > 0 ? '+' : '' }}{{ pts(e.amount) }}
                    </span>
                    <span class="w-16 text-right text-xs text-ink-400">{{ fmtDate(e.createdAt) }}</span>
                </div>
            </div>
            <button v-if="data.entries.length > 6" type="button" class="text-xs text-ink-500 underline" @click="showAll = !showAll">
                {{ showAll ? 'Свернуть' : `Показать все (${data.entries.length})` }}
            </button>
        </template>
    </div>

    <Dialog v-model:visible="dialog" modal header="Изменить баланс баллов" :style="{ width: '420px' }">
        <div class="space-y-3">
            <SelectButton v-model="sign" :options="[{ v: '+', l: 'Начислить' }, { v: '-', l: 'Списать' }]"
                          option-label="l" option-value="v" :allow-empty="false" />
            <InputNumber v-model="amount" :min="1" locale="ru-RU" placeholder="Сколько баллов" class="w-full" input-class="w-full" />
            <InputText v-model="comment" placeholder="Причина (видна в истории)" class="w-full" />
        </div>
        <template #footer>
            <Button label="Отмена" text severity="secondary" @click="dialog = false" />
            <Button label="Сохранить" icon="pi pi-check" :disabled="!amount || !comment.trim()" @click="adjust" />
        </template>
    </Dialog>
</template>
