<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import AppTopbar from '@/components/AppTopbar.vue'
import PeriodPicker from '@/components/PeriodPicker.vue'
import DataTable from 'primevue/datatable'
import Column from 'primevue/column'
import Button from 'primevue/button'
import Select from 'primevue/select'
import SelectButton from 'primevue/selectbutton'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import DatePicker from 'primevue/datepicker'
import Dialog from 'primevue/dialog'
import Drawer from 'primevue/drawer'
import ToggleSwitch from 'primevue/toggleswitch'
import { useToast } from 'primevue/usetoast'
import { useConfirm } from 'primevue/useconfirm'
import { PAGINATOR_TEMPLATE, PAGINATOR_REPORT, PAGE_SIZE_OPTIONS, DEFAULT_PAGE_SIZE } from '@/utils/paginator'
import { mediaUrl, uploadMedia } from '@/services/api'
import type { PaymentMethod } from '@/services/resources'
import {
    Cash, ExpenseCategories, Expenses,
    METHOD_LABELS, KIND_LABELS, money, apiError,
    type Expense, type ExpenseCategory, type ExpenseSummary, type CategoryKind,
} from '@/services/finance'
import { useAuth } from '@/stores/auth'

const toast = useToast()
const confirm = useConfirm()
const auth = useAuth()
const route = useRoute()
const isManager = computed(() => auth.role === 'manager')

/* ───────────── Справочники ───────────── */
const categories = ref<ExpenseCategory[]>([])
const staff = ref<Array<{ id: number; fullName: string; role?: string }>>([])
const activeCategories = computed(() => categories.value.filter((c) => c.active))

async function loadCategories() {
    try { categories.value = await ExpenseCategories.list() } catch (e) { toast.add({ severity: 'error', summary: 'Категории', detail: apiError(e), life: 3000 }) }
}
async function loadStaff() {
    try { staff.value = (await Cash.overview()).rows.map((r) => r.employee) } catch { staff.value = [] }
}

/* ───────────── Фильтры и список ───────────── */
const ALL = 'all' as const
const periodRange = ref<[Date, Date] | null>(null)
const categoryId = ref<number | null>(null)
const method = ref<PaymentMethod | typeof ALL>(ALL)
const status = ref<'completed' | 'cancelled' | typeof ALL>('completed')
const search = ref('')
const recurringId = ref<number | null>(route.query.recurring ? Number(route.query.recurring) : null)

const rows = ref<Expense[]>([])
const summary = ref<ExpenseSummary | null>(null)
const loading = ref(true)
const page = ref(1)
const pageSize = ref(DEFAULT_PAGE_SIZE)
const totalRecords = ref(0)

const methodOptions = [{ value: ALL, label: 'Все' }, ...Object.entries(METHOD_LABELS).map(([value, label]) => ({ value, label }))]
const statusOptions = [
    { value: ALL, label: 'Все' },
    { value: 'completed', label: 'Проведённые' },
    { value: 'cancelled', label: 'Отменённые' },
]

async function load() {
    loading.value = true
    try {
        const r = periodRange.value
        const res = await Expenses.list({
            from: r?.[0]?.toISOString(),
            to: r?.[1]?.toISOString(),
            categoryId: categoryId.value || undefined,
            method: method.value === ALL ? undefined : method.value,
            status: status.value === ALL ? undefined : status.value,
            recurringId: recurringId.value || undefined,
            q: search.value.trim() || undefined,
            page: page.value,
            pageSize: pageSize.value,
        })
        rows.value = res.data
        totalRecords.value = res.meta.pagination.total
        summary.value = res.meta.summary
    } catch (e) {
        toast.add({ severity: 'error', summary: 'Ошибка', detail: apiError(e), life: 3000 })
    } finally {
        loading.value = false
    }
}
function reloadFromFirstPage() { page.value = 1; load() }
watch([periodRange, categoryId, method, status, search, recurringId], reloadFromFirstPage, { deep: true })
watch([page, pageSize], load)
onMounted(() => { load(); loadCategories(); loadStaff() })

const maxCategoryTotal = computed(() => Math.max(1, ...(summary.value?.byCategory || []).map((c) => c.total)))

