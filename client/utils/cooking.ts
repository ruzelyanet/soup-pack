import type { Category, Product } from '@/types'

/** Текст способа приготовления → шаги: каждая непустая строка — шаг, нумерацию «1.», «-» убираем. */
export function parseSteps(text?: string | null): string[] {
    return String(text || '')
        .split(/\r?\n/)
        .map((l) => l.replace(/^\s*(?:\d+[.)]\s*|[-•*]\s*)/, '').trim())
        .filter(Boolean)
}

/** Способ приготовления продукта: свой, иначе — его категории. */
export function cookingFor(p?: Product | null): { steps: string[]; own: boolean } {
    if (!p) return { steps: [], own: false }
    const own = parseSteps((p as any).cookingMethod)
    if (own.length) return { steps: own, own: true }
    const cat = parseSteps((p.category as any)?.cookingMethod)
    if (cat.length) return { steps: cat, own: false }
    return { steps: p.reheatSteps || [], own: false }
}

export function categoryCooking(c?: Category | null): string[] {
    return parseSteps((c as any)?.cookingMethod)
}
