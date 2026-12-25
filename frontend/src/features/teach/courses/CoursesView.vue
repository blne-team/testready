<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Plus, Sparkles } from '@lucide/vue'
import ChangedBy from '@/app/content/ChangedBy.vue'
import { preparedCourses } from '@/app/content/courses'
import { useList, useSave } from '@/app/requests/data'
import { useOrganization } from '@/app/access/organization'
import PagedRows from '@/app/requests/PagedRows.vue'
import StateBadge from '@/app/content/StateBadge.vue'
import { useAssistant } from '@/assistant/useAssistant'
import { useI18nStore } from '@/i18n/store'
import DialogContent from '@/ui/overlays/DialogContent.vue'
import { domainIcons as domain } from '@/ui/domainIcons'
import ListRow from '@/ui/lists/ListRow.vue'
import PageFrame from '@/ui/page/PageFrame.vue'
import RowList from '@/ui/lists/RowList.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import { Spinner } from '@/ui/components/spinner'
import { teachApi, type CourseAbout } from '../api'
import CourseFields from './CourseFields.vue'

/** The courses someone prepares, and starting another. */
const i18n = useI18nStore()
const router = useRouter()
const organization = useOrganization()
const assistant = useAssistant()
const courses = useList(preparedCourses)
const subjects = computed(() => courses.first.value?.subjects ?? [])

const fresh = (): CourseAbout => ({ title: '', summary: '', subjectId: null })
const making = ref(false)
const about = ref(fresh())
const { busy, message, save, clear } = useSave((course: CourseAbout, signal) => teachApi.create(course, signal), {
  async onSaved({ collection }) {
    making.value = false
    await router.push({ name: 'teach-course', params: { courseId: collection.id } })
  },
})
</script>

<template>
  <PageFrame :title="i18n.t('teachCourses')" :description="i18n.t('teachIntro')">
    <template #actions>
      <Dialog v-if="organization.may('content.write')" v-model:open="making" @update:open="shown => { if (shown) { about = fresh(); clear() } }">
        <DialogTrigger as-child><Button type="button"><Plus aria-hidden="true" />{{ i18n.t('teachNewCourse') }}</Button></DialogTrigger>
        <DialogContent>
          <form class="grid gap-5" @submit.prevent="about.title.trim() && save(about)">
            <DialogHeader><DialogTitle>{{ i18n.t('teachNewCourse') }}</DialogTitle><DialogDescription>{{ i18n.t('teachCourseIntro') }}</DialogDescription></DialogHeader>
            <CourseFields v-model="about" :subjects="subjects" :disabled="busy" />
            <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
            <DialogFooter><Button type="submit" :disabled="busy || !about.title.trim()"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('commonCreate') }}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </template>
    <PagedRows :list="courses" :empty="{ title: 'teachNone', detail: 'teachNoneDetail' }">
      <template #default="{ rows }">
        <RowList>
          <li v-for="course in rows" :key="course.id">
            <ListRow :to="{ name: 'teach-course', params: { courseId: course.id } }">
              <template #media><domain.collection class="size-5 shrink-0" aria-hidden="true" /></template>
              <bdi>{{ course.title }}</bdi>
              <template v-if="course.changed" #detail><ChangedBy :changed="course.changed" /></template>
              <template #end><StateBadge :state="course.state" /></template>
            </ListRow>
          </li>
        </RowList>
      </template>
      <template #empty><Button v-if="assistant.available" type="button" variant="outline" @click="assistant.open = true"><Sparkles aria-hidden="true" />{{ i18n.t('teachAskDraft') }}</Button></template>
    </PagedRows>
  </PageFrame>
</template>
