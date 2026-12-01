<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import AppTopbar from '@/components/AppTopbar.vue'
import DataTable from 'primevue/datatable'
import Column from 'primevue/column'
import Button from 'primevue/button'
import Select from 'primevue/select'
import SelectButton from 'primevue/selectbutton'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import Dialog from 'primevue/dialog'
import ToggleSwitch from 'primevue/toggleswitch'
import { useToast } from 'primevue/usetoast'
import { useConfirm } from 'primevue/useconfirm'
import {
    Costing, Ingredients, UNIT_LABELS, money, apiError,
    type CostingProduct, type Ingredient, type IngredientUnit, type RecipeView,
} from '@/services/finance'

const toast = useToast()
const confirm = useConfirm()

const tab = ref<'products' | 'ingredients'>('products')
const tabOptions = [{ value: 'products', label: 'Продукты' }, { value: 'ingredients', label: 'Ингредиенты' }]

const products = ref<CostingProduct[]>([])
const ingredients = ref<Ingredient[]>([])
const loading = ref(true)
const search = ref('')

async function load() {
    loading.value = true
    try {
        const [p, i] = await Promise.all([Costing.products(), Ingredients.list()])
        products.value = p
        ingredients.value = i
    } catch (e) {
        toast.add({ severity: 'error', summary: 'Ошибка', detail: apiError(e), life: 3000 })
    } finally {
        loading.value = false
    }
}
onMounted(load)

const filteredProducts = computed(() => {
    const q = search.value.trim().toLowerCase()
    return q ? products.value.filter((p) => p.name.toLowerCase().includes(q)) : products.value
})
const filledCount = computed(() => products.value.filter((p) => p.cost != null).length)
const avgMargin = computed(() => {
    const xs = products.value.filter((p) => p.marginPercent != null)
    return xs.length ? Math.round(xs.reduce((s, p) => s + (p.marginPercent || 0), 0) / xs.length) : null
})
function marginClass(p: number | null) {
    if (p == null) return 'text-ink-300'
    if (p < 30) return 'text-tomato-600'
    if (p < 50) return 'text-saffron-500'
    return 'text-olive-600'
}

/* ───────────── Рецептура ───────────── */
const recipeDialog = ref(false)
const recipe = ref<RecipeView | null>(null)
const recipeSaving = ref(false)
const rForm = reactive({ lines: [] as Array<{ ingredientId: number | null; qty: number | null }>, extraCost: 0, note: '' })
const ingById = computed(() => new Map(ingredients.value.map((i) => [i.id, i])))
const ingOptions = computed(() => ingredients.value.filter((i) => i.active || rForm.lines.some((l) => l.ingredientId === i.id)))

async function openRecipe(p: CostingProduct) {
    try {
        recipe.value = await Costing.recipe(p.documentId)
        rForm.lines = recipe.value.recipe.lines.map((l) => ({ ingredientId: l.ingredientId, qty: l.qty }))
        if (!rForm.lines.length) rForm.lines.push({ ingredientId: null, qty: null })
        rForm.extraCost = recipe.value.recipe.extraCost || 0
        rForm.note = recipe.value.recipe.note || ''
        recipeDialog.value = true
    } catch (e) {
        toast.add({ severity: 'error', summary: 'Ошибка', detail: apiError(e), life: 3000 })
    }
}
function lineCost(l: { ingredientId: number | null; qty: number | null }) {
    const ing = l.ingredientId ? ingById.value.get(l.ingredientId) : null
    if (!ing || !l.qty) return 0
    return ing.price * l.qty / (ing.unit === 'pcs' ? 1 : 1000)
}
const liveCost = computed(() => Math.round(rForm.lines.reduce((s, l) => s + lineCost(l), 0)) + Math.round(rForm.extraCost || 0))
const livePrice = computed(() => recipe.value?.product.price || 0)
const liveMargin = computed(() => livePrice.value - liveCost.value)
const liveMarginPct = computed(() => livePrice.value > 0 ? Math.round((liveMargin.value / livePrice.value) * 1000) / 10 : null)
const liveWeight = computed(() => rForm.lines.reduce((s, l) => {
    const ing = l.ingredientId ? ingById.value.get(l.ingredientId) : null
    return ing && ing.unit !== 'pcs' ? s + (l.qty || 0) : s
}, 0))

