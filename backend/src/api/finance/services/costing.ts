/**
 * Себестоимость продуктов: справочник ингредиентов (цена за кг / л / шт) и рецептура
 * каждого продукта (сколько граммов / мл / штук уходит на одну шайбу + прочие расходы на штуку:
 * упаковка, этикетка).
 *
 * Рецептура привязана к `documentId` продукта: у продуктов включён draft & publish, и числовой id
 * меняется при публикации, а documentId — нет.
 */

import type { Core } from '@strapi/strapi'
import { errors } from '@strapi/utils'

const { ApplicationError } = errors

const ING = 'api::ingredient.ingredient' as const
const RECIPE = 'api::product-recipe.product-recipe' as const
const PRODUCT = 'api::product.product' as const

export type IngredientUnit = 'kg' | 'l' | 'pcs'
export type IngredientLite = { id: number; name: string; unit: IngredientUnit; price: number; active?: boolean }
export type RecipeLine = { ingredientId: number; qty: number }
export type RecipeLike = { lines?: RecipeLine[] | null; extraCost?: number | null }

/** Сколько «малых» единиц в единице цены: цена за кг, а в рецепте — граммы. */
export function unitDivisor(unit: IngredientUnit): number {
    return unit === 'pcs' ? 1 : 1000
}

/** Себестоимость одной штуки по рецептуре. Чистая функция — покрыта тестами. */
export function computeUnitCost(recipe: RecipeLike | null | undefined, ingredients: Map<number, IngredientLite>) {
    const lines = Array.isArray(recipe?.lines) ? recipe!.lines! : []
    let ingredientsCost = 0
    const missing: number[] = []
    const breakdown: Array<{ ingredientId: number; name: string; qty: number; unit: IngredientUnit; cost: number }> = []
    for (const l of lines) {
        const ing = ingredients.get(Number(l.ingredientId))
        if (!ing) { missing.push(Number(l.ingredientId)); continue }
        const qty = Number(l.qty) || 0
        const cost = (Number(ing.price) || 0) * qty / unitDivisor(ing.unit)
        ingredientsCost += cost
        breakdown.push({ ingredientId: ing.id, name: ing.name, qty, unit: ing.unit, cost: Math.round(cost) })
    }
    const extraCost = Math.max(0, Math.round(Number(recipe?.extraCost) || 0))
    return {
        ingredientsCost: Math.round(ingredientsCost),
        extraCost,
        total: Math.round(ingredientsCost) + extraCost,
        breakdown,
        missing,
    }
}

/** Рецептура «заполнена», если есть хотя бы один ингредиент или прочие расходы. */
export function hasRecipe(recipe: RecipeLike | null | undefined): boolean {
    return !!recipe && ((Array.isArray(recipe.lines) && recipe.lines.length > 0) || Number(recipe.extraCost || 0) > 0)
}

function cleanLines(raw: any): RecipeLine[] {
    if (!Array.isArray(raw)) return []
    const out: RecipeLine[] = []
    const seen = new Set<number>()
    for (const l of raw) {
        const ingredientId = Number(l?.ingredientId)
        const qty = Number(l?.qty)
        if (!ingredientId || !(qty > 0)) continue
        if (seen.has(ingredientId)) throw new ApplicationError('DUPLICATE_INGREDIENT')
        seen.add(ingredientId)
        out.push({ ingredientId, qty: Math.round(qty * 1000) / 1000 })
    }
    return out
}

