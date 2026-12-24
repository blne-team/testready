<script setup lang="ts">
import { computed, ref, watch, type Component } from 'vue'
import { useRouter, type RouteLocationRaw } from 'vue-router'
import { useEventListener } from '@vueuse/core'
import { Building2, Search } from '@lucide/vue'
import { ListboxContent, ListboxFilter, ListboxGroup, ListboxGroupLabel, ListboxItem, ListboxRoot, useFilter } from 'reka-ui'
import { courseLimits, type Course } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import DialogContent from '@/ui/DialogContent.vue'
import { domainIcons as domain } from '@/ui/domainIcons'
import { Dialog, DialogDescription, DialogTitle } from '@/ui/components/dialog'
import { commandMenuOpen as open } from './commandMenu'
import { readList } from './courses'
import { useOrganization } from './organization'
import { useSession } from './session'
import { useNavigation } from './useNavigation'
import { useRequestTask } from './useRequestTask'

/**
 * Goes anywhere by typing part of its name: every page the person may open, the courses on their Home, and
 * their other organizations. Anything else goes on to Explore, which looks through everything within reach.
 */
const i18n = useI18nStore()
const router = useRouter()
const session = useSession()
const organization = useOrganization()
const { areas, to } = useNavigation()
const { contains } = useFilter({ sensitivity: 'base' })
const { run } = useRequestTask()

const query = ref('')
const courses = ref<{ organization: string; items: Course[] }>()
const id = computed(() => organization.current?.organization.id)
watch([open, id], ([isOpen, current]) => {
  if (!isOpen) return
  query.value = ''
  if (!current || courses.value?.organization === current) return
  void run(async signal => {
    const { items } = await readList('courses', { home: true })(null, signal)
    if (!signal.aborted) courses.value = { organization: current, items }
  })
})

const here = computed(() => ({ organization: organization.current?.organization.slug }))
const explores = computed(() => areas.value.some(area => area.pages.some(page => page.route === 'explore')))
interface Entry { key: string; label: string; icon: Component; to: RouteLocationRaw }
const groups = computed(() => {
  const all: { id: string; label: string; entries: Entry[] }[] = [
    ...areas.value.map(area => ({ id: area.id, label: i18n.t(area.label), entries: area.pages.map(page => ({ key: page.route, label: i18n.t(page.label), icon: page.icon, to: to(page) })) })),
    { id: 'courses', label: i18n.t('homeCourses'), entries: (courses.value?.organization === id.value ? courses.value?.items ?? [] : [])
      .map(({ id: courseId, title }) => ({ key: courseId, label: title, icon: domain.collection, to: { name: 'course', params: { ...here.value, courseId } } })) },
    { id: 'organizations', label: i18n.t('organizationsYours'), entries: session.memberships.filter(membership => membership.organization.id !== id.value)
      .map(membership => ({ key: membership.organization.id, label: membership.organization.name, icon: Building2, to: { name: 'home', params: { organization: membership.organization.slug } } })) },
  ]
  const q = query.value.trim()
  const named = all.map(group => ({ ...group, entries: group.entries.filter(({ label }) => contains(label, q)) }))
  const beyond = { id: 'beyond', label: i18n.t('navExplore'), entries: q && explores.value ? [{ key: 'beyond', label: i18n.t('navFindIn', { words: q }), icon: domain.explore, to: { name: 'explore', params: here.value, query: { q } } }] : [] }
  return [...named, beyond].filter(({ entries }) => entries.length)
})

function go(entry: Entry) {
  open.value = false
  void router.push(entry.to)
}

useEventListener('keydown', (event: KeyboardEvent) => {
  if (event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return
  event.preventDefault()
  open.value = !open.value
})
</script>

<template>
  <Dialog v-model:open="open">
    <!-- It opens for a key press, so it is there at once. -->
    <DialogContent class="top-[12dvh] translate-y-0 gap-0 overflow-hidden p-0 duration-0" :show-close-button="false">
      <DialogTitle class="sr-only">{{ i18n.t('navFind') }}</DialogTitle>
      <DialogDescription class="sr-only">{{ i18n.t('navFindHint') }}</DialogDescription>
      <ListboxRoot highlight-on-hover selection-behavior="replace">
        <div class="flex items-center gap-3 border-b px-4">
          <Search class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <ListboxFilter v-model="query" auto-focus :maxlength="courseLimits.queryChars" :aria-label="i18n.t('navFind')" :placeholder="i18n.t('navFindHint')"
            class="h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground" />
        </div>
        <ListboxContent class="max-h-[min(26rem,60dvh)] scroll-py-2 overflow-y-auto p-2" :aria-label="i18n.t('navFind')">
          <ListboxGroup v-for="group in groups" :key="group.id">
            <ListboxGroupLabel class="px-3 pt-3 pb-1 text-xs font-medium text-muted-foreground">{{ group.label }}</ListboxGroupLabel>
            <ListboxItem v-for="entry in group.entries" :key="entry.key" :value="entry.key" @select="go(entry)"
              class="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-3 outline-none data-highlighted:bg-accent data-highlighted:text-accent-foreground">
              <component :is="entry.icon" class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <bdi class="min-w-0 truncate">{{ entry.label }}</bdi>
            </ListboxItem>
          </ListboxGroup>
        </ListboxContent>
        <p class="px-5 text-sm text-muted-foreground" :class="groups.length ? 'sr-only' : 'py-6'" role="status">{{ groups.length ? '' : i18n.t('navFindNone') }}</p>
      </ListboxRoot>
    </DialogContent>
  </Dialog>
</template>
