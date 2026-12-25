<script setup lang="ts">
import { onMounted, ref, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Plus, Sparkles } from '@lucide/vue'
import type { ManagedCollection, Subject } from '@testready/shared'
import ChangedBy from '@/app/ChangedBy.vue'
import { useOrganization } from '@/app/organization'
import PagedRows from '@/app/PagedRows.vue'
import { usePagedList } from '@/app/paging'
import { useSave } from '@/app/queries'
import StateBadge from '@/app/StateBadge.vue'
import { useAssistant } from '@/assistant/useAssistant'
import { useI18nStore } from '@/i18n/store'
import DialogContent from '@/ui/DialogContent.vue'
import { domainIcons as domain } from '@/ui/domainIcons'
import ListRow from '@/ui/ListRow.vue'
import PageFrame from '@/ui/PageFrame.vue'
import RowList from '@/ui/RowList.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import { Spinner } from '@/ui/components/spinner'
import { teachApi, type CourseAbout } from './api'
import CourseFields from './CourseFields.vue'

/** The courses someone prepares, and starting another. */
const i18n = useI18nStore()
const router = useRouter()
const organization = useOrganization()
const assistant = useAssistant()
const subjects = shallowRef<Subject[]>([])
const courses = usePagedList<'items', ManagedCollection>('items', async (cursor, signal) => {
  const page = await teachApi.courses(cursor, signal)
  if (!signal.aborted) subjects.value = page.subjects
  return page
})
onMounted(courses.load)
watch(() => assistant.lastChange, change => { if (change?.item?.kind === 'course') void courses.load() })

const fresh = (): CourseAbout => ({ title: '', summary: '', subjectId: null })
const making = ref(false)
const about = ref(fresh())
const { busy, message, save, clear } = useSave((course: CourseAbout, signal) => teachApi.create(course, signal), {
  onSaved({ collection }) {
    making.value = false
    void router.push({ name: 'teach-course', params: { courseId: collection.id } })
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
