<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { FileText, Folder, FolderPlus } from '@lucide/vue'
import { findLocale, type LessonWorkspace } from '@testready/shared'
import { cn } from 'cn'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/ui/components/card'
import { Empty, EmptyDescription, EmptyHeader } from '@/ui/components/empty'
import PublicationBadge from './PublicationBadge.vue'

/** The collection's learning outline: spaces in order, nested topics, and each space's lessons beneath it. */
const props = defineProps<{ workspace: LessonWorkspace; selectedSpace: string; selectedLesson: string; canWrite: boolean }>()
const i18n = useI18nStore()
const route = useRoute()
/** Indentation by depth; deeper levels share the last step so long paths stay readable on phones. */
const indent = ['ps-2', 'ps-6', 'ps-10', 'ps-14'] as const

type Row = { kind: 'space' | 'lesson'; id: string; title: string; locale: string; depth: number; revision: number; publishedRevision: number | null; spaceId: string }
const rows = computed(() => {
  const bySpace = new Map<string | null, LessonWorkspace['spaces']>()
  for (const space of props.workspace.spaces) bySpace.set(space.parentId, [...bySpace.get(space.parentId) ?? [], space])
  const result: Row[] = []
  const visit = (parentId: string | null, depth: number) => {
    for (const space of [...bySpace.get(parentId) ?? []].sort((a, b) => a.position - b.position)) {
      result.push({ kind: 'space', id: space.id, title: space.title, locale: space.locale, depth, revision: space.revision, publishedRevision: space.publishedRevision, spaceId: space.id })
      visit(space.id, depth + 1)
      for (const lesson of props.workspace.lessons.filter(item => item.spaceId === space.id).sort((a, b) => a.position - b.position)) {
        result.push({ kind: 'lesson', id: lesson.id, title: lesson.title, locale: lesson.locale, depth: depth + 1, revision: lesson.revision,
          publishedRevision: lesson.publishedRevision, spaceId: space.id })
      }
    }
  }
  visit(null, 0)
  return result
})

const selected = (row: Row) => row.kind === 'lesson' ? row.id === props.selectedLesson : !props.selectedLesson && row.id === props.selectedSpace
const link = (row: Row) => ({ query: { ...route.query, space: row.spaceId, lesson: row.kind === 'lesson' ? row.id : undefined, parent: undefined } })
</script>

<template>
  <Card class="gap-4">
    <CardHeader>
      <CardTitle>{{ i18n.t('learningOutline') }}</CardTitle>
      <CardDescription>{{ i18n.t('learningOutlineHint') }}</CardDescription>
    </CardHeader>
    <CardContent class="grid gap-3 px-2">
      <Button v-if="canWrite" variant="outline" size="sm" class="mx-2 justify-self-start" as-child>
        <RouterLink :to="{ query: { ...route.query, space: 'new', lesson: undefined, parent: undefined } }">
          <FolderPlus aria-hidden="true" />{{ i18n.t('learningNewSpace') }}
        </RouterLink>
      </Button>
      <nav v-if="rows.length" :aria-label="i18n.t('learningOutline')">
        <ul class="grid gap-0.5">
          <li v-for="row in rows" :key="row.kind + row.id">
            <RouterLink :to="link(row)" :aria-current="selected(row) ? 'page' : undefined"
              :class="cn('flex min-h-10 items-center gap-2 rounded-md py-2 pe-2 text-sm outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50',
                indent[Math.min(row.depth, indent.length - 1)], selected(row) && 'bg-muted font-medium')">
              <component :is="row.kind === 'space' ? Folder : FileText" class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span class="min-w-0 flex-1 wrap-break-word"><bdi>{{ row.title }}</bdi>
                <span class="ms-1 text-xs text-muted-foreground">{{ findLocale(row.locale)?.code }}</span>
              </span>
              <PublicationBadge v-if="row.publishedRevision !== row.revision" :revision="row.revision" :published-revision="row.publishedRevision" />
            </RouterLink>
          </li>
        </ul>
      </nav>
      <Empty v-else class="py-6">
        <EmptyHeader>
          <EmptyDescription>{{ i18n.t(canWrite ? 'learningCreateFirstSpace' : 'learningOutlineEmptyManager') }}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </CardContent>
  </Card>
</template>
