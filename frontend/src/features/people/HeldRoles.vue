<script setup lang="ts">
import { onMounted } from 'vue'
import { toast } from 'vue-sonner'
import type { Assignment, ItemPage } from '@testready/shared'
import { usePagedList } from '@/app/paging'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { peopleApi } from './api'
import { placeWords, useRoleNames, type RolePlace } from './words'

/**
 * The roles a person or a group holds: where, through whom, and until when. One given to them here can be taken away, and
 * given back at once if that was a mistake; one that comes through a group is the group's.
 */
const props = defineProps<{ holder: string; read: (cursor: string | null, signal: AbortSignal) => Promise<ItemPage<Assignment>>; first: ItemPage<Assignment>; empty: string }>()
const i18n = useI18nStore()
const { nameOf } = useRoleNames()
const { busy, message, run } = useRequestTask()
const keyOf = ({ principal, scope, roleId }: Assignment) => [principal.id, scope.id, roleId].join()
const { rows, cursor, load, more } = usePagedList('items', props.read, { first: props.first, idOf: keyOf })
defineExpose({ load })
onMounted(() => { if (!rows.value) void load() })

const through: { [Kind in Assignment['principal']['kind']]: (principal: Assignment['principal']) => string } = {
  organization: () => i18n.t('reachEveryone'), group: ({ name }) => i18n.t('reachThrough', { group: name }), space: () => '',
}
const source = ({ principal }: Assignment) => principal.id === props.holder ? '' : through[principal.kind](principal)

const take = (given: Assignment) => run(async signal => {
  await peopleApi.take(given, signal)
  if (signal.aborted) return
  toast.success(i18n.t('roleWasTaken'), { action: { label: i18n.t('commonUndo'), onClick: () => void giveBack(given) } })
  await load()
}, 'commonSaveError')
const giveBack = (given: Assignment) => run(async signal => {
  await peopleApi.give(given, signal)
  if (!signal.aborted) await load()
}, 'giveError')
</script>

<template>
  <div class="grid gap-2">
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
    <p v-if="!rows?.length" class="text-sm text-muted-foreground">{{ empty }}</p>
    <TransitionGroup v-else tag="ul" class="relative divide-y" enter-active-class="transition duration-200 ease-out-strong" enter-from-class="opacity-0" leave-active-class="absolute w-full transition duration-150" leave-to-class="opacity-0" move-class="transition duration-200 ease-out-strong">
      <li v-for="given in rows" :key="keyOf(given)" class="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
        <div class="grid min-w-0 flex-1 basis-48 gap-0.5">
          <p class="wrap-anywhere"><bdi class="font-medium">{{ nameOf(given.roleId, given.roleName) }}</bdi></p>
          <p class="text-sm text-muted-foreground wrap-anywhere">
            {{ i18n.t(placeWords[given.scope.kind as RolePlace]) }}<template v-if="given.scope.kind !== 'organization'"> · <bdi>{{ given.scope.name }}</bdi></template>
            <template v-if="source(given)"> · {{ source(given) }}</template>
            <template v-if="given.expiresAt"> · {{ i18n.t('reachUntil', { date: i18n.d(given.expiresAt, 'date') }) }}</template>
          </p>
        </div>
        <Button v-if="given.removable && given.principal.id === holder" type="button" variant="ghost" size="sm" class="pointer-coarse:h-11" :disabled="busy"
          :aria-label="i18n.t('roleTakeNamed', { role: nameOf(given.roleId, given.roleName) })" @click="take(given)">{{ i18n.t('roleTake') }}</Button>
      </li>
    </TransitionGroup>
    <Button v-if="cursor" type="button" variant="outline" size="sm" class="justify-self-start" @click="more">{{ i18n.t('savedMore') }}</Button>
  </div>
</template>
