<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronDown } from '@lucide/vue'
import type { LectureAttempt } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { useLayoutBreakpoints } from '@/ui/breakpoints'
import ContentName from '@/ui/text/ContentName.vue'
import { Button } from '@/ui/components/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/ui/components/collapsible'
import type { learnerOutline } from '../overview/outline'
import PathLecture from './PathLecture.vue'

/**
 * A module of the path, which opens and closes. Its lectures show their boards where the screen has room for them.
 */
const props = defineProps<{
  learningId: string
  module: { id: string; title: string; lectures: (ReturnType<typeof learnerOutline>['lectures'][number] & { number: number })[] }
  /** The lecture to study now, wherever it is. */
  here?: string
  checkpoints: ReadonlyMap<string, LectureAttempt>
  startOpen: boolean
}>()
const emit = defineEmits<{ locked: [lecture: string] }>()
const i18n = useI18nStore()
const { boardWide } = useLayoutBreakpoints()
const open = ref(props.startOpen)
const done = computed(() => props.module.lectures.filter(lecture => lecture.completed).length)
</script>

<template>
  <Collapsible v-model:open="open" as="section">
    <div class="flex items-center gap-3">
      <h3 class="min-w-0 flex-1">
        <CollapsibleTrigger as-child>
          <Button variant="ghost" class="group h-auto min-h-11 w-full justify-start gap-3 px-2 text-start text-base font-semibold whitespace-normal">
            <ChevronDown class="text-muted-foreground transition-transform duration-200 group-data-[state=closed]:-rotate-90 rtl:group-data-[state=closed]:rotate-90" aria-hidden="true" />
            <ContentName class="wrap-anywhere">{{ module.title }}</ContentName>
          </Button>
        </CollapsibleTrigger>
      </h3>
      <span class="shrink-0 text-sm text-muted-foreground tabular-nums">{{ i18n.n(done) }}/{{ i18n.n(module.lectures.length) }}</span>
    </div>
    <CollapsibleContent>
      <ol>
        <PathLecture v-for="(lecture, index) in module.lectures" :key="lecture.id" :lecture="lecture" :number="lecture.number" :here="lecture.id === here" :first="index === 0" :last="index === module.lectures.length - 1"
          :checkpoint="checkpoints.get(lecture.id)" :pictured="boardWide" @locked="emit('locked', $event)" />
      </ol>
    </CollapsibleContent>
  </Collapsible>
</template>
