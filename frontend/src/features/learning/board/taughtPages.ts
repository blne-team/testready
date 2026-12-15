import { inject, onScopeDispose, provide, ref, shallowReactive, type InjectionKey, type Ref } from 'vue'

/** A page has one player, whether on the board or in the phone's reading column. */
const pagesKey: InjectionKey<ReturnType<typeof provideTaughtPages>> = Symbol('taught pages')

export function provideTaughtPages(select: (ids: string[]) => void, column: Readonly<Ref<HTMLElement | null>>) {
  const reading = ref<string>()
  const steps = shallowReactive(new Map<string, Ref<number>>())
  const pages = {
    reading, column, steps, select,
    step(ids: string[]) {
      return ids.length === 1 ? steps.get(ids[0]!)?.value : undefined
    },
  }
  provide(pagesKey, pages)
  return pages
}

export function useTaughtPage(id: string, applied: Ref<number>) {
  const pages = inject(pagesKey)!
  pages.steps.set(id, applied)
  onScopeDispose(() => {
    pages.steps.delete(id)
    if (pages.reading.value === id) pages.reading.value = undefined
  })
  return pages
}