/* ───────────── Создание / редактирование ───────────── */
const dialog = ref(false)
const saving = ref(false)
const editing = ref<Expense | null>(null)
const form = reactive({
    amount: null as number | null,
    method: 'cash' as PaymentMethod,
    categoryId: null as number | null,
    spentAt: new Date() as Date,
    supplier: '',
    comment: '',
    paidById: null as number | null,
    orderCode: '',
    receipt: null as { id: number; url: string; name?: string } | null,
    receiptChanged: false,
})
const uploading = ref(false)
const methodSelect = Object.entries(METHOD_LABELS).map(([value, label]) => ({ value, label }))

/** Оператор списывает наличные только со своей кассы. */
const paidByOptions = computed(() => isManager.value ? staff.value : staff.value.filter((s) => s.id === auth.employee?.id))

function openCreate() {
    editing.value = null
    Object.assign(form, {
        amount: null, method: 'cash', categoryId: null, spentAt: new Date(), supplier: '', comment: '',
        paidById: auth.employee?.id ?? null, orderCode: '', receipt: null, receiptChanged: false,
    })
    dialog.value = true
}
function openEdit(e: Expense) {
    editing.value = e
    Object.assign(form, {
        amount: Number(e.amount), method: e.method, categoryId: e.category?.id ?? null, spentAt: new Date(e.spentAt),
        supplier: e.supplier || '', comment: e.comment || '', paidById: e.paidBy?.id ?? null,
        orderCode: e.order?.code || '', receipt: e.receipt ?? null, receiptChanged: false,
    })
    open.value = null
    dialog.value = true
}

async function onReceipt(ev: Event) {
    const file = (ev.target as HTMLInputElement).files?.[0]
    if (!file) return
    uploading.value = true
    try {
        const m = await uploadMedia(file)
        form.receipt = { ...m, name: file.name }
        form.receiptChanged = true
    } catch (e) {
        toast.add({ severity: 'error', summary: 'Не удалось загрузить чек', detail: apiError(e), life: 3000 })
    } finally {
        uploading.value = false
        ;(ev.target as HTMLInputElement).value = ''
    }
}
function removeReceipt() { form.receipt = null; form.receiptChanged = true }

let idemKey = ''
async function save() {
    if (!form.amount || form.amount <= 0) return toast.add({ severity: 'warn', summary: 'Укажите сумму', life: 1800 })
    if (!form.categoryId) return toast.add({ severity: 'warn', summary: 'Выберите категорию', life: 1800 })
    if (form.method === 'cash' && !form.paidById) return toast.add({ severity: 'warn', summary: 'Из чьей кассы платим?', life: 1800 })
    saving.value = true
    const payload: any = {
        amount: form.amount,
        method: form.method,
        categoryId: form.categoryId,
        spentAt: form.spentAt?.toISOString(),
        supplier: form.supplier.trim() || null,
        comment: form.comment.trim() || null,
        paidById: form.paidById,
        orderCode: form.orderCode.trim() || null,
    }
    if (!editing.value || form.receiptChanged) payload.receiptId = form.receipt?.id ?? null
    try {
        if (editing.value) {
            await Expenses.update(editing.value.id, payload)
        } else {
            idemKey = idemKey || (crypto.randomUUID?.() ?? String(Date.now()))
            await Expenses.create({ ...payload, idempotencyKey: idemKey })
            idemKey = ''
        }
        dialog.value = false
        toast.add({ severity: 'success', summary: editing.value ? 'Сохранено' : 'Расход добавлен', life: 1500 })
        await load()
    } catch (e) {
        toast.add({ severity: 'error', summary: 'Ошибка', detail: apiError(e), life: 3500 })
    } finally {
        saving.value = false
    }
}

/* ───────────── Детали и сторно ───────────── */
const open = ref<Expense | null>(null)
const cancelDialog = ref(false)
const cancelReason = ref('')
function askCancel() { cancelReason.value = ''; cancelDialog.value = true }
async function doCancel() {
    if (!open.value || !cancelReason.value.trim()) return
    try {
        open.value = await Expenses.cancel(open.value.id, cancelReason.value.trim())
        cancelDialog.value = false
        toast.add({ severity: 'success', summary: 'Расход отменён', life: 1500 })
        await load()
    } catch (e) {
        toast.add({ severity: 'error', summary: 'Ошибка', detail: apiError(e), life: 3000 })
    }
}

