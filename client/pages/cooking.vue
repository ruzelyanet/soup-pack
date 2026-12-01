<script setup lang="ts">
import { computed } from 'vue'
import { useCatalog } from '@/stores/catalog'
import Icon from '@/components/Icon.vue'
import { categoryCooking, parseSteps } from '@/utils/cooking'
import type { Product } from '@/types'

const catalog = useCatalog()
const goBack = useGoBack()
await useAsyncData('catalog', async () => { await catalog.fetchAll(); return true })

useSeoMeta({
    title: 'Как приготовить супы и пасты SOUP PACK',
    description: 'Пошаговые способы приготовления супов-шайб и паст SOUP PACK: из морозилки на стол за несколько минут.',
})

/** Блоки: способ категории + продукты этой категории со своим способом. */
const blocks = computed(() => catalog.categories
    .map((c) => {
        const products = catalog.products.filter((p) => p.category?.id === c.id && p.available !== false)
        const own = products
            .map((p) => ({ p, steps: parseSteps((p as any).cookingMethod) }))
            .filter((x) => x.steps.length) as Array<{ p: Product; steps: string[] }>
        return { category: c, steps: categoryCooking(c), own, products }
    })
    .filter((b) => b.steps.length || b.own.length))
</script>

<template>
    <section class="flex-1 flex flex-col pb-8">
        <header class="px-4 pt-3.5 pb-2 flex items-center gap-3">
            <button type="button" aria-label="Назад" @click="goBack()"
                    class="size-11 rounded-full bg-sf flex items-center justify-center">
                <Icon name="chevron-left" :size="20" :stroke="2.4" />
            </button>
            <h1 class="m-0 font-display font-black text-[24px]">Как приготовить</h1>
        </header>

        <p class="m-0 px-4 pb-2 text-[15px] text-mut leading-relaxed">
            Наши блюда заморожены в шайбы — без консервантов. Из морозилки на стол за несколько минут.
        </p>

        <div v-if="!blocks.length" class="px-4 pt-6 text-mut">Скоро здесь появятся инструкции.</div>

        <article v-for="b in blocks" :key="b.category.id" class="px-4 pt-5 flex flex-col gap-2.5">
            <h2 class="m-0 font-display font-extrabold text-[20px]">{{ b.category.name }}</h2>
            <div v-if="b.steps.length" class="bg-deep text-deepink rounded-[22px] p-[18px] flex flex-col gap-3">
                <ol class="m-0 p-0 list-none flex flex-col gap-2.5">
                    <li v-for="(step, i) in b.steps" :key="i" class="flex gap-3 items-start">
                        <span class="shrink-0 size-7 rounded-full bg-btr text-ink font-extrabold text-[14px] flex items-center justify-center">{{ i + 1 }}</span>
                        <span class="text-[15px] leading-snug pt-0.5">{{ step }}</span>
                    </li>
                </ol>
            </div>
            <div v-for="o in b.own" :key="o.p.id" class="bg-sf rounded-[20px] p-4 flex flex-col gap-2">
                <NuxtLink :to="`/product/${o.p.slug}`" class="font-extrabold text-[15px] text-ink no-underline">
                    {{ o.p.name }} <span class="text-[12px] text-fnt font-bold">— свой способ</span>
                </NuxtLink>
                <ol class="m-0 pl-5 flex flex-col gap-1 text-[14px] text-mut">
                    <li v-for="(step, i) in o.steps" :key="i">{{ step }}</li>
                </ol>
            </div>
        </article>
    </section>
</template>
