<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowLeft, FolderTree } from '@lucide/vue'
import { cn } from 'cn'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { Skeleton } from '@/ui/components/skeleton'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import LearningOutline from './LearningOutline.vue'
import LearningSpaceEditor from './LearningSpaceEditor.vue'
import LessonEditor from './LessonEditor.vue'
import type { useLessonWorkspace } from './useLessonWorkspace'
import { useManagerRoute } from './useManagerRoute'

/**
 * Guided learning in a collection: the outline beside the space or lesson selected in the URL (`space`, `lesson`; `new`
 * creates one, under `parent` for a topic). Phones show one pane at a time.
 */
const props = defineProps<{ collectionId: string; lessons: ReturnType<typeof useLessonWorkspace>; canWrite: boolean; canPublish: boolean }>()
const emit = defineEmits<{ denied: []; published: [] }>()
const i18n = useI18nStore()
const { param, open } = useManagerRoute()
const space = param('space')
const lesson = param('lesson')
const parent = param('parent')
const { workspace, busy, message } = props.lessons
/** Records created in this view keep their editor mounted when the URL changes from `new` to the saved id. */
const created = ref<string[]>([])
const editing = computed(() => !!lesson.value || !!space.value)
const editorKey = (id: string) => created.value.includes(id) ? 'new' : id

function reload() {
  return props.lessons.run(props.lessons.refresh, undefined, 'learningLoadError')
}

function saved(previous: string, id: string) {
  if (previous === 'new') created.value = [...created.value, id]
  void reload()
}

function spaceChanged() {
  void reload()
  emit('published')
}
</script>

<template>
  <WorkspaceNotice v-if="!workspace && message" tone="error" :text="i18n.t(message)">
    <Button variant="outline" size="sm" type="button" :disabled="busy" @click="reload">{{ i18n.t('savedRetry') }}</Button>
  </WorkspaceNotice>
  <div v-else-if="!workspace" class="grid gap-4 lg:grid-cols-[minmax(16rem,22rem)_minmax(0,1fr)]" role="status" :aria-label="i18n.t('managerLoading')">
    <Skeleton class="h-80 w-full" />
    <Skeleton class="h-80 w-full max-lg:hidden" />
  </div>
  <div v-else class="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(16rem,22rem)_minmax(0,1fr)]">
    <div :class="cn('min-w-0 lg:sticky lg:top-[calc(var(--site-header-height)+4rem)]', editing && 'max-lg:hidden')">
      <LearningOutline :workspace="workspace" :selected-space="space" :selected-lesson="lesson" :can-write="canWrite" />
    </div>
    <div :class="cn('grid min-w-0 gap-3', !editing && 'max-lg:hidden')">
      <Button v-if="editing" variant="ghost" size="sm" type="button" class="-ms-2 justify-self-start lg:hidden"
        @click="open({ space: undefined, lesson: undefined, parent: undefined })">
        <ArrowLeft class="rtl:rotate-180" aria-hidden="true" />{{ i18n.t('learningOutline') }}
      </Button>
      <LessonEditor v-if="lesson && (lesson !== 'new' || (canWrite && workspace.spaces.some(item => item.id === space)))" :key="'lesson-' + editorKey(lesson)"
        :workspace="workspace" :collection-id="collectionId" :lesson-id="lesson" :space-id="space" :can-write="canWrite" :can-publish="canPublish"
        @saved="id => saved(lesson, id)" @denied="emit('denied')" />
      <LearningSpaceEditor v-else-if="space && (space !== 'new' || canWrite)" :key="'space-' + editorKey(space)" :workspace="workspace"
        :collection-id="collectionId" :space-id="space" :parent-id="parent" :can-write="canWrite" :can-publish="canPublish"
        @saved="id => saved(space, id)" @published="spaceChanged" @denied="emit('denied')" />
      <Empty v-else class="border max-lg:hidden">
        <EmptyHeader>
          <EmptyMedia variant="icon"><FolderTree aria-hidden="true" /></EmptyMedia>
          <EmptyTitle>{{ i18n.t('learningPickItem') }}</EmptyTitle>
          <EmptyDescription>{{ i18n.t('learningPickItemHint') }}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </div>
  </div>
</template>
