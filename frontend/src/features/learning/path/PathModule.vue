<script setup lang="ts">
import { computed, reactive, ref, watchEffect } from 'vue'
import { ChevronDown } from '@lucide/vue'
import type { LectureAttempt } from '@testready/shared'
import { usePagedList } from '@/app/paging'
import { useI18nStore } from '@/i18n/store'
import { useLayoutBreakpoints } from '@/ui/breakpoints'
import ContentName from '@/ui/ContentName.vue'
import { Button } from '@/ui/components/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/ui/components/collapsible'
import type { learnerOutline } from '../outline'
import { studyApi } from '../studyApi'
import PathLecture from './PathLecture.vue'

/**
 * A module of the path, which opens and closes. The boards of its lectures are read a page at a time as they come near the
 * window, where the screen has room for them. A board that cannot be read stays blank: it is only a picture.
 */
const props = defineProps<{
  learningId: string
  module: { id: string; title: string; lectures: (ReturnType<typeof learnerOutline>['lectures'][number] & { number: number })[] }
  /** The lecture to study now, wherever it is. */
  here?: string
  checkpoints: ReadonlyMap<string, LectureAttempt>
  startOpen: boolean
}>()
const emit = defineEmits<{ paid: [] }>()
const i18n = useI18nStore()
const { boardWide } = useLayoutBreakpoints()
const open = ref(props.startOpen)
const done = computed(() => props.module.lectures.filter(lecture => lecture.completed).length)

const { rows, cursor, task, load, more } = usePagedList('items', (after, signal) => studyApi.pictures(props.learningId, props.module.id, after, signal), { idOf: picture => picture.lecture })
const pictures = computed(() => new Map(rows.value?.map(picture => [picture.lecture, picture])))
const near = reactive(new Set<string>())
watchEffect(() => {
  if (!boardWide.value || task.busy.value || task.message.value || ![...near].some(id => !pictures.value.has(id))) return
  if (!rows.value) void load()
  else if (cursor.value) void more()
})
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
          :checkpoint="checkpoints.get(lecture.id)" :picture="pictures.get(lecture.id)" :pictured="boardWide" @near="lecture.access === 'open' && near.add(lecture.id)" @paid="emit('paid')" />
      </ol>
    </CollapsibleContent>
  </Collapsible>
</template>
