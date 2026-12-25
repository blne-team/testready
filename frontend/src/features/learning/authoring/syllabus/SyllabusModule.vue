<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronDown } from '@lucide/vue'
import type { AuthoredLecture, AuthoredModule, LearningWorkspace } from '@testready/shared'
import ChangedBy from '@/app/content/ChangedBy.vue'
import StateBadge from '@/app/content/StateBadge.vue'
import { useI18nStore } from '@/i18n/store'
import ContentName from '@/ui/text/ContentName.vue'
import { Button } from '@/ui/components/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/ui/components/collapsible'
import SyllabusActions from './SyllabusActions.vue'

/** A module of a syllabus, which opens and closes so that a long syllabus can still be put in order. Its lectures come in the slot. */
const props = defineProps<{ module: AuthoredModule & { lectures: AuthoredLecture[] }; can: LearningWorkspace['can']; owned: boolean; first: boolean; last: boolean; startOpen: boolean }>()
const emit = defineEmits<{ step: [by: -1 | 1]; edit: []; publish: []; withdraw: []; remove: [] }>()
defineSlots<{ default: () => unknown }>()
const i18n = useI18nStore()
const open = ref(props.startOpen)
const live = computed(() => props.module.publishedRevision !== null)
const count = computed(() => {
  const { length } = props.module.lectures
  return props.owned || !length ? i18n.t('weekLectures', { n: i18n.n(length) }, length)
    : i18n.t('teachLive', { done: i18n.n(props.module.lectures.filter(({ publishedRevision }) => publishedRevision !== null).length), n: i18n.n(length) })
})
</script>

<template>
  <Collapsible v-model:open="open" as="div" class="overflow-hidden rounded-xl border bg-background">
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2 bg-muted/50 py-2 ps-2 pe-4">
      <div class="grid min-w-0 flex-1 basis-64">
        <h3 class="min-w-0">
          <CollapsibleTrigger as-child>
            <Button type="button" variant="ghost" class="group h-auto min-h-11 w-full justify-start gap-2 px-2 text-start text-base font-semibold whitespace-normal">
              <ChevronDown class="text-muted-foreground transition-transform duration-200 group-data-[state=closed]:-rotate-90 rtl:group-data-[state=closed]:rotate-90" aria-hidden="true" />
              <ContentName class="wrap-anywhere">{{ module.title }}</ContentName>
            </Button>
          </CollapsibleTrigger>
        </h3>
        <p class="flex flex-wrap items-center gap-x-3 gap-y-0.5 ps-8 text-sm text-muted-foreground">
          <span>{{ count }}</span>
          <ChangedBy v-if="module.changed" :changed="module.changed" />
        </p>
      </div>
      <span class="flex items-center gap-2 max-sm:w-full max-sm:justify-between max-sm:ps-8">
        <StateBadge v-if="!owned" :state="module.state" />
        <SyllabusActions :id="module.id" :title="module.title" :first="first" :last="last" :can-edit="can.edit" :can-publish="can.publish && !owned" :state="module.state" :live="live" :removable="module.removable"
          edit-label="learningEditModule" remove-label="learningDeleteModule" @step="emit('step', $event)" @edit="emit('edit')" @publish="emit('publish')" @withdraw="emit('withdraw')" @remove="emit('remove')" />
      </span>
    </div>
    <CollapsibleContent class="border-t">
      <p v-if="module.description" class="max-w-prose px-4 pt-3 text-sm wrap-anywhere text-muted-foreground"><ContentName>{{ module.description }}</ContentName></p>
      <slot />
    </CollapsibleContent>
  </Collapsible>
</template>
