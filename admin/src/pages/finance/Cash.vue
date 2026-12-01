<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import AppTopbar from '@/components/AppTopbar.vue'
import PeriodPicker from '@/components/PeriodPicker.vue'
import Button from 'primevue/button'
import Select from 'primevue/select'
import SelectButton from 'primevue/selectbutton'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import Dialog from 'primevue/dialog'
import Drawer from 'primevue/drawer'
import { useToast } from 'primevue/usetoast'
import { Cash, money, apiError, type CashOverview, type CashRow, type CashLedger, type CashMovement, type MovementKind } from '@/services/finance'
import { useAuth } from '@/stores/auth'

const toast = useToast()
const auth = useAuth()
const isManager = computed(() => auth.role === 'manager')
const myId = computed(() => auth.employee?.id ?? null)

const data = ref<CashOverview | null>(null)
const loading = ref(true)

async function load() {
    loading.value = true
    try { data.value = await Cash.overview() }
    catch (e) { toast.add({ severity: 'error', summary: 'Ошибка', detail: apiError(e), life: 3000 }) }
    finally { loading.value = false }
}
onMounted(load)

const employees = computed(() => (data.value?.rows || []).map((r) => r.employee))
const roleLabel: Record<string, string> = { manager: 'Главный', duty: 'Оператор', courier: 'Курьер' }

/* ───────────── Передача / изъятие / внесение ───────────── */
const moveDialog = ref(false)
const saving = ref(false)
const move = reactive({
    kind: 'handover' as MovementKind,
    amount: null as number | null,
    fromEmployeeId: null as number | null,
    toEmployeeId: null as number | null,
    comment: '',
})
const kindOptions = computed(() => [
    { value: 'handover', label: 'Передача' },
    ...(isManager.value ? [{ value: 'withdrawal', label: 'Изъятие' }, { value: 'deposit', label: 'Внесение' }] : []),
])
const kindHint: Record<MovementKind, string> = {
    handover: 'Наличные переходят от одного сотрудника к другому — например, курьер сдаёт выручку.',
    withdrawal: 'Деньги забрали из бизнеса: инкассация, в сейф, на счёт, владельцу. Это не расход и в прибыль не идёт.',
    deposit: 'Деньги добавили в кассу: размен, начальный остаток.',
}
const fromBalance = computed(() => data.value?.rows.find((r) => r.employee.id === move.fromEmployeeId)?.balance ?? null)

function openMove(kind: MovementKind = 'handover', from?: CashRow) {
    Object.assign(move, {
        kind,
        amount: from && from.balance > 0 ? from.balance : null,
        fromEmployeeId: from?.employee.id ?? null,
        // Оператор обычно принимает деньги себе.
        toEmployeeId: kind === 'handover' && from?.employee.id !== myId.value ? myId.value : null,
        comment: '',
    })
    moveDialog.value = true
}
async function saveMove() {
    if (!move.amount || move.amount <= 0) return toast.add({ severity: 'warn', summary: 'Укажите сумму', life: 1800 })
    saving.value = true
    try {
        await Cash.move({
            kind: move.kind, amount: move.amount,
            fromEmployeeId: move.kind === 'deposit' ? null : move.fromEmployeeId,
            toEmployeeId: move.kind === 'withdrawal' ? null : move.toEmployeeId,
            comment: move.comment.trim() || null,
        })
        moveDialog.value = false
        toast.add({ severity: 'success', summary: 'Записано', life: 1500 })
        await load()
        if (ledgerFor.value) await loadLedger()
    } catch (e) {
        toast.add({ severity: 'error', summary: 'Ошибка', detail: apiError(e), life: 3500 })
    } finally {
        saving.value = false
    }
}

/* ───────────── История сотрудника ───────────── */
const ledgerFor = ref<CashRow | null>(null)
const ledger = ref<CashLedger | null>(null)
const ledgerRange = ref<[Date, Date] | null>(null)
const ledgerLoading = ref(false)
async function loadLedger() {
    if (!ledgerFor.value) return
    ledgerLoading.value = true
    try {
        const r = ledgerRange.value
        ledger.value = await Cash.ledger(ledgerFor.value.employee.id, { from: r?.[0]?.toISOString(), to: r?.[1]?.toISOString() })
    } catch (e) {
        toast.add({ severity: 'error', summary: 'Ошибка', detail: apiError(e), life: 3000 })
    } finally {
        ledgerLoading.value = false
    }
}
watch(ledgerFor, (v) => { ledger.value = null; if (v) loadLedger() })
watch(ledgerRange, loadLedger)

