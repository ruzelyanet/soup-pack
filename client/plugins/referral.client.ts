import { useLoyalty } from '@/stores/loyalty'

/** Ссылка друга вида soup-pack.uz/?ref=КОД (на любой странице): запоминаем код до первого заказа. */
export default defineNuxtPlugin((nuxtApp) => {
    const router = useRouter()
    const capture = (q: Record<string, any>) => {
        const ref = q?.ref
        if (typeof ref === 'string' && ref.trim()) useLoyalty(nuxtApp.$pinia as any).rememberRef(ref)
    }
    capture(router.currentRoute.value.query)
    router.afterEach((to) => capture(to.query))
})
