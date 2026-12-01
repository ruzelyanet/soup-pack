<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { RouterLink } from 'vue-router'
import AppTopbar from '@/components/AppTopbar.vue'
import Button from 'primevue/button'
import Select from 'primevue/select'
import SelectButton from 'primevue/selectbutton'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import DatePicker from 'primevue/datepicker'
import Dialog from 'primevue/dialog'
import ToggleSwitch from 'primevue/toggleswitch'
import { useToast } from 'primevue/usetoast'
import { useConfirm } from 'primevue/useconfirm'
import type { PaymentMethod } from '@/services/resources'
import {
    Cash, ExpenseCategories, RecurringExpenses,
    METHOD_LABELS, FREQ_LABELS, money, apiError, scheduleText, dateLabel, todayStr,
    type ExpenseCategory, type Frequency, type RecurringExpense,
} from '@/services/finance'

const toast = useToast()
const confirm = useConfirm()

const list = ref<RecurringExpense[]>([])
const categories = ref<ExpenseCategory[]>([])
const staff = ref<Array<{ id: number; fullName: string }>>([])
const loading = ref(true)

async function load() {
    loading.value = true
    try { list.value = await RecurringExpenses.list() }
    catch (e) { toast.add({ severity: 'error', summary: 'Ошибка', detail: apiError(e), life: 3000 }) }
    finally { loading.value = false }
}
onMounted(async () => {
    load()
    try { categories.value = await ExpenseCategories.list() } catch { /* noop */ }
    try { staff.value = (await Cash.overview()).rows.map((r) => r.employee) } catch { /* noop */ }
})

const monthlyTotal = computed(() => list.value.filter((r) => r.active).reduce((s, r) => {
    const n = Math.max(1, r.interval)
    const perMonth = r.frequency === 'daily' ? 30.4 / n : r.frequency === 'weekly' ? 4.35 / n : r.frequency === 'monthly' ? 1 / n : 1 / (12 * n)
    return s + r.amount * perMonth
}, 0))

/* ───────────── Форма ───────────── */
const dialog = ref(false)
const saving = ref(false)
const editing = ref<RecurringExpense | null>(null)
const form = reactive({
    name: '',
    amount: null as number | null,
    method: 'transfer' as PaymentMethod,
    categoryId: null as number | null,
    paidById: null as number | null,
    supplier: '',
    comment: '',
    frequency: 'monthly' as Frequency,
    interval: 1,
    startsOn: new Date() as Date,
    endsOn: null as Date | null,
    active: true,
})
const freqOptions = (Object.keys(FREQ_LABELS) as Frequency[]).map((value) => ({
    value, label: { daily: 'День', weekly: 'Неделя', monthly: 'Месяц', yearly: 'Год' }[value],
}))
const methodSelect = Object.entries(METHOD_LABELS).map(([value, label]) => ({ value, label }))

