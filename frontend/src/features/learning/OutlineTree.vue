<script setup lang="ts">
import { ref } from 'vue'
import { ChevronRight, Circle, CircleCheck } from '@lucide/vue'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/ui/components/collapsible'
import { SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem } from '@/ui/components/sidebar'
import { useI18nStore } from '@/i18n/store'
import { outlineLessons, type OutlineTopic } from './outline'
import { lessonRoute, spaceRoute } from './routes'

/**
 * A course's lessons and topics in reading order, in the Learning sidebar. Each lesson shows whether the learner has
 * completed it. Topics fold open; those on the way to the current lesson or topic start open.
 */
const props = defineProps<{ topic: OutlineTopic; currentLesson?: string; currentSpace?: string }>()
const i18n = useI18nStore()
const holdsCurrent = (topic: OutlineTopic): boolean => topic.space.id === props.currentSpace ||
  outlineLessons(topic).some(lesson => lesson.id === props.currentLesson) || topic.topics.some(holdsCurrent)
const open = ref(Object.fromEntries(props.topic.topics.map(topic => [topic.space.id, holdsCurrent(topic)])))
</script>

<template>
  <SidebarMenuSub>
    <SidebarMenuSubItem v-for="lesson in topic.lessons" :key="lesson.id">
      <SidebarMenuSubButton as-child :is-active="lesson.id === currentLesson" class="h-auto min-h-7 py-1 pointer-coarse:min-h-11">
        <RouterLink :to="lessonRoute(lesson.id)" :aria-current="lesson.id === currentLesson ? 'page' : undefined">
          <CircleCheck v-if="lesson.completed" :aria-label="i18n.t('lessonCompleted')" />
          <Circle v-else aria-hidden="true" />
          <div class="line-clamp-2 min-w-0 flex-1 wrap-anywhere" v-bind="i18n.content">{{ lesson.title }}</div>
        </RouterLink>
      </SidebarMenuSubButton>
    </SidebarMenuSubItem>
    <SidebarMenuSubItem v-for="child in topic.topics" :key="child.space.id">
      <Collapsible v-model:open="open[child.space.id]">
        <div class="flex items-center gap-0.5">
          <CollapsibleTrigger as-child>
            <button type="button" class="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-sidebar-accent pointer-coarse:size-11"
              :aria-label="child.space.title">
              <ChevronRight class="size-4 transition-transform rtl:rotate-180" :class="{ 'rotate-90! rtl:rotate-90!': open[child.space.id] }" aria-hidden="true" />
            </button>
          </CollapsibleTrigger>
          <SidebarMenuSubButton as-child :is-active="child.space.id === currentSpace" class="h-auto min-h-7 flex-1 py-1 font-medium pointer-coarse:min-h-11">
            <RouterLink :to="spaceRoute(child.space.id)" :aria-current="child.space.id === currentSpace ? 'page' : undefined">
              <div class="line-clamp-2 min-w-0 flex-1 wrap-anywhere" v-bind="i18n.content">{{ child.space.title }}</div>
              <div class="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">{{ child.completed }}/{{ child.total }}</div>
            </RouterLink>
          </SidebarMenuSubButton>
        </div>
        <CollapsibleContent>
          <OutlineTree :topic="child" :current-lesson="currentLesson" :current-space="currentSpace" />
        </CollapsibleContent>
      </Collapsible>
    </SidebarMenuSubItem>
  </SidebarMenuSub>
</template>
