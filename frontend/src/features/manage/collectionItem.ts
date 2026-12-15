import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { managerLinks, type CollectionTab } from '@/app/navigation'

/**
 * The record open in one of a collection's tabs, which is part of the address (`/manager/collections/:id/:tab/:item`), so
 * Back, reload and shared links restore it; `new` opens a record not yet saved. `link` and `open` lead to another record,
 * or to the tab's list without one.
 */
export function useCollectionItem(tab: CollectionTab) {
  const route = useRoute()
  const router = useRouter()
  const selected = computed(() => typeof route.params.item === 'string' ? route.params.item : '')
  const link = (item?: string) => managerLinks.collection(String(route.params.id), tab, item)
  const open = (item?: string, options: { replace?: boolean } = {}) => options.replace ? router.replace(link(item)) : router.push(link(item))
  return { selected, link, open }
}
