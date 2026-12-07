import type { OrderSet, Product } from '@/types'

/** Товар в наличии (флаг «В продаже» в админке). */
export const inStock = (p?: Product | null) => !!p && p.available !== false

/** Набор можно заказать, только если в наличии весь его состав. */
export const setInStock = (s: OrderSet) => s.items.every((i) => inStock(i.product))