/* ───────────── Категории ───────────── */
const catDialog = ref(false)
const catForm = reactive({ id: null as number | null, name: '', kind: 'operating' as CategoryKind, color: '#9aa3a8', sort: 0, active: true })
const kindOptions = Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label }))
function editCategory(c?: ExpenseCategory) {
    Object.assign(catForm, c
        ? { id: c.id, name: c.name, kind: c.kind, color: c.color || '#9aa3a8', sort: c.sort ?? 0, active: c.active }
        : { id: null, name: '', kind: 'operating', color: '#9aa3a8', sort: (categories.value.length + 1) * 10, active: true })
}
async function saveCategory() {
    if (!catForm.name.trim()) return
    try {
        const data = { name: catForm.name.trim(), kind: catForm.kind, color: catForm.color, sort: catForm.sort, active: catForm.active }
        if (catForm.id) await ExpenseCategories.update(catForm.id, data)
        else await ExpenseCategories.create(data)
        editCategory()
        await loadCategories()
    } catch (e) {
        toast.add({ severity: 'error', summary: 'Ошибка', detail: apiError(e), life: 3000 })
    }
}
function deleteCategory(c: ExpenseCategory) {
    confirm.require({
        header: 'Удалить категорию?',
        message: `«${c.name}» будет удалена.`,
        acceptLabel: 'Удалить', rejectLabel: 'Отмена', acceptProps: { severity: 'danger' },
        accept: async () => {
            try { await ExpenseCategories.remove(c.id); await loadCategories() }
            catch (e) { toast.add({ severity: 'error', summary: 'Ошибка', detail: apiError(e), life: 3500 }) }
        },
    })
}

function fmtDate(s: string) {
    return new Date(s).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })
}
function isPdf(m?: { url: string; mime?: string } | null) {
    return !!m && (m.mime === 'application/pdf' || /\.pdf$/i.test(m.url))
}
</script>

