<script setup lang="ts">
import { computed, ref } from 'vue'
import { BookOpen, CirclePlay, House, LayoutDashboard, NotebookPen, Plus } from '@lucide/vue'
import type { LearningHome, PersonalSpace, PersonalSpaceSummary } from '@testready/shared'
import type { HostedRequestError } from '@/app/http'
import { useI18nStore } from '@/i18n/store'
import {
  SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarMenu, SidebarMenuBadge, SidebarMenuButton,
  SidebarMenuItem, SidebarMenuSkeleton, SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem,
} from '@/ui/components/sidebar'
import NewNotebookDialog from './NewNotebookDialog.vue'
import OutlineTree from './OutlineTree.vue'
import { courseOf, coursesOf, resumeLesson } from './outline'
import { boardRoute, lessonRoute, notebookRoute, spaceRoute } from './routes'

/**
 * Learning's navigation: where to pick up, the learner's courses (the current one open down to its lessons, with
 * completion ticks) and their notebooks (the open one listing its boards).
 */
const props = defineProps<{
  home?: LearningHome
  canReadGuided: boolean
  canUsePersonal: boolean
  /** The open lesson, or the open course or topic (for a lesson, its topic). */
  lessonId?: string
  spaceId?: string
  /** The open notebook with its boards, and the open board. */
  notebook?: PersonalSpace
  boardId?: string
}>()
const emit = defineEmits<{ created: [notebook: PersonalSpaceSummary]; denied: [error: HostedRequestError] }>()
const i18n = useI18nStore()
const creating = ref(false)

const courses = computed(() => props.home && props.canReadGuided ? coursesOf(props.home.collections) : [])
const resume = computed(() => props.home && props.canReadGuided ? resumeLesson(props.home, courses.value) : undefined)
const currentCourse = computed(() => props.home && props.spaceId ? courseOf(props.home.collections, props.spaceId) : undefined)
const onHome = computed(() => !props.lessonId && !props.spaceId && !props.notebook)
const coarse = 'pointer-coarse:h-11'
</script>

<template>
  <SidebarGroup>
    <SidebarGroupContent>
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton as-child :is-active="onHome" :tooltip="i18n.t('learningTitle')" :class="coarse">
            <RouterLink :to="{ name: 'learning' }" :aria-current="onHome ? 'page' : undefined">
              <House aria-hidden="true" /><span>{{ i18n.t('learningTitle') }}</span>
            </RouterLink>
          </SidebarMenuButton>
        </SidebarMenuItem>
        <SidebarMenuItem v-if="resume">
          <SidebarMenuButton as-child size="lg" :is-active="resume.lesson.id === lessonId"
            :tooltip="i18n.t('learningContinueNamed', { title: resume.lesson.title })">
            <RouterLink :to="lessonRoute(resume.lesson.id)">
              <CirclePlay aria-hidden="true" />
              <span class="grid min-w-0 leading-tight group-data-[collapsible=icon]:hidden">
                <span class="font-medium">{{ i18n.t('learningContinue') }}</span>
                <span class="truncate text-xs text-muted-foreground" v-bind="i18n.content">{{ resume.lesson.title }}</span>
              </span>
            </RouterLink>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarGroupContent>
  </SidebarGroup>

  <SidebarGroup v-if="canReadGuided">
    <SidebarGroupLabel>{{ i18n.t('learningCourses') }}</SidebarGroupLabel>
    <SidebarGroupContent>
      <SidebarMenu>
        <template v-if="!home">
          <SidebarMenuItem v-for="index in 3" :key="index"><SidebarMenuSkeleton show-icon /></SidebarMenuItem>
        </template>
        <SidebarMenuItem v-for="course in courses" :key="course.outline.space.id">
          <SidebarMenuButton as-child :is-active="course.outline.space.id === spaceId && !lessonId" :tooltip="course.outline.space.title" :class="coarse">
            <RouterLink :to="spaceRoute(course.outline.space.id)" :aria-current="course.outline.space.id === spaceId && !lessonId ? 'page' : undefined">
              <BookOpen aria-hidden="true" /><span v-bind="i18n.content">{{ course.outline.space.title }}</span>
            </RouterLink>
          </SidebarMenuButton>
          <SidebarMenuBadge class="tabular-nums pointer-coarse:top-3">{{ course.outline.completed }}/{{ course.outline.total }}</SidebarMenuBadge>
          <OutlineTree v-if="course.outline.space.id === currentCourse" :topic="course.outline" :current-lesson="lessonId"
            :current-space="lessonId ? undefined : spaceId" />
        </SidebarMenuItem>
        <SidebarMenuItem v-if="home && !courses.length">
          <p class="px-2 text-sm text-sidebar-foreground/70 group-data-[collapsible=icon]:hidden">{{ i18n.t('learningNoCourses') }}</p>
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarGroupContent>
  </SidebarGroup>

  <SidebarGroup v-if="canUsePersonal">
    <SidebarGroupLabel>{{ i18n.t('learningNotebooks') }}</SidebarGroupLabel>
    <SidebarGroupContent>
      <SidebarMenu>
        <SidebarMenuItem v-for="entry in home?.personalSpaces ?? []" :key="entry.id">
          <SidebarMenuButton as-child :is-active="entry.id === notebook?.id && !boardId" :tooltip="entry.title" :class="coarse">
            <RouterLink :to="notebookRoute(entry.id)" :aria-current="entry.id === notebook?.id && !boardId ? 'page' : undefined">
              <NotebookPen aria-hidden="true" /><span dir="auto">{{ entry.title }}</span>
            </RouterLink>
          </SidebarMenuButton>
          <SidebarMenuSub v-if="entry.id === notebook?.id && notebook.canvases.length">
            <SidebarMenuSubItem v-for="board in notebook.canvases" :key="board.id">
              <SidebarMenuSubButton as-child :is-active="board.id === boardId" class="pointer-coarse:h-11">
                <RouterLink :to="boardRoute(entry.id, board.id)" :aria-current="board.id === boardId ? 'page' : undefined">
                  <LayoutDashboard aria-hidden="true" /><span dir="auto">{{ board.title }}</span>
                </RouterLink>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
          </SidebarMenuSub>
        </SidebarMenuItem>
        <SidebarMenuItem>
          <SidebarMenuButton :tooltip="i18n.t('learningNewNotebook')" class="text-sidebar-foreground/70" :class="coarse" @click="creating = true">
            <Plus aria-hidden="true" /><span>{{ i18n.t('learningNewNotebook') }}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarGroupContent>
  </SidebarGroup>

  <NewNotebookDialog v-model:open="creating" @created="emit('created', $event)" @denied="emit('denied', $event)" />
</template>