function d2s(d: Date | null): string | null {
    if (!d) return null
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function s2d(s?: string | null): Date | null { return s ? new Date(s + 'T00:00:00') : null }

function openCreate() {
    editing.value = null
    Object.assign(form, {
        name: '', amount: null, method: 'transfer', categoryId: null, paidById: null, supplier: '', comment: '',
        frequency: 'monthly', interval: 1, startsOn: new Date(), endsOn: null, active: true,
    })
    dialog.value = true
}
function openEdit(r: RecurringExpense) {
    editing.value = r
    Object.assign(form, {
        name: r.name, amount: r.amount, method: r.method, categoryId: r.category?.id ?? null, paidById: r.paidBy?.id ?? null,
        supplier: r.supplier || '', comment: r.comment || '', frequency: r.frequency, interval: r.interval,
        startsOn: s2d(r.startsOn)!, endsOn: s2d(r.endsOn), active: r.active,
    })
    dialog.value = true
}

/** Предпросмотр ближайших дат — та же логика, что на сервере (день месяца прижимается к концу короткого месяца). */
const preview = computed(() => {
    const start = d2s(form.startsOn)
    if (!start) return []
    const end = d2s(form.endsOn)
    const from = start > todayStr() ? start : todayStr()
    const [y, m, d] = start.split('-').map(Number)
    const n = Math.max(1, Math.floor(form.interval || 1))
    const out: string[] = []
    for (let k = 0; k < 2000 && out.length < 4; k++) {
        let dt: Date
        if (form.frequency === 'daily') dt = new Date(y, m - 1, d + k * n)
        else if (form.frequency === 'weekly') dt = new Date(y, m - 1, d + k * n * 7)
        else {
            const months = form.frequency === 'monthly' ? (m - 1) + k * n : (m - 1) + k * n * 12
            const ny = y + Math.floor(months / 12); const nm = months % 12
            dt = new Date(ny, nm, Math.min(d, new Date(ny, nm + 1, 0).getDate()))
        }
        const s = d2s(dt)!
        if (end && s > end) break
        if (s >= from) out.push(s)
    }
    return out
})

async function save() {
    if (!form.name.trim()) return toast.add({ severity: 'warn', summary: 'Введите название', life: 1800 })
    if (!form.amount || form.amount <= 0) return toast.add({ severity: 'warn', summary: 'Укажите сумму', life: 1800 })
    if (!form.categoryId) return toast.add({ severity: 'warn', summary: 'Выберите категорию', life: 1800 })
    if (form.method === 'cash' && !form.paidById) return toast.add({ severity: 'warn', summary: 'Из чьей кассы платим?', life: 1800 })
    saving.value = true
    const payload = {
        name: form.name.trim(), amount: form.amount, method: form.method, categoryId: form.categoryId,
        paidById: form.paidById, supplier: form.supplier.trim() || null, comment: form.comment.trim() || null,
        frequency: form.frequency, interval: form.interval, startsOn: d2s(form.startsOn)!, endsOn: d2s(form.endsOn),
        active: form.active,
    }
    try {
        if (editing.value) await RecurringExpenses.update(editing.value.id, payload)
        else await RecurringExpenses.create(payload)
        dialog.value = false
        toast.add({ severity: 'success', summary: 'Сохранено', life: 1500 })
        await load()
    } catch (e) {
        toast.add({ severity: 'error', summary: 'Ошибка', detail: apiError(e), life: 3500 })
    } finally {
        saving.value = false
    }
}

async function toggle(r: RecurringExpense) {
    try {
        await RecurringExpenses.update(r.id, {
            name: r.name, amount: r.amount, method: r.method, categoryId: r.category?.id as number, paidById: r.paidBy?.id ?? null,
            supplier: r.supplier ?? null, comment: r.comment ?? null, frequency: r.frequency, interval: r.interval,
            startsOn: r.startsOn, endsOn: r.endsOn ?? null, active: !r.active,
        })
        await load()
    } catch (e) { toast.add({ severity: 'error', summary: 'Ошибка', detail: apiError(e), life: 3000 }) }
}

function runNow(r: RecurringExpense) {
    confirm.require({
        header: 'Провести сейчас?',
        message: `Создать расход «${r.name}» на ${money(r.amount)} сегодняшним числом. Это платёж за ${dateLabel(r.nextRunOn)} — следующая дата сдвинется дальше по расписанию.`,
        acceptLabel: 'Провести', rejectLabel: 'Отмена',
        accept: async () => {
            try { await RecurringExpenses.runNow(r.id); toast.add({ severity: 'success', summary: 'Расход создан', life: 1500 }); await load() }
            catch (e) { toast.add({ severity: 'error', summary: 'Ошибка', detail: apiError(e), life: 3000 }) }
        },
    })
}
function skip(r: RecurringExpense) {
    confirm.require({
        header: 'Пропустить дату?',
        message: `Расход за ${dateLabel(r.nextRunOn)} не будет создан.`,
        acceptLabel: 'Пропустить', rejectLabel: 'Отмена',
        accept: async () => {
            try { await RecurringExpenses.skip(r.id); await load() }
            catch (e) { toast.add({ severity: 'error', summary: 'Ошибка', detail: apiError(e), life: 3000 }) }
        },
    })
}
function remove(r: RecurringExpense) {
    confirm.require({
        header: 'Удалить шаблон?',
        message: `«${r.name}» перестанет создавать расходы. Уже созданные расходы (${r.createdCount}) останутся.`,
        acceptLabel: 'Удалить', rejectLabel: 'Отмена', acceptProps: { severity: 'danger' },
        accept: async () => {
            try { await RecurringExpenses.remove(r.id); await load() }
            catch (e) { toast.add({ severity: 'error', summary: 'Ошибка', detail: apiError(e), life: 3000 }) }
        },
    })
}
</script>

<template>
    <AppTopbar title="Повторяющиеся расходы" subtitle="Аренда, зарплаты, подписки — создаются сами по расписанию" back="/finance/expenses">
        <template #actions>
            <Button icon="pi pi-plus" label="Шаблон" severity="primary" rounded @click="openCreate" />
        </template>
    </AppTopbar>

    <div class="p-8 space-y-5">
        <div class="bg-white rounded-2xl p-5 flex flex-wrap items-center gap-6">
            <div>
                <div class="text-xs font-bold uppercase tracking-wider text-ink-400">Примерно в месяц</div>
                <div class="font-display font-extrabold text-3xl mt-1">{{ money(monthlyTotal) }}</div>
            </div>
            <div class="text-sm text-ink-500 max-w-2xl">
                В назначенный день (по Ташкенту) система сама создаёт расход с этими данными. Если сервер был выключен,
                пропущенные даты догоняются при запуске. Прошедшие даты при создании шаблона задним числом не создаются —
                для этого нажмите «Провести сейчас» или добавьте расход вручную.
            </div>
        </div>

        <div v-if="!loading && !list.length" class="bg-white rounded-2xl p-10 text-center">
            <i class="pi pi-replay text-3xl text-ink-300 block mb-3" />
            <div class="font-display font-bold text-lg">Шаблонов пока нет</div>
            <div class="text-sm text-ink-500 mt-1">Например: «Аренда цеха», 5 000 000 сум, каждый месяц 1-го числа.</div>
            <Button label="Создать шаблон" icon="pi pi-plus" class="mt-4" @click="openCreate" />
        </div>

        <div v-else class="grid xl:grid-cols-2 gap-5">
            <div v-for="r in list" :key="r.id" class="bg-white rounded-2xl p-5" :class="r.active ? '' : 'opacity-60'">
                <div class="flex items-start gap-3">
                    <span class="size-2.5 rounded-full mt-2" :style="{ background: r.category?.color || '#9aa3a8' }" />
                    <div class="flex-1 min-w-0">
                        <div class="font-semibold text-lg truncate">{{ r.name }}</div>
                        <div class="text-xs text-ink-400">{{ r.category?.name }} · {{ METHOD_LABELS[r.method] }}<span v-if="r.paidBy"> · {{ r.paidBy.fullName }}</span><span v-if="r.supplier"> · {{ r.supplier }}</span></div>
                    </div>
                    <div class="font-display font-extrabold text-xl whitespace-nowrap">{{ money(r.amount) }}</div>
                    <ToggleSwitch :model-value="r.active" @update:model-value="toggle(r)" />
                </div>
                <div class="mt-4 grid grid-cols-2 gap-3 text-sm">
                    <div>
                        <div class="text-[10px] font-bold uppercase tracking-wider text-ink-400">Расписание</div>
                        <div>{{ scheduleText(r) }}</div>
                        <div class="text-xs text-ink-400">с {{ dateLabel(r.startsOn) }}<span v-if="r.endsOn"> по {{ dateLabel(r.endsOn) }}</span></div>
                    </div>
                    <div>
                        <div class="text-[10px] font-bold uppercase tracking-wider text-ink-400">Следующие даты</div>
                        <div v-if="r.active && r.upcoming.length">{{ r.upcoming.map((d) => dateLabel(d)).join(', ') }}</div>
                        <div v-else class="text-ink-400">{{ r.active ? 'Расписание закончилось' : 'Выключен' }}</div>
                    </div>
                </div>
                <div class="mt-4 flex flex-wrap items-center gap-2">
                    <RouterLink :to="{ path: '/finance/expenses', query: { recurring: r.id } }" class="text-xs text-ink-500 no-underline hover:text-ink-900">
                        Создано: {{ r.createdCount }} на {{ money(r.createdTotal) }}<span v-if="r.lastRunOn">, последний — {{ dateLabel(r.lastRunOn) }}</span> →
                    </RouterLink>
                    <div class="flex-1" />
                    <Button v-if="r.active && r.nextRunOn" label="Провести сейчас" icon="pi pi-bolt" size="small" severity="secondary" outlined @click="runNow(r)" />
                    <Button v-if="r.active && r.nextRunOn" label="Пропустить" size="small" severity="secondary" text @click="skip(r)" />
                    <Button icon="pi pi-pencil" size="small" severity="secondary" text rounded title="Изменить" @click="openEdit(r)" />
                    <Button icon="pi pi-trash" size="small" severity="danger" text rounded title="Удалить" @click="remove(r)" />
                </div>
            </div>
        </div>
    </div>

    <Dialog v-model:visible="dialog" modal dismissable-mask :header="editing ? 'Изменить шаблон' : 'Новый повторяющийся расход'" :style="{ width: '600px' }">
        <div class="space-y-4">
            <div>
                <label class="text-xs font-bold uppercase tracking-wider text-ink-400">Название</label>
                <InputText v-model="form.name" class="w-full mt-1" placeholder="Аренда цеха, зарплата повара, Coolify…" autofocus />
            </div>
            <div class="grid grid-cols-2 gap-3">
                <div>
                    <label class="text-xs font-bold uppercase tracking-wider text-ink-400">Сумма, сум</label>
                    <InputNumber v-model="form.amount" :min="1" locale="ru-RU" class="w-full mt-1" input-class="w-full" />
                </div>
                <div>
                    <label class="text-xs font-bold uppercase tracking-wider text-ink-400">Категория</label>
                    <Select v-model="form.categoryId" :options="categories.filter((c) => c.active || c.id === form.categoryId)"
                            option-label="name" option-value="id" placeholder="Выберите" class="w-full mt-1" />
                </div>
            </div>
            <div>
                <label class="text-xs font-bold uppercase tracking-wider text-ink-400">Способ оплаты</label>
                <SelectButton v-model="form.method" :options="methodSelect" option-label="label" option-value="value" :allow-empty="false" class="mt-1" />
            </div>
            <div class="grid grid-cols-2 gap-3">
                <div>
                    <label class="text-xs font-bold uppercase tracking-wider text-ink-400">{{ form.method === 'cash' ? 'Из чьей кассы' : 'Кто платит (необязательно)' }}</label>
                    <Select v-model="form.paidById" :options="staff" option-label="fullName" option-value="id" show-clear placeholder="—" class="w-full mt-1" />
                </div>
                <div>
                    <label class="text-xs font-bold uppercase tracking-wider text-ink-400">Поставщик / кому</label>
                    <InputText v-model="form.supplier" class="w-full mt-1" />
                </div>
            </div>

            <div class="rounded-xl ring-1 ring-ink-100 p-4 space-y-3">
                <div class="text-xs font-bold uppercase tracking-wider text-ink-400">Расписание</div>
                <div class="flex flex-wrap items-center gap-2 text-sm">
                    <span>Каждые</span>
                    <InputNumber v-model="form.interval" :min="1" :max="365" show-buttons button-layout="horizontal" input-class="w-14 text-center" />
                    <SelectButton v-model="form.frequency" :options="freqOptions" option-label="label" option-value="value" :allow-empty="false" />
                </div>
                <div class="grid grid-cols-2 gap-3">
                    <div>
                        <label class="text-xs text-ink-500">Первая дата</label>
                        <DatePicker v-model="form.startsOn" date-format="dd.mm.yy" class="w-full mt-1" />
                    </div>
                    <div>
                        <label class="text-xs text-ink-500">Последняя дата (необязательно)</label>
                        <DatePicker v-model="form.endsOn" date-format="dd.mm.yy" show-clear class="w-full mt-1" />
                    </div>
                </div>
                <div class="text-sm">
                    <b>{{ scheduleText({ frequency: form.frequency, interval: form.interval, startsOn: d2s(form.startsOn) || todayStr() }) }}</b>
                    <div class="text-xs text-ink-500 mt-1">
                        Ближайшие: {{ preview.length ? preview.map((d) => dateLabel(d)).join(', ') : 'нет дат' }}
                    </div>
                    <div v-if="form.frequency === 'monthly' && form.startsOn && form.startsOn.getDate() > 28" class="text-[11px] text-ink-400 mt-1">
                        В коротких месяцах расход создастся в последний день месяца.
                    </div>
                </div>
            </div>

            <div>
                <label class="text-xs font-bold uppercase tracking-wider text-ink-400">Комментарий</label>
                <textarea v-model="form.comment" rows="2" class="mt-1 w-full rounded-xl border border-ink-200 px-4 py-2.5 focus:outline-none focus:border-ink-900" />
            </div>
            <label class="flex items-center gap-2 text-sm"><ToggleSwitch v-model="form.active" /> Активен</label>
        </div>
        <template #footer>
            <div class="pt-4 flex justify-end gap-2 w-full">
                <Button label="Отмена" severity="secondary" text @click="dialog = false" />
                <Button :label="editing ? 'Сохранить' : 'Создать'" icon="pi pi-check" :loading="saving" @click="save" />
            </div>
        </template>
    </Dialog>
</template>
