<script setup lang="ts">
import { computed, useId } from 'vue'
import { useOrganizationQuery } from '@/app/queries'
import ReadState from '@/app/ReadState.vue'
import { useI18nStore } from '@/i18n/store'
import ContentName from '@/ui/ContentName.vue'
import { Checkbox } from '@/ui/components/checkbox'
import { questionsApi } from '../questions/api'
import type { MaterialEdit } from './api'

/** The practice sets a material may be linked to: its course's that Practice asks, and those it is linked to already. */
const props = defineProps<{ courseId: string }>()
const linked = defineModel<MaterialEdit['practiceSets']>({ required: true })
const i18n = useI18nStore()
const id = useId()
const already = linked.value
const { value: sets, message, busy, retry } = useOrganizationQuery(['teach', 'course', props.courseId, 'every-set'], signal => questionsApi.sets(props.courseId, signal))
const choices = computed(() => sets.value && [
  ...already.filter(set => !sets.value!.some(({ id: other, examOnly }) => other === set.id && !examOnly)),
  ...sets.value.filter(({ examOnly }) => !examOnly).map(({ id: own, title }) => ({ id: own, title })),
])
const isLinked = (set: string) => linked.value.some(({ id: own }) => own === set)
/** Kept in the order they are offered, whatever order they are pressed in. */
function choose(set: string, on: boolean) {
  linked.value = choices.value!.filter(({ id: own }) => own === set ? on : isLinked(own))
}
</script>

<template>
  <div>
    <ReadState v-slot="{ value }" :value="choices" :message="message" :busy="busy" @retry="retry">
      <ul v-if="value.length" class="max-h-72 divide-y overflow-y-auto rounded-xl border" :aria-label="i18n.t('materialLinkedBanks')">
        <li v-for="set in value" :key="set.id">
          <label :for="`${id}-${set.id}`" class="flex min-h-11 cursor-pointer items-center gap-3 px-4 py-2 text-sm hover:bg-accent/50">
            <Checkbox :id="`${id}-${set.id}`" :model-value="isLinked(set.id)" @update:model-value="on => choose(set.id, on === true)" /><ContentName class="min-w-0 wrap-anywhere">{{ set.title }}</ContentName>
          </label>
        </li>
      </ul>
      <p v-else class="text-sm text-muted-foreground">{{ i18n.t('teachNoSets') }}</p>
    </ReadState>
  </div>
</template>