async function saveRecipe() {
    if (!recipe.value) return
    const lines = rForm.lines.filter((l) => l.ingredientId && l.qty && l.qty > 0).map((l) => ({ ingredientId: l.ingredientId!, qty: l.qty! }))
    const ids = lines.map((l) => l.ingredientId)
    if (new Set(ids).size !== ids.length) return toast.add({ severity: 'warn', summary: 'Ингредиент указан дважды', life: 2000 })
    recipeSaving.value = true
    try {
        await Costing.saveRecipe(recipe.value.product.documentId, { lines, extraCost: rForm.extraCost || 0, note: rForm.note.trim() || null })
        recipeDialog.value = false
        toast.add({ severity: 'success', summary: 'Рецептура сохранена', life: 1500 })
        await load()
    } catch (e) {
        toast.add({ severity: 'error', summary: 'Ошибка', detail: apiError(e), life: 3500 })
    } finally {
        recipeSaving.value = false
    }
}

/* ───────────── Ингредиенты ───────────── */
const ingDialog = ref(false)
const ingForm = reactive({ id: null as number | null, name: '', unit: 'kg' as IngredientUnit, price: null as number | null, active: true, comment: '' })
const unitOptions = [{ value: 'kg', label: 'кг' }, { value: 'l', label: 'литр' }, { value: 'pcs', label: 'штука' }]
/** Откуда открыт диалог: из рецептуры новый ингредиент сразу подставляется в строку. */
let ingForLine: { ingredientId: number | null } | null = null

function openIngredient(i?: Ingredient, forLine?: { ingredientId: number | null }) {
    ingForLine = forLine ?? null
    Object.assign(ingForm, i
        ? { id: i.id, name: i.name, unit: i.unit, price: i.price, active: i.active, comment: i.comment || '' }
        : { id: null, name: '', unit: 'kg', price: null, active: true, comment: '' })
    ingDialog.value = true
}
async function saveIngredient() {
    if (!ingForm.name.trim()) return toast.add({ severity: 'warn', summary: 'Введите название', life: 1800 })
    if (ingForm.price == null || ingForm.price < 0) return toast.add({ severity: 'warn', summary: 'Укажите цену', life: 1800 })
    const data = { name: ingForm.name.trim(), unit: ingForm.unit, price: ingForm.price, active: ingForm.active, comment: ingForm.comment.trim() || null }
    try {
        const row = ingForm.id ? await Ingredients.update(ingForm.id, data) : await Ingredients.create(data)
        ingDialog.value = false
        ingredients.value = await Ingredients.list()
        if (ingForLine && row?.id) ingForLine.ingredientId = row.id
        if (!recipeDialog.value) products.value = await Costing.products()
    } catch (e) {
        toast.add({ severity: 'error', summary: 'Ошибка', detail: apiError(e), life: 3000 })
    }
}
function removeIngredient(i: Ingredient) {
    confirm.require({
        header: 'Удалить ингредиент?',
        message: `«${i.name}» будет удалён.`,
        acceptLabel: 'Удалить', rejectLabel: 'Отмена', acceptProps: { severity: 'danger' },
        accept: async () => {
            try { await Ingredients.remove(i.id); ingredients.value = await Ingredients.list() }
            catch (e) { toast.add({ severity: 'error', summary: 'Ошибка', detail: apiError(e), life: 3500 }) }
        },
    })
}
</script>