/* ───────────── Отмена движения ───────────── */
const cancelling = ref<CashMovement | { id: number; code: string } | null>(null)
const cancelReason = ref('')
async function doCancel() {
    if (!cancelling.value || !cancelReason.value.trim()) return
    try {
        await Cash.cancelMovement(cancelling.value.id, cancelReason.value.trim())
        cancelling.value = null
        toast.add({ severity: 'success', summary: 'Отменено', life: 1500 })
        await load()
        if (ledgerFor.value) await loadLedger()
    } catch (e) {
        toast.add({ severity: 'error', summary: 'Ошибка', detail: apiError(e), life: 3000 })
    }
}

const movementLabel: Record<MovementKind, string> = { handover: 'Передача', withdrawal: 'Изъятие', deposit: 'Внесение' }
const entryIcon: Record<string, string> = {
    payment: 'pi-arrow-down-left text-olive-600', refund: 'pi-arrow-up-right text-tomato-500',
    expense: 'pi-shopping-cart text-tomato-500', handover: 'pi-arrows-h text-ink-500',
    withdrawal: 'pi-sign-out text-tomato-500', deposit: 'pi-sign-in text-olive-600',
}
function fmtDate(s: string) {
    return new Date(s).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}
</script>

<template>
    <AppTopbar title="Касса" subtitle="Наличные на руках у сотрудников">
        <template #actions>
            <Button icon="pi pi-refresh" severity="secondary" text @click="load" />
            <Button v-if="isManager" icon="pi pi-sign-out" label="Изъятие" severity="secondary" outlined @click="openMove('withdrawal')" />
            <Button icon="pi pi-arrows-h" label="Передача наличных" severity="primary" rounded @click="openMove('handover')" />
        </template>
    </AppTopbar>

    <div class="p-8 space-y-6">
        <div class="bg-white rounded-2xl p-6 flex flex-wrap items-end gap-6">
            <div>
                <div class="text-xs font-bold uppercase tracking-wider text-ink-400">Всего наличных на руках</div>
                <div class="font-display font-extrabold text-4xl mt-2">{{ loading ? '…' : money(data?.total) }}</div>
            </div>
            <div class="text-sm text-ink-500 max-w-xl">
                Касса сотрудника = принятые наличными оплаты − возвраты − расходы из его кассы + полученное от коллег
                − переданное − изъятия + внесения.
            </div>
        </div>

        <div class="grid md:grid-cols-2 xl:grid-cols-3 gap-5">
            <div v-for="r in data?.rows || []" :key="r.employee.id"
                 class="bg-white rounded-2xl p-5 cursor-pointer hover:ring-2 hover:ring-ink-100 transition"
                 @click="ledgerFor = r">
                <div class="flex items-start gap-3">
                    <div class="flex-1 min-w-0">
                        <div class="font-semibold truncate">{{ r.employee.fullName }}</div>
                        <div class="text-xs text-ink-400">{{ roleLabel[r.employee.role || ''] }}<span v-if="!r.employee.active"> · не активен</span></div>
                    </div>
                    <div class="font-display font-extrabold text-2xl whitespace-nowrap"
                         :class="r.balance < 0 ? 'text-tomato-600' : r.balance > 0 ? '' : 'text-ink-300'">
                        {{ money(r.balance) }}
                    </div>
                </div>
                <div class="grid grid-cols-3 gap-2 mt-4 text-[11px]">
                    <div><div class="text-ink-400">Принял</div><div class="font-semibold">{{ money(r.received - r.refunds, false) }}</div></div>
                    <div><div class="text-ink-400">Расходы</div><div class="font-semibold">{{ money(r.expenses, false) }}</div></div>
                    <div><div class="text-ink-400">Сдал / получил</div><div class="font-semibold">{{ money(r.handoverOut, false) }} / {{ money(r.handoverIn, false) }}</div></div>
                </div>
                <div class="flex gap-2 mt-4" @click.stop>
                    <Button v-if="r.balance > 0 && (isManager || r.employee.id !== myId)" label="Принять наличные" icon="pi pi-download"
                            size="small" severity="secondary" outlined @click="openMove('handover', r)" />
                    <Button label="История" icon="pi pi-list" size="small" severity="secondary" text @click="ledgerFor = r" />
                </div>
            </div>
            <template v-if="loading && !data">
                <div v-for="i in 3" :key="i" class="bg-white rounded-2xl h-[170px] animate-pulse" />
            </template>
        </div>

        <section class="bg-white rounded-2xl p-6">
            <div class="font-display font-bold text-lg mb-3">Последние передачи, изъятия и внесения</div>
            <div v-if="!data?.recentMovements?.length" class="text-sm text-ink-400">Пока ничего не было.</div>
            <div v-else class="divide-y divide-ink-100">
                <div v-for="m in data.recentMovements" :key="m.id" class="py-2.5 flex items-center gap-3 text-sm"
                     :class="m.status === 'cancelled' ? 'opacity-50' : ''">
                    <span class="font-mono text-xs w-24">{{ m.code }}</span>
                    <span class="w-24 text-ink-500">{{ movementLabel[m.kind] }}</span>
                    <span class="flex-1 min-w-0 truncate">
                        <template v-if="m.kind === 'handover'">{{ m.fromEmployee?.fullName }} → {{ m.toEmployee?.fullName }}</template>
                        <template v-else-if="m.kind === 'withdrawal'">из кассы: {{ m.fromEmployee?.fullName }}</template>
                        <template v-else>в кассу: {{ m.toEmployee?.fullName }}</template>
                        <span v-if="m.comment" class="text-ink-400"> · {{ m.comment }}</span>
                        <span v-if="m.status === 'cancelled'" class="text-ink-400"> · отменено: {{ m.cancelReason }}</span>
                    </span>
                    <span class="font-semibold whitespace-nowrap" :class="m.status === 'cancelled' ? 'line-through' : ''">{{ money(m.amount) }}</span>
                    <span class="text-xs text-ink-400 w-24 text-right">{{ fmtDate(m.movedAt) }}</span>
                    <Button v-if="isManager && m.status === 'completed'" icon="pi pi-ban" text rounded size="small" severity="danger"
                            title="Отменить" @click="cancelling = m; cancelReason = ''" />
                </div>
            </div>
        </section>
    </div>

    <!-- Передача / изъятие / внесение -->
    <Dialog v-model:visible="moveDialog" modal dismissable-mask header="Движение наличных" :style="{ width: '520px' }">
        <div class="space-y-4">
            <SelectButton v-model="move.kind" :options="kindOptions" option-label="label" option-value="value" :allow-empty="false" />
            <div class="text-xs text-ink-500">{{ kindHint[move.kind] }}</div>
            <div v-if="move.kind !== 'deposit'">
                <label class="text-xs font-bold uppercase tracking-wider text-ink-400">{{ move.kind === 'handover' ? 'Кто отдаёт' : 'Из чьей кассы' }}</label>
                <Select v-model="move.fromEmployeeId" :options="employees" option-label="fullName" option-value="id" filter placeholder="Сотрудник" class="w-full mt-1" />
                <div v-if="fromBalance != null" class="text-[11px] text-ink-400 mt-1">
                    На руках: {{ money(fromBalance) }}
                    <button v-if="fromBalance > 0" type="button" class="text-tomato-600 ml-1" @click="move.amount = fromBalance">всё</button>
                </div>
            </div>
            <div v-if="move.kind !== 'withdrawal'">
                <label class="text-xs font-bold uppercase tracking-wider text-ink-400">{{ move.kind === 'handover' ? 'Кто получает' : 'В чью кассу' }}</label>
                <Select v-model="move.toEmployeeId" :options="employees" option-label="fullName" option-value="id" filter placeholder="Сотрудник" class="w-full mt-1" />
            </div>
            <div>
                <label class="text-xs font-bold uppercase tracking-wider text-ink-400">Сумма, сум</label>
                <InputNumber v-model="move.amount" :min="1" locale="ru-RU" class="w-full mt-1" input-class="w-full" />
            </div>
            <div>
                <label class="text-xs font-bold uppercase tracking-wider text-ink-400">Комментарий</label>
                <InputText v-model="move.comment" class="w-full mt-1" />
            </div>
            <div v-if="!isManager" class="text-[11px] text-ink-400">Оператор может записать передачу, только если сам отдаёт или получает деньги.</div>
        </div>
        <template #footer>
            <div class="pt-4 flex justify-end gap-2 w-full">
                <Button label="Отмена" severity="secondary" text @click="moveDialog = false" />
                <Button label="Записать" icon="pi pi-check" :loading="saving" @click="saveMove" />
            </div>
        </template>
    </Dialog>

    <!-- История кассы сотрудника -->
    <Drawer :visible="!!ledgerFor" @update:visible="(v: boolean) => { if (!v) ledgerFor = null }" position="right" class="cash-drawer">
        <template #header>
            <div v-if="ledgerFor" class="flex items-center gap-3">
                <span class="font-display font-bold text-lg">{{ ledgerFor.employee.fullName }}</span>
                <span class="font-display font-extrabold text-lg">{{ money(ledgerFor.balance) }}</span>
            </div>
        </template>
        <div v-if="ledgerFor" class="space-y-4">
            <PeriodPicker v-model="ledgerRange" :periods="['null', 'today', 'this-week', 'this-month', 'other']" />
            <div v-if="ledger" class="grid grid-cols-2 gap-3">
                <div class="bg-white rounded-xl ring-1 ring-ink-100 p-3">
                    <div class="text-[10px] font-bold uppercase tracking-wider text-ink-400">На начало</div>
                    <div class="font-semibold">{{ money(ledger.opening) }}</div>
                </div>
                <div class="bg-white rounded-xl ring-1 ring-ink-100 p-3">
                    <div class="text-[10px] font-bold uppercase tracking-wider text-ink-400">На конец</div>
                    <div class="font-semibold">{{ money(ledger.closing) }}</div>
                </div>
            </div>
            <div v-if="ledgerLoading" class="text-sm text-ink-400">Загрузка…</div>
            <div v-else-if="ledger && !ledger.entries.length" class="text-sm text-ink-400">За период движений нет.</div>
            <div v-else-if="ledger" class="bg-white rounded-2xl ring-1 ring-ink-100 divide-y divide-ink-100">
                <div v-for="e in ledger.entries" :key="e.code + e.at" class="px-4 py-2.5 flex items-center gap-3 text-sm"
                     :class="e.status === 'cancelled' ? 'opacity-50' : ''">
                    <i :class="['pi', entryIcon[e.type]]" />
                    <div class="flex-1 min-w-0">
                        <div class="truncate">
                            <RouterLink v-if="e.ref.orderId" :to="{ name: 'order', params: { id: e.ref.orderId } }" class="text-inherit">{{ e.title }}</RouterLink>
                            <template v-else>{{ e.title }}</template>
                        </div>
                        <div class="text-[11px] text-ink-400"><span class="font-mono">{{ e.code }}</span> · {{ fmtDate(e.at) }}<span v-if="e.status === 'cancelled'"> · отменено</span></div>
                    </div>
                    <div class="text-right">
                        <div class="font-semibold whitespace-nowrap" :class="[e.amount < 0 ? 'text-tomato-600' : 'text-olive-600', e.status === 'cancelled' ? 'line-through' : '']">
                            {{ e.amount > 0 ? '+' : '−' }}{{ money(Math.abs(e.amount)) }}
                        </div>
                        <div class="text-[11px] text-ink-400 whitespace-nowrap">{{ money(e.balance) }}</div>
                    </div>
                </div>
            </div>
        </div>
    </Drawer>

    <Dialog :visible="!!cancelling" @update:visible="(v: boolean) => { if (!v) cancelling = null }" modal
            :header="`Отменить ${cancelling?.code || ''}`" :style="{ width: '420px' }">
        <InputText v-model="cancelReason" placeholder="Причина" class="w-full" autofocus @keyup.enter="doCancel" />
        <template #footer>
            <Button label="Назад" text severity="secondary" @click="cancelling = null" />
            <Button label="Отменить" severity="danger" :disabled="!cancelReason.trim()" @click="doCancel" />
        </template>
    </Dialog>
</template>

<style>
.p-drawer.cash-drawer { width: 100% !important; }
@media (min-width: 1024px) { .p-drawer.cash-drawer { width: 640px !important; } }
</style>