export default ({ strapi }: { strapi: Core.Strapi }) => ({
    computeUnitCost,

    async ingredientMap(): Promise<Map<number, IngredientLite>> {
        const rows = await strapi.db.query(ING).findMany({ limit: 10000 })
        return new Map(rows.map((r: any) => [Number(r.id), {
            id: Number(r.id), name: r.name, unit: r.unit, price: Number(r.price || 0), active: r.active !== false,
        }]))
    },

    async recipesByDocumentId(documentIds?: string[]): Promise<Map<string, any>> {
        const where = documentIds ? { productDocumentId: { $in: documentIds } } : {}
        const rows = await strapi.db.query(RECIPE).findMany({ where, limit: 10000 })
        return new Map(rows.map((r: any) => [String(r.productDocumentId), r]))
    },

    /** Себестоимость штуки по числовым id продуктов (id из строк заказа). null — рецептура не заполнена. */
    async unitCostsByProductIds(productIds: number[]): Promise<Map<number, number | null>> {
        const ids = [...new Set(productIds.map(Number).filter(Boolean))]
        const out = new Map<number, number | null>()
        if (!ids.length) return out
        const products = await strapi.db.query(PRODUCT).findMany({
            where: { id: { $in: ids } },
            select: ['id', 'documentId'],
            limit: ids.length,
        })
        const docIds = products.map((p: any) => String(p.documentId))
        const [recipes, ings] = await Promise.all([this.recipesByDocumentId(docIds), this.ingredientMap()])
        for (const p of products as any[]) {
            const r = recipes.get(String(p.documentId))
            out.set(Number(p.id), hasRecipe(r) ? computeUnitCost(r, ings).total : null)
        }
        return out
    },

    /** Все продукты с ценой, себестоимостью и маржой — для страницы «Себестоимость». */
    async productsOverview() {
        const rows = await strapi.db.query(PRODUCT).findMany({
            select: ['id', 'documentId', 'name', 'price', 'publishedAt', 'available'],
            populate: { category: { select: ['id', 'name'] } } as any,
            orderBy: { name: 'asc' },
            limit: 10000,
        })
        // Одна запись на documentId; для цены берём опубликованную версию, если она есть.
        const byDoc = new Map<string, any>()
        for (const r of rows as any[]) {
            const cur = byDoc.get(r.documentId)
            if (!cur || (!cur.publishedAt && r.publishedAt)) byDoc.set(r.documentId, r)
        }
        const products = [...byDoc.values()]
        const [recipes, ings] = await Promise.all([this.recipesByDocumentId(), this.ingredientMap()])
        const pricing = strapi.service('api::price.pricing') as any

        const out = []
        for (const p of products) {
            let price = Math.round(Number(p.price || 0))
            try { price = (await pricing.resolveBasePrice(p.id)).amount } catch { /* старая цена из продукта */ }
            const r = recipes.get(String(p.documentId))
            const filled = hasRecipe(r)
            const c = computeUnitCost(r, ings)
            const cost = filled ? c.total : null
            out.push({
                documentId: p.documentId,
                name: p.name,
                category: p.category?.name ?? null,
                available: p.available !== false,
                published: !!p.publishedAt,
                price,
                cost,
                ingredientsCost: filled ? c.ingredientsCost : null,
                extraCost: filled ? c.extraCost : null,
                margin: cost != null ? price - cost : null,
                marginPercent: cost != null && price > 0 ? Math.round(((price - cost) / price) * 1000) / 10 : null,
                linesCount: Array.isArray(r?.lines) ? r.lines.length : 0,
                missingIngredients: c.missing.length,
            })
        }
        return out
    },

    async getRecipe(productDocumentId: string) {
        const p = await strapi.db.query(PRODUCT).findOne({
            where: { documentId: productDocumentId },
            select: ['id', 'documentId', 'name', 'price', 'weight'],
        })
        if (!p) throw new ApplicationError('product not found')
        const [r, ings] = await Promise.all([
            strapi.db.query(RECIPE).findOne({ where: { productDocumentId } }),
            this.ingredientMap(),
        ])
        let price = Math.round(Number(p.price || 0))
        try { price = (await (strapi.service('api::price.pricing') as any).resolveBasePrice(p.id)).amount } catch { /* noop */ }
        return {
            product: { documentId: p.documentId, name: p.name, weight: p.weight, price },
            recipe: {
                lines: Array.isArray(r?.lines) ? r.lines : [],
                extraCost: Number(r?.extraCost || 0),
                note: r?.note ?? null,
                updatedAt: r?.updatedAt ?? null,
            },
            cost: computeUnitCost(r, ings),
            filled: hasRecipe(r),
        }
    },

    async saveRecipe(productDocumentId: string, input: any, employee: { id: number }) {
        const p = await strapi.db.query(PRODUCT).findOne({ where: { documentId: productDocumentId }, select: ['id'] })
        if (!p) throw new ApplicationError('product not found')
        const lines = cleanLines(input?.lines)
        const ings = await this.ingredientMap()
        for (const l of lines) if (!ings.has(l.ingredientId)) throw new ApplicationError('INGREDIENT_NOT_FOUND')
        const extraCost = Math.max(0, Math.round(Number(input?.extraCost) || 0))
        const data = {
            lines,
            extraCost,
            note: input?.note ? String(input.note).slice(0, 2000) : null,
            updatedByEmployee: employee.id,
        }
        const existing = await strapi.db.query(RECIPE).findOne({ where: { productDocumentId } })
        if (existing) {
            await strapi.db.query(RECIPE).update({ where: { id: existing.id }, data })
        } else {
            await strapi.db.query(RECIPE).create({ data: { ...data, productDocumentId, publishedAt: new Date() } })
        }
        return this.getRecipe(productDocumentId)
    },

    // ─────────── Ингредиенты ───────────

    async listIngredients() {
        const [rows, recipes] = await Promise.all([
            strapi.db.query(ING).findMany({ orderBy: { name: 'asc' }, limit: 10000 }),
            strapi.db.query(RECIPE).findMany({ select: ['lines'], limit: 10000 }),
        ])
        const usage = new Map<number, number>()
        for (const r of recipes as any[]) {
            for (const l of (Array.isArray(r.lines) ? r.lines : [])) {
                usage.set(Number(l.ingredientId), (usage.get(Number(l.ingredientId)) || 0) + 1)
            }
        }
        return rows.map((r: any) => ({ ...r, price: Number(r.price || 0), usedIn: usage.get(Number(r.id)) || 0 }))
    },

    async saveIngredient(id: number | null, input: any) {
        const name = String(input?.name || '').trim()
        if (!name) throw new ApplicationError('name required')
        const unit = input?.unit
        if (!['kg', 'l', 'pcs'].includes(unit)) throw new ApplicationError('invalid unit')
        const price = Math.round(Number(input?.price))
        if (!isFinite(price) || price < 0) throw new ApplicationError('invalid price')
        const data: Record<string, any> = {
            name: name.slice(0, 200),
            unit,
            price,
            active: input?.active !== false,
            comment: input?.comment ? String(input.comment).slice(0, 2000) : null,
        }
        if (id) {
            const before = await strapi.db.query(ING).findOne({ where: { id } })
            if (!before) throw new ApplicationError('ingredient not found')
            if (Number(before.price) !== price || before.unit !== unit) data.priceUpdatedAt = new Date()
            return strapi.db.query(ING).update({ where: { id }, data })
        }
        return strapi.db.query(ING).create({ data: { ...data, priceUpdatedAt: new Date(), publishedAt: new Date() } })
    },

    /** Удалить можно только неиспользуемый ингредиент; используемый — только скрыть (active=false). */
    async deleteIngredient(id: number) {
        const list = await this.listIngredients()
        const row = list.find((r: any) => Number(r.id) === Number(id))
        if (!row) throw new ApplicationError('ingredient not found')
        if (row.usedIn > 0) throw new ApplicationError('INGREDIENT_IN_USE')
        await strapi.db.query(ING).delete({ where: { id } })
        return { ok: true }
    },
})