<template>
    <AppTopbar title="Расходы" subtitle="Закуп, зарплаты, аренда и всё, на что уходят деньги">
        <template #actions>
            <Button v-if="isManager" icon="pi pi-tags" label="Категории" severity="secondary" text @click="editCategory(); catDialog = true" />
            <RouterLink v-if="isManager" to="/finance/recurring" class="no-underline">
                <Button icon="pi pi-replay" label="Повторяющиеся" severity="secondary" text />
            </RouterLink>
            <Button icon="pi pi-plus" label="Расход" severity="primary" rounded @click="openCreate" />
        </template>
    </AppTopbar>

    <div class="p-8 space-y-5">
        <!-- Фильтры -->
        <div class="bg-white rounded-2xl p-4 flex flex-wrap items-center gap-3">
            <PeriodPicker v-model="periodRange" :periods="['null', 'this-month', 'month', 'this-week', 'today', 'other']" />
            <Select v-model="categoryId" :options="categories" option-label="name" option-value="id"
                    placeholder="Все категории" show-clear class="min-w-[220px]" />
            <InputText v-model.trim="search" placeholder="Поиск: код, поставщик, комментарий" class="flex-1 min-w-[220px]" />
            <span v-if="recurringId" class="inline-flex items-center gap-2 rounded-full bg-ink-50 px-3 py-1.5 text-xs">
                Только по шаблону #{{ recurringId }}
                <button type="button" class="pi pi-times text-[10px] text-ink-400 hover:text-ink-900" @click="recurringId = null" />
            </span>
        </div>

        <!-- Итоги -->
        <div v-if="summary" class="grid lg:grid-cols-3 gap-5">
            <div class="bg-white rounded-2xl p-5">
                <div class="text-xs font-bold uppercase tracking-wider text-ink-400">Итого по фильтру</div>
                <div class="font-display font-extrabold text-3xl mt-2">{{ money(summary.total) }}</div>
                <div class="text-xs text-ink-400 mt-1">{{ summary.count }} {{ summary.count === 1 ? 'расход' : 'расходов' }}, без отменённых</div>
            </div>
            <div class="bg-white rounded-2xl p-5 lg:col-span-2">
                <div class="text-xs font-bold uppercase tracking-wider text-ink-400 mb-3">По категориям</div>
                <div v-if="!summary.byCategory.length" class="text-sm text-ink-400">Нет расходов за выбранный период.</div>
                <div v-else class="grid md:grid-cols-2 gap-x-6 gap-y-2.5">
                    <button v-for="c in summary.byCategory" :key="String(c.id)" type="button"
                            class="flex items-center gap-3 text-left rounded-lg -mx-2 px-2 py-1 hover:bg-cream-50"
                            @click="categoryId = c.id">
                        <span class="size-2.5 rounded-full shrink-0" :style="{ background: c.color || '#9aa3a8' }" />
                        <span class="flex-1 min-w-0">
                            <span class="flex items-baseline justify-between gap-2 text-sm">
                                <span class="truncate font-medium">{{ c.name }}</span>
                                <span class="font-semibold whitespace-nowrap">{{ money(c.total) }}</span>
                            </span>
                            <span class="block h-1.5 bg-ink-100 rounded-full mt-1 overflow-hidden">
                                <span class="block h-full rounded-full" :style="{ width: `${(c.total / maxCategoryTotal) * 100}%`, background: c.color || '#9aa3a8' }" />
                            </span>
                        </span>
                    </button>
                </div>
            </div>
        </div>

        <!-- Таблица -->
        <div class="bg-white rounded-2xl overflow-hidden">
            <div class="p-4 border-b border-ink-100 flex flex-wrap items-center gap-3">
                <SelectButton v-model="method" :options="methodOptions" option-label="label" option-value="value" :allow-empty="false" />
                <div class="self-stretch w-px bg-ink-100"></div>
                <SelectButton v-model="status" :options="statusOptions" option-label="label" option-value="value" :allow-empty="false" />
            </div>
            <DataTable :value="rows" :loading="loading" data-key="id" lazy paginator
                       :rows="pageSize" :first="(page - 1) * pageSize" :total-records="totalRecords"
                       :rows-per-page-options="PAGE_SIZE_OPTIONS" :paginator-template="PAGINATOR_TEMPLATE"
                       :current-page-report-template="PAGINATOR_REPORT"
                       @page="(ev: any) => { page = ev.page + 1; pageSize = ev.rows }"
                       @row-click="(ev: any) => open = ev.data"
                       :pt="{ bodyRow: { class: 'cursor-pointer hover:bg-cream-50/60 transition-colors' } }">
                <template #empty>
                    <div class="py-10 text-center text-sm text-ink-400">Расходов нет. Добавьте первый кнопкой «Расход».</div>
                </template>
                <Column header="Дата" style="width: 150px">
                    <template #body="{ data }"><span class="text-sm">{{ fmtDate((data as Expense).spentAt) }}</span></template>
                </Column>
                <Column header="Категория" style="width: 200px">
                    <template #body="{ data }">
                        <span class="inline-flex items-center gap-2">
                            <span class="size-2 rounded-full" :style="{ background: (data as Expense).category?.color || '#9aa3a8' }" />
                            {{ (data as Expense).category?.name || '—' }}
                        </span>
                    </template>
                </Column>
                <Column header="Описание">
                    <template #body="{ data }">
                        <div class="text-sm truncate max-w-[420px]">
                            <span v-if="(data as Expense).supplier" class="font-medium">{{ (data as Expense).supplier }}</span>
                            <span v-if="(data as Expense).supplier && (data as Expense).comment" class="text-ink-400"> · </span>
                            <span class="text-ink-500">{{ (data as Expense).comment?.split('\n')[0] }}</span>
                        </div>
                        <div class="flex gap-2 mt-0.5 text-[11px] text-ink-400">
                            <span class="font-mono">{{ (data as Expense).code }}</span>
                            <span v-if="(data as Expense).recurringExpense"><i class="pi pi-replay text-[9px]" /> авто</span>
                            <span v-if="(data as Expense).receipt"><i class="pi pi-paperclip text-[9px]" /> чек</span>
                            <span v-if="(data as Expense).order">заказ {{ (data as Expense).order!.code }}</span>
                        </div>
                    </template>
                </Column>
                <Column header="Способ" style="width: 160px">
                    <template #body="{ data }">
                        <div class="text-sm">{{ METHOD_LABELS[(data as Expense).method] }}</div>
                        <div v-if="(data as Expense).paidBy" class="text-[11px] text-ink-400 truncate">{{ (data as Expense).paidBy!.fullName }}</div>
                    </template>
                </Column>
                <Column header="Сумма" style="width: 150px" class="text-right">
                    <template #body="{ data }">
                        <span class="font-semibold whitespace-nowrap"
                              :class="(data as Expense).status === 'cancelled' ? 'line-through text-ink-400' : 'text-tomato-600'">
                            −{{ money((data as Expense).amount) }}
                        </span>
                    </template>
                </Column>
            </DataTable>
        </div>
    </div>

    <!-- Добавить / изменить расход -->
    <Dialog v-model:visible="dialog" modal dismissable-mask :header="editing ? `Расход ${editing.code}` : 'Новый расход'"
            :style="{ width: '560px' }">
        <div class="space-y-4">
            <div class="grid grid-cols-2 gap-3">
                <div>
                    <label class="text-xs font-bold uppercase tracking-wider text-ink-400">Сумма, сум</label>
                    <InputNumber v-model="form.amount" :min="1" :use-grouping="true" locale="ru-RU" autofocus class="w-full mt-1" input-class="w-full" />
                </div>
                <div>
                    <label class="text-xs font-bold uppercase tracking-wider text-ink-400">Дата</label>
                    <DatePicker v-model="form.spentAt" show-time hour-format="24" date-format="dd.mm.yy" class="w-full mt-1" />
                </div>
            </div>
            <div>
                <label class="text-xs font-bold uppercase tracking-wider text-ink-400">Категория</label>
                <Select v-model="form.categoryId" :options="activeCategories" option-label="name" option-value="id"
                        placeholder="Выберите" class="w-full mt-1">
                    <template #option="{ option }">
                        <span class="inline-flex items-center gap-2">
                            <span class="size-2 rounded-full" :style="{ background: option.color || '#9aa3a8' }" />
                            {{ option.name }}
                            <span v-if="option.kind === 'purchase'" class="text-[10px] text-ink-400">закуп</span>
                        </span>
                    </template>
                </Select>
            </div>
            <div>
                <label class="text-xs font-bold uppercase tracking-wider text-ink-400">Способ оплаты</label>
                <SelectButton v-model="form.method" :options="methodSelect" option-label="label" option-value="value" :allow-empty="false" class="mt-1" />
            </div>
            <div>
                <label class="text-xs font-bold uppercase tracking-wider text-ink-400">
                    {{ form.method === 'cash' ? 'Из чьей кассы' : 'Кто оплатил (необязательно)' }}
                </label>
                <Select v-model="form.paidById" :options="paidByOptions" option-label="fullName" option-value="id"
                        :show-clear="form.method !== 'cash'" placeholder="—" class="w-full mt-1" />
                <div v-if="form.method === 'cash'" class="text-[11px] text-ink-400 mt-1">Сумма спишется с наличных этого сотрудника в «Кассе».</div>
            </div>
            <div class="grid grid-cols-2 gap-3">
                <div>
                    <label class="text-xs font-bold uppercase tracking-wider text-ink-400">Поставщик / кому</label>
                    <InputText v-model="form.supplier" class="w-full mt-1" placeholder="Базар, Korzinka, ИП…" />
                </div>
                <div>
                    <label class="text-xs font-bold uppercase tracking-wider text-ink-400">Номер заказа</label>
                    <InputText v-model="form.orderCode" class="w-full mt-1 font-mono" placeholder="SP-…, если относится к заказу" />
                </div>
            </div>
            <div>
                <label class="text-xs font-bold uppercase tracking-wider text-ink-400">Комментарий</label>
                <textarea v-model="form.comment" rows="2"
                          class="mt-1 w-full rounded-xl border border-ink-200 px-4 py-2.5 focus:outline-none focus:border-ink-900" />
            </div>
            <div>
                <label class="text-xs font-bold uppercase tracking-wider text-ink-400">Чек</label>
                <div class="mt-1 flex items-center gap-3">
                    <template v-if="form.receipt">
                        <a :href="mediaUrl(form.receipt.url)" target="_blank" class="inline-flex items-center gap-2 text-sm text-tomato-600">
                            <i :class="isPdf(form.receipt) ? 'pi pi-file-pdf' : 'pi pi-image'" /> {{ form.receipt.name || 'Открыть чек' }}
                        </a>
                        <Button icon="pi pi-times" text rounded severity="secondary" size="small" @click="removeReceipt" />
                    </template>
                    <label v-else class="inline-flex items-center gap-2 rounded-xl border border-dashed border-ink-200 px-4 py-2 text-sm cursor-pointer hover:border-ink-900">
                        <i :class="uploading ? 'pi pi-spin pi-spinner' : 'pi pi-camera'" />
                        {{ uploading ? 'Загружаем…' : 'Фото или PDF чека' }}
                        <input type="file" accept="image/*,application/pdf" class="hidden" :disabled="uploading" @change="onReceipt" />
                    </label>
                </div>
            </div>
        </div>
        <template #footer>
            <div class="pt-4 flex justify-end gap-2 w-full">
                <Button label="Отмена" severity="secondary" text @click="dialog = false" />
                <Button :label="editing ? 'Сохранить' : 'Добавить'" icon="pi pi-check" :loading="saving" @click="save" />
            </div>
        </template>
    </Dialog>

    <!-- Детали -->
    <Drawer :visible="!!open" @update:visible="(v: boolean) => { if (!v) open = null }" position="right" class="expense-drawer">
        <template #header>
            <div v-if="open" class="flex items-center gap-3">
                <span class="font-mono text-sm font-semibold">{{ open.code }}</span>
                <span class="font-display font-extrabold text-lg text-tomato-600">−{{ money(open.amount) }}</span>
                <span class="rounded-full px-2 py-0.5 text-[10px] font-bold uppercase"
                      :class="open.status === 'cancelled' ? 'bg-ink-100 text-ink-500' : 'bg-olive-500/15 text-olive-500'">
                    {{ open.status === 'cancelled' ? 'Отменён' : 'Проведён' }}
                </span>
            </div>
        </template>
        <div v-if="open" class="space-y-4">
            <section class="bg-white rounded-2xl ring-1 ring-ink-100 p-4 grid grid-cols-2 gap-3 text-sm">
                <div><div class="lbl">Категория</div><div>{{ open.category?.name || '—' }}</div></div>
                <div><div class="lbl">Дата</div><div>{{ fmtDate(open.spentAt) }}</div></div>
                <div><div class="lbl">Способ</div><div>{{ METHOD_LABELS[open.method] }}</div></div>
                <div><div class="lbl">{{ open.method === 'cash' ? 'Из кассы' : 'Оплатил' }}</div><div>{{ open.paidBy?.fullName || '—' }}</div></div>
                <div><div class="lbl">Поставщик</div><div>{{ open.supplier || '—' }}</div></div>
                <div><div class="lbl">Внёс</div><div>{{ open.createdByEmployee?.fullName || (open.recurringExpense ? 'Автоматически' : '—') }}</div></div>
                <div v-if="open.comment" class="col-span-2"><div class="lbl">Комментарий</div><div class="whitespace-pre-line">{{ open.comment }}</div></div>
                <div v-if="open.order" class="col-span-2">
                    <div class="lbl">Заказ</div>
                    <RouterLink :to="{ name: 'order', params: { id: open.order.id } }" class="font-mono text-tomato-600">{{ open.order.code }}</RouterLink>
                </div>
                <div v-if="open.recurringExpense" class="col-span-2">
                    <div class="lbl">Повторяющийся расход</div>
                    <div>{{ open.recurringExpense.name }}<span v-if="open.scheduledFor" class="text-ink-400"> · по расписанию на {{ new Date(open.scheduledFor + 'T00:00:00').toLocaleDateString('ru-RU') }}</span></div>
                </div>
                <div v-if="open.status === 'cancelled'" class="col-span-2 text-ink-500">
                    <div class="lbl">Отменён</div>
                    {{ open.cancelledBy?.fullName }} · {{ open.cancelledAt ? fmtDate(open.cancelledAt) : '' }} — {{ open.cancelReason }}
                </div>
            </section>
            <section v-if="open.receipt" class="bg-white rounded-2xl ring-1 ring-ink-100 p-4">
                <div class="lbl mb-2">Чек</div>
                <a v-if="isPdf(open.receipt)" :href="mediaUrl(open.receipt.url)" target="_blank" class="inline-flex items-center gap-2 text-tomato-600">
                    <i class="pi pi-file-pdf" /> Открыть PDF
                </a>
                <a v-else :href="mediaUrl(open.receipt.url)" target="_blank">
                    <img :src="mediaUrl(open.receipt.url)" alt="Чек" class="max-h-[420px] rounded-xl ring-1 ring-ink-100" />
                </a>
            </section>
            <div v-if="isManager && open.status === 'completed'" class="flex gap-2">
                <Button label="Изменить" icon="pi pi-pencil" severity="secondary" outlined class="flex-1" @click="openEdit(open)" />
                <Button label="Отменить расход" icon="pi pi-ban" severity="danger" outlined class="flex-1" @click="askCancel" />
            </div>
        </div>
    </Drawer>

    <Dialog v-model:visible="cancelDialog" modal header="Отменить расход" :style="{ width: '420px' }">
        <div class="text-sm text-ink-500 mb-3">Расход останется в истории как отменённый и перестанет учитываться в итогах и кассе.</div>
        <InputText v-model="cancelReason" placeholder="Причина" class="w-full" autofocus @keyup.enter="doCancel" />
        <template #footer>
            <Button label="Назад" text severity="secondary" @click="cancelDialog = false" />
            <Button label="Отменить расход" severity="danger" :disabled="!cancelReason.trim()" @click="doCancel" />
        </template>
    </Dialog>

    <!-- Категории -->
    <Dialog v-model:visible="catDialog" modal header="Категории расходов" :style="{ width: '680px' }" @hide="loadCategories">
        <div class="text-xs text-ink-500 mb-3 bg-cream-50 rounded-xl p-3">
            <b>Закуп</b> — продукты и упаковка для супов. Эти деньги уже входят в себестоимость через рецептуры,
            поэтому в прибыли они не вычитаются второй раз. Если рецептуры не заполнены, ставьте закуп как
            <b>операционный</b> расход.
        </div>
        <div class="divide-y divide-ink-100">
            <div v-for="c in categories" :key="c.id" class="flex items-center gap-3 py-2" :class="c.active ? '' : 'opacity-50'">
                <span class="size-3 rounded-full" :style="{ background: c.color || '#9aa3a8' }" />
                <span class="flex-1 font-medium">{{ c.name }}</span>
                <span class="text-xs text-ink-400">{{ c.kind === 'purchase' ? 'закуп' : 'операционный' }}</span>
                <span class="text-xs text-ink-400 w-20 text-right">{{ c.usedIn || 0 }} шт.</span>
                <Button icon="pi pi-pencil" text rounded size="small" severity="secondary" @click="editCategory(c)" />
                <Button icon="pi pi-trash" text rounded size="small" severity="danger" :disabled="(c.usedIn || 0) > 0"
                        :title="(c.usedIn || 0) > 0 ? 'Используется — можно только скрыть' : 'Удалить'" @click="deleteCategory(c)" />
            </div>
        </div>
        <div class="mt-4 rounded-xl ring-1 ring-ink-100 p-4 space-y-3">
            <div class="text-xs font-bold uppercase tracking-wider text-ink-400">{{ catForm.id ? 'Изменить категорию' : 'Новая категория' }}</div>
            <div class="grid grid-cols-[1fr_auto] gap-3">
                <InputText v-model="catForm.name" placeholder="Название" />
                <input v-model="catForm.color" type="color" class="h-10 w-12 rounded-lg border border-ink-200" />
            </div>
            <SelectButton v-model="catForm.kind" :options="kindOptions" option-label="label" option-value="value" :allow-empty="false" />
            <div class="flex items-center gap-4">
                <label class="flex items-center gap-2 text-sm"><ToggleSwitch v-model="catForm.active" /> Активна</label>
                <label class="flex items-center gap-2 text-sm">Порядок <InputNumber v-model="catForm.sort" input-class="w-20" /></label>
                <div class="flex-1" />
                <Button v-if="catForm.id" label="Новая" text severity="secondary" @click="editCategory()" />
                <Button :label="catForm.id ? 'Сохранить' : 'Добавить'" icon="pi pi-check" @click="saveCategory" />
            </div>
        </div>
    </Dialog>
</template>

<style scoped>
.lbl { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; color: var(--color-ink-400, #8a8f93); margin-bottom: 2px; }
</style>
<style>
.p-drawer.expense-drawer { width: 100% !important; }
@media (min-width: 1024px) { .p-drawer.expense-drawer { width: 640px !important; } }
</style>
