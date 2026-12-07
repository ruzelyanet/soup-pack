<script setup lang="ts">
/**
 * «Вы ещё не пробовали»: новинки (добавлены за последние 30 дней или с тегом «новинка»)
 * и блюда, которых нет в истории заказов клиента. Без входа — только новинки. Сторонние товары не показываем.
 */
import { computed } from 'vue'
import ProductCard from '@/components/ProductCard.vue'
import { useCatalog } from '@/stores/catalog'
import { useAuth } from '@/stores/auth'
import type { Product } from '@/types'

const catalog = useCatalog()
const auth = useAuth()
const NEW_DAYS = 30

function isNew(p: Product): boolean {
    const tags = (p.tags || []).map((t) => String(t).toLowerCase())
    if (tags.some((t) => t === 'new' || t.startsWith('новинк') || t === 'новое')) return true
    const created = (p as any).createdAt ? new Date((p as any).createdAt).getTime() : 0
    return created > 0 && Date.now() - created < NEW_DAYS * 86_400_000
}

const triedIds = computed(() => new Set(auth.myOrders.flatMap((o) => o.items.map((i) => i.productId))))
const triedNames = computed(() => new Set(auth.myOrders.flatMap((o) => o.items.map((i) => i.name))))
const hasHistory = computed(() => auth.isAuthed && auth.myOrders.length > 0)

const items = computed(() => {
    const avail = catalog.products.filter((p) => p.available !== false && !p.thirdParty)
    const untried = (p: Product) => !triedIds.value.has(p.id) && !triedNames.value.has(p.name)
    const list = hasHistory.value
        ? avail.filter(untried)
        : avail.filter(isNew)
    // Новинки — первыми.
    return [...list].sort((a, b) => Number(isNew(b)) - Number(isNew(a))).slice(0, 10)
})
const title = computed(() => hasHistory.value ? 'Вы ещё не пробовали' : 'Новинки')
</script>

<template>
    <section v-if="items.length" class="pt-6 flex flex-col gap-3.5">
        <div class="px-4">
            <h2 class="m-0 font-display font-black text-[24px]">{{ title }}</h2>
            <p v-if="hasHistory" class="m-0 mt-1 text-[13px] text-fnt">Новинки и блюда, которых не было в ваших заказах</p>
        </div>
        <div class="overflow-x-auto no-scrollbar">
            <div class="flex gap-3 px-4 pb-1 w-max items-stretch">
                <div v-for="p in items" :key="p.id" class="relative w-[180px]">
                    <span v-if="isNew(p)"
                          class="absolute z-10 top-2 left-2 bg-acc text-white text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full">
                        Новинка
                    </span>
                    <ProductCard :product="p" class="w-[180px]" />
                </div>
            </div>
        </div>
    </section>
</template>