<template>
    <AppTopbar title="Себестоимость" subtitle="Рецептуры супов, цены ингредиентов и маржа">
        <template #actions>
            <Button v-if="tab === 'ingredients'" icon="pi pi-plus" label="Ингредиент" rounded @click="openIngredient()" />
        </template>
    </AppTopbar>

    <div class="p-8 space-y-5">
        <div class="grid md:grid-cols-3 gap-5">
            <div class="bg-white rounded-2xl p-5">
                <div class="text-xs font-bold uppercase tracking-wider text-ink-400">Рецептуры заполнены</div>
                <div class="font-display font-extrabold text-3xl mt-2">{{ filledCount }} <span class="text-lg text-ink-400">из {{ products.length }}</span></div>
            </div>
            <div class="bg-white rounded-2xl p-5">
                <div class="text-xs font-bold uppercase tracking-wider text-ink-400">Средняя маржа</div>
                <div class="font-display font-extrabold text-3xl mt-2" :class="marginClass(avgMargin)">{{ avgMargin != null ? avgMargin + '%' : '—' }}</div>
            </div>
            <div class="bg-white rounded-2xl p-5 text-sm text-ink-500">
                Себестоимость фиксируется в каждом новом заказе в момент оформления, поэтому изменение цен на продукты
                не переписывает прибыль прошлых периодов.
            </div>
        </div>

        <div class="bg-white rounded-2xl overflow-hidden">
            <div class="p-4 border-b border-ink-100 flex flex-wrap items-center gap-3">
                <SelectButton v-model="tab" :options="tabOptions" option-label="label" option-value="value" :allow-empty="false" />
                <InputText v-if="tab === 'products'" v-model="search" placeholder="Поиск продукта" class="ml-auto min-w-[240px]" />
            </div>

            <DataTable v-if="tab === 'products'" :value="filteredProducts" :loading="loading" data-key="documentId"
                       @row-click="(ev: any) => openRecipe(ev.data)"
                       :pt="{ bodyRow: { class: 'cursor-pointer hover:bg-cream-50/60 transition-colors' } }">
                <Column header="Продукт">
                    <template #body="{ data }">
                        <div class="font-semibold">{{ (data as CostingProduct).name }}</div>
                        <div class="text-xs text-ink-400">
                            {{ (data as CostingProduct).category || 'без категории' }}
                            <span v-if="!(data as CostingProduct).published"> · черновик</span>
                            <span v-if="(data as CostingProduct).missingIngredients" class="text-tomato-500"> · есть удалённые ингредиенты</span>
                        </div>
                    </template>
                </Column>
                <Column header="Цена" style="width: 140px" class="text-right">
                    <template #body="{ data }">{{ money((data as CostingProduct).price) }}</template>
                </Column>
                <Column header="Себестоимость" style="width: 170px" class="text-right">
                    <template #body="{ data }">
                        <template v-if="(data as CostingProduct).cost != null">
                            <div class="font-semibold">{{ money((data as CostingProduct).cost) }}</div>
                            <div class="text-[11px] text-ink-400">{{ (data as CostingProduct).linesCount }} ингр. + {{ money((data as CostingProduct).extraCost, false) }} прочее</div>
                        </template>
                        <span v-else class="text-xs text-tomato-500">не заполнена</span>
                    </template>
                </Column>
                <Column header="Маржа" style="width: 160px" class="text-right">
                    <template #body="{ data }">
                        <template v-if="(data as CostingProduct).margin != null">
                            <div class="font-semibold" :class="marginClass((data as CostingProduct).marginPercent)">{{ (data as CostingProduct).marginPercent }}%</div>
                            <div class="text-[11px] text-ink-400">{{ money((data as CostingProduct).margin) }}</div>
                        </template>
                        <span v-else class="text-ink-300">—</span>
                    </template>
                </Column>
                <Column style="width: 60px">
                    <template #body><i class="pi pi-chevron-right text-ink-300" /></template>
                </Column>
            </DataTable>

            <DataTable v-else :value="ingredients" :loading="loading" data-key="id">
                <template #empty>
                    <div class="py-10 text-center text-sm text-ink-400">Добавьте ингредиенты с ценой за кг, литр или штуку — потом из них собираются рецептуры.</div>
                </template>
                <Column header="Ингредиент">
                    <template #body="{ data }">
                        <div class="font-semibold" :class="(data as Ingredient).active ? '' : 'text-ink-400 line-through'">{{ (data as Ingredient).name }}</div>
                        <div v-if="(data as Ingredient).comment" class="text-xs text-ink-400">{{ (data as Ingredient).comment }}</div>
                    </template>
                </Column>
                <Column header="Цена" style="width: 200px" class="text-right">
                    <template #body="{ data }">
                        <span class="font-semibold">{{ money((data as Ingredient).price) }}</span>
                        <span class="text-xs text-ink-400"> {{ UNIT_LABELS[(data as Ingredient).unit].price }}</span>
                    </template>
                </Column>
                <Column header="Обновлена" style="width: 140px">
                    <template #body="{ data }">
                        <span class="text-xs text-ink-500">{{ (data as Ingredient).priceUpdatedAt ? new Date((data as Ingredient).priceUpdatedAt!).toLocaleDateString('ru-RU') : '—' }}</span>
                    </template>
                </Column>
                <Column header="В рецептурах" style="width: 130px" class="text-right">
                    <template #body="{ data }">{{ (data as Ingredient).usedIn }}</template>
                </Column>
                <Column style="width: 110px">
                    <template #body="{ data }">
                        <div class="flex justify-end gap-1">
                            <Button icon="pi pi-pencil" text rounded severity="secondary" @click="openIngredient(data as Ingredient)" />
                            <Button icon="pi pi-trash" text rounded severity="danger" :disabled="(data as Ingredient).usedIn > 0"
                                    :title="(data as Ingredient).usedIn > 0 ? 'Используется — можно только скрыть' : 'Удалить'"
                                    @click="removeIngredient(data as Ingredient)" />
                        </div>
                    </template>
                </Column>
            </DataTable>
        </div>
    </div>

    <!-- Рецептура -->
    <Dialog v-model:visible="recipeDialog" modal :header="recipe ? `Рецептура: ${recipe.product.name}` : ''" :style="{ width: '760px' }">
        <div v-if="recipe" class="space-y-4">
            <div class="text-sm text-ink-500">
                Сколько уходит на <b>одну шайбу</b><span v-if="recipe.product.weight"> ({{ recipe.product.weight }} г)</span>.
                Граммы и миллилитры считаются от цены за кг и литр.
            </div>
            <div class="space-y-2">
                <div v-for="(l, idx) in rForm.lines" :key="idx" class="grid grid-cols-[1fr_150px_120px_auto] items-center gap-2">
                    <Select v-model="l.ingredientId" :options="ingOptions" option-label="name" option-value="id" filter placeholder="Ингредиент">
                        <template #option="{ option }">
                            <span class="flex-1">{{ option.name }}</span>
                            <span class="text-xs text-ink-400 ml-3">{{ money(option.price, false) }} {{ UNIT_LABELS[option.unit as IngredientUnit].price }}</span>
                        </template>
                        <template #footer>
                            <div class="p-2 border-t border-ink-100">
                                <Button label="Новый ингредиент" icon="pi pi-plus" text size="small" class="w-full" @click="openIngredient(undefined, l)" />
                            </div>
                        </template>
                    </Select>
                    <InputNumber v-model="l.qty" :min="0" :max-fraction-digits="3" locale="ru-RU" placeholder="0"
                                 :suffix="l.ingredientId ? ' ' + UNIT_LABELS[ingById.get(l.ingredientId)?.unit || 'kg'].qty : ''"
                                 input-class="w-full text-right" />
                    <div class="text-right text-sm font-semibold whitespace-nowrap">{{ money(lineCost(l)) }}</div>
                    <Button icon="pi pi-times" text rounded severity="secondary" @click="rForm.lines.splice(idx, 1)" />
                </div>
                <Button label="Добавить ингредиент" icon="pi pi-plus" text size="small" @click="rForm.lines.push({ ingredientId: null, qty: null })" />
            </div>
            <div class="grid grid-cols-2 gap-3">
                <div>
                    <label class="text-xs font-bold uppercase tracking-wider text-ink-400">Прочее на штуку (упаковка, этикетка), сум</label>
                    <InputNumber v-model="rForm.extraCost" :min="0" locale="ru-RU" class="w-full mt-1" input-class="w-full" />
                </div>
                <div>
                    <label class="text-xs font-bold uppercase tracking-wider text-ink-400">Заметка</label>
                    <InputText v-model="rForm.note" class="w-full mt-1" placeholder="Например: выход 20 шайб с кастрюли" />
                </div>
            </div>
            <div class="rounded-xl bg-cream-50 p-4 grid grid-cols-4 gap-3 text-sm">
                <div><div class="text-[10px] font-bold uppercase tracking-wider text-ink-400">Цена продажи</div><div class="font-semibold">{{ money(livePrice) }}</div></div>
                <div><div class="text-[10px] font-bold uppercase tracking-wider text-ink-400">Себестоимость</div><div class="font-semibold">{{ money(liveCost) }}</div></div>
                <div><div class="text-[10px] font-bold uppercase tracking-wider text-ink-400">Маржа</div><div class="font-semibold" :class="marginClass(liveMarginPct)">{{ money(liveMargin) }} · {{ liveMarginPct ?? '—' }}%</div></div>
                <div><div class="text-[10px] font-bold uppercase tracking-wider text-ink-400">Вес по рецептуре</div><div class="font-semibold">{{ Math.round(liveWeight) }} г/мл</div></div>
            </div>
        </div>
        <template #footer>
            <div class="pt-4 flex justify-end gap-2 w-full">
                <Button label="Отмена" severity="secondary" text @click="recipeDialog = false" />
                <Button label="Сохранить" icon="pi pi-check" :loading="recipeSaving" @click="saveRecipe" />
            </div>
        </template>
    </Dialog>

    <!-- Ингредиент -->
    <Dialog v-model:visible="ingDialog" modal :header="ingForm.id ? 'Изменить ингредиент' : 'Новый ингредиент'" :style="{ width: '480px' }">
        <div class="space-y-3">
            <div>
                <label class="text-xs font-bold uppercase tracking-wider text-ink-400">Название</label>
                <InputText v-model="ingForm.name" class="w-full mt-1" autofocus placeholder="Куриное филе" />
            </div>
            <div>
                <label class="text-xs font-bold uppercase tracking-wider text-ink-400">Цена указывается</label>
                <SelectButton v-model="ingForm.unit" :options="unitOptions" option-label="label" option-value="value" :allow-empty="false" class="mt-1" />
            </div>
            <div>
                <label class="text-xs font-bold uppercase tracking-wider text-ink-400">Цена {{ UNIT_LABELS[ingForm.unit].price }}, сум</label>
                <InputNumber v-model="ingForm.price" :min="0" locale="ru-RU" class="w-full mt-1" input-class="w-full" />
                <div v-if="ingForm.id" class="text-[11px] text-ink-400 mt-1">Новая цена сразу пересчитает себестоимость всех супов с этим ингредиентом. Уже оформленные заказы не изменятся.</div>
            </div>
            <div>
                <label class="text-xs font-bold uppercase tracking-wider text-ink-400">Комментарий</label>
                <InputText v-model="ingForm.comment" class="w-full mt-1" placeholder="Где покупаем, какой бренд" />
            </div>
            <label class="flex items-center gap-2 text-sm"><ToggleSwitch v-model="ingForm.active" /> Активен (показывать при выборе)</label>
        </div>
        <template #footer>
            <div class="pt-4 flex justify-end gap-2 w-full">
                <Button label="Отмена" severity="secondary" text @click="ingDialog = false" />
                <Button label="Сохранить" icon="pi pi-check" @click="saveIngredient" />
            </div>
        </template>
    </Dialog>
</template>
