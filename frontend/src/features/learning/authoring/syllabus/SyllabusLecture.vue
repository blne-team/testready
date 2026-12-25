<script setup lang="ts">
import { computed } from 'vue'
import { FolderInput } from '@lucide/vue'
import type { AuthoredLecture, AuthoredModule, LearningWorkspace } from '@testready/shared'
import ChangedBy from '@/app/content/ChangedBy.vue'
import StateBadge from '@/app/content/StateBadge.vue'
import { useI18nStore } from '@/i18n/store'
import { useLayoutBreakpoints } from '@/ui/breakpoints'
import ContentName from '@/ui/text/ContentName.vue'
import ListRow from '@/ui/lists/ListRow.vue'
import { DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from '@/ui/components/dropdown-menu'
import LectureBoard from '../../lectures/LectureBoard.vue'
import SyllabusActions from './SyllabusActions.vue'

/** A lecture in its module: its board, how far its lesson is, where it stands with learners, and who changed it last. */
const props = defineProps<{ lecture: AuthoredLecture; modules: readonly AuthoredModule[]; can: LearningWorkspace['can']; owned: boolean; first: boolean; last: boolean }>()
const emit = defineEmits<{ step: [by: -1 | 1]; move: [module: string]; rename: []; publish: []; withdraw: []; remove: [] }>()
const i18n = useI18nStore()
const { boardWide } = useLayoutBreakpoints()
const live = computed(() => props.lecture.publishedRevision !== null)
const others = computed(() => props.modules.filter(({ id }) => id !== props.lecture.moduleId))
</script>

<template>
  <ListRow>
    <template v-if="boardWide" #media><LectureBoard class="w-24 shrink-0" :lecture="live ? lecture.id : null" /></template>
    <RouterLink class="rounded-sm underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none pointer-coarse:inline-block pointer-coarse:py-2" :to="{ name: 'teach-lecture', params: { lectureId: lecture.id } }"><ContentName>{{ lecture.title }}</ContentName></RouterLink>
    <template #detail>
      <span class="flex flex-wrap items-center gap-x-3 gap-y-0.5">
        <span :class="!lecture.pages && 'text-foreground'">{{ lecture.pages ? i18n.t('lecturePages', { n: i18n.n(lecture.pages) }, lecture.pages) : i18n.t('lessonEmptyTitle') }}</span>
        <span v-if="lecture.announced && !live">{{ i18n.t('lectureComingSoon') }}</span>
        <ChangedBy v-if="lecture.changed" :changed="lecture.changed" />
      </span>
    </template>
    <template #end>
      <span class="flex items-center gap-2 max-sm:w-full max-sm:justify-between">
        <StateBadge v-if="!owned" :state="lecture.state" />
        <SyllabusActions :id="lecture.id" :title="lecture.title" :first="first" :last="last" :can-edit="can.edit" :can-publish="can.publish && !owned" :state="lecture.state" :live="live" :removable="lecture.removable" :empty="!lecture.pages"
          edit-label="learningRenameLecture" remove-label="learningDeleteLecture" @step="emit('step', $event)" @edit="emit('rename')" @publish="emit('publish')" @withdraw="emit('withdraw')" @remove="emit('remove')">
          <DropdownMenuSub v-if="others.length">
            <DropdownMenuSubTrigger><FolderInput aria-hidden="true" />{{ i18n.t('syllabusMoveTo') }}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent class="max-h-80 max-w-64 overflow-y-auto [&_[role=menuitem]]:pointer-coarse:min-h-11">
              <DropdownMenuItem v-for="module in others" :key="module.id" @select="emit('move', module.id)"><ContentName class="wrap-anywhere">{{ module.title }}</ContentName></DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </SyllabusActions>
      </span>
    </template>
  </ListRow>
</template>
