import { computed } from 'vue'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'

/**
 * Manager pages keep the open section, the selected record and the active tab in the URL query, so Back, reload and
 * shared links restore the same view. `open` merges a patch into the query; empty values remove their key.
 */
export function useManagerRoute() {
  const route = useRoute()
  const router = useRouter()
  const param = (name: string) => computed(() => {
    const value = route.query[name]
    return typeof value === 'string' ? value : ''
  })
  function open(patch: Record<string, string | undefined>, options: { replace?: boolean } = {}) {
    const query: LocationQueryRaw = { ...route.query, ...patch }
    for (const key of Object.keys(query)) if (!query[key]) delete query[key]
    return options.replace ? router.replace({ query }) : router.push({ query })
  }
  return { param, open }
}
