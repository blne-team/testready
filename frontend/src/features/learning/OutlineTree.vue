<script setup lang="ts">
import { ref } from 'vue'
import { ChevronRight, CircleCheck, Circle } from '@lucide/vue'
import { findLocale } from '@testready/shared'
import { Badge } from '@/ui/components/badge'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/ui/components/collapsible'
import { useI18nStore } from '@/i18n/store'
import { outlineLessons, type OutlineTopic } from './outline'
import { lessonRoute, spaceRoute } from './routes'

/**
 * A course's lessons and topics in reading order. Topics fold open; the one holding the current lesson starts open.
 * Items in another language than the reader's carry a language badge.
 */
const props = defineProps<{ topic: OutlineTopic; currentLesson?: string; depth?: number }>()
const emit = defineEmits<{ navigate: [] }>()
const i18n = useI18nStore()
const contains = (topic: OutlineTopic) => !!props.currentLesson && outlineLessons(topic).some(lesson => lesson.id === props.currentLesson)
const open = ref(Object.fromEntries(props.topic.topics.map((topic, index) =>
  [topic.space.id, contains(topic) || (!props.currentLesson && index === 0 && !props.depth)])))
const language = (locale: string) => locale !== i18n.locale ? findLocale(locale)?.nativeName : undefined
</script>

<template>
  <ul class="grid gap-0.5">
    <li v-for="lesson in topic.lessons" :key="lesson.id">
      <RouterLink :to="lessonRoute(lesson.id)" :aria-current="lesson.id === currentLesson ? 'page' : undefined"
        class="flex min-h-9 items-start gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent aria-[current=page]:bg-secondary aria-[current=page]:font-medium aria-[current=page]:text-secondary-foreground"
        @click="emit('navigate')">
        <CircleCheck v-if="lesson.completed" class="mt-0.5 size-4 shrink-0 text-primary" :aria-label="i18n.t('lessonCompleted')" />
        <Circle v-else class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span class="min-w-0 flex-1 wrap-anywhere" :lang="lesson.locale" dir="auto">{{ lesson.title }}</span>
        <Badge v-if="language(lesson.locale)" variant="outline" class="shrink-0">{{ language(lesson.locale) }}</Badge>
      </RouterLink>
    </li>
    <li v-for="child in topic.topics" :key="child.space.id">
      <Collapsible v-model:open="open[child.space.id]">
        <div class="flex items-center gap-1">
          <CollapsibleTrigger as-child>
            <button type="button" class="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent"
              :aria-label="child.space.title">
              <ChevronRight class="size-4 transition-transform rtl:rotate-180" :class="{ 'rotate-90! rtl:rotate-90!': open[child.space.id] }" aria-hidden="true" />
            </button>
          </CollapsibleTrigger>
          <RouterLink :to="spaceRoute(child.space.id)" class="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-1.5 text-sm font-medium hover:underline"
            @click="emit('navigate')">
            <span class="min-w-0 flex-1 wrap-anywhere" :lang="child.space.locale" dir="auto">{{ child.space.title }}</span>
            <Badge v-if="language(child.space.locale)" variant="outline" class="shrink-0">{{ language(child.space.locale) }}</Badge>
            <span class="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">{{ child.completed }}/{{ child.total }}</span>
          </RouterLink>
        </div>
        <CollapsibleContent class="ps-5">
          <OutlineTree :topic="child" :current-lesson="currentLesson" :depth="(depth ?? 0) + 1" @navigate="emit('navigate')" />
        </CollapsibleContent>
      </Collapsible>
    </li>
  </ul>
</template>
