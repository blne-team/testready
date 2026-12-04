<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { FileUp } from '@lucide/vue'
import { findLocale, personalLearningLimits, studyMaterialLimits, type LearningCollection, type PersonalSpace } from '@testready/shared'
import { HostedRequestError } from '@/app/http'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/components/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from '@/ui/components/native-select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/components/tabs'
import { Textarea } from '@/ui/components/textarea'
import { personalLearning } from './api'
import { spacePath } from './outline'

/**
 * Adds study material to a notebook: a file read in the browser, pasted text, or a course whose published materials and
 * practice sets the notebook then shares.
 */
const props = defineProps<{ space: PersonalSpace; catalog: LearningCollection[] }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ added: []; denied: [error: HostedRequestError] }>()
const i18n = useI18nStore()
const { busy, message, run } = useRequestTask(error => emit('denied', error))
const tab = ref<'upload' | 'paste' | 'course'>('upload')
const file = ref<File>()
const pasteTitle = ref('')
const pasted = ref('')
const course = ref('')
let pendingPaste: string | undefined
const full = computed(() => props.space.sources.length >= personalLearningLimits.materials)
const courses = computed(() => props.catalog.map(collection => ({
  id: collection.id, title: collection.title,
  spaces: collection.spaces.filter(space => !props.space.topicIds.includes(space.id)).map(space => ({
    id: space.id, lang: space.locale,
    label: [spacePath(collection, space.id).map(step => step.title).join(' › '), space.locale !== i18n.locale ? findLocale(space.locale)?.nativeName : '']
      .filter(Boolean).join(' · '),
  })),
})).filter(collection => collection.spaces.length))

watch(open, visible => {
  if (!visible) return
  message.value = null
  file.value = undefined
  course.value = ''
})

function chooseFile(event: Event) {
  const input = event.target as HTMLInputElement
  file.value = input.files?.[0]
  message.value = file.value && file.value.size > personalLearningLimits.uploadBytes ? 'workspaceFileLarge' : null
}

async function store(id: string, title: string, sections: { locator: string; text: string }[], signal: AbortSignal) {
  if (!sections.length) {
    message.value = 'workspaceFileUnreadable'
    return false
  }
  if (sections.length > studyMaterialLimits.sections || sections.reduce((sum, section) => sum + section.text.length, 0) > studyMaterialLimits.text) {
    message.value = 'materialTooLong'
    return false
  }
  try {
    await personalLearning.addSource(props.space.id, id, title, sections, signal)
  } catch (error) {
    if (error instanceof HostedRequestError && error.status === 409) {
      message.value = 'personalSourceLimit'
      return false
    }
    throw error
  }
  return true
}

function finish() {
  open.value = false
  emit('added')
}

function upload() {
  const chosen = file.value
  if (!chosen || chosen.size > personalLearningLimits.uploadBytes) return
  void run(async signal => {
    let sections: { locator: string; text: string }[]
    try {
      if (/\.pdf$/i.test(chosen.name)) {
        const { extractPdfPages } = await import('@/ui/pdfText')
        sections = (await extractPdfPages(chosen, signal)).map(page => ({ locator: i18n.t('materialPage', { n: page.number }), text: page.text.trim() }))
      } else {
        const { parseBrowserFile } = await import('@/ui/documentText')
        sections = [{ locator: '', text: (await parseBrowserFile(chosen)).trim() }]
      }
    } catch {
      if (!signal.aborted) message.value = 'workspaceFileUnreadable'
      return
    }
    if (signal.aborted) return
    const title = (chosen.name.replace(/\.[^.]+$/, '').trim() || chosen.name).slice(0, studyMaterialLimits.title)
    if (await store(crypto.randomUUID(), title, sections.filter(section => section.text), signal)) finish()
  }, undefined, 'personalSourceError')
}

function paste() {
  const title = pasteTitle.value.trim()
  const text = pasted.value.trim()
  if (!title || !text) return
  pendingPaste ??= crypto.randomUUID()
  const id = pendingPaste
  void run(async signal => {
    if (!await store(id, title, [{ locator: '', text }], signal)) return
    pasteTitle.value = ''
    pasted.value = ''
    pendingPaste = undefined
    finish()
  }, undefined, 'personalSourceError')
}

function link() {
  const id = course.value
  if (!id) return
  void run(async signal => {
    try {
      await personalLearning.linkTopic(props.space.id, id, true, signal)
    } catch (error) {
      if (error instanceof HostedRequestError && error.status === 409) {
        message.value = 'personalTopicLimit'
        return
      }
      throw error
    }
    finish()
  }, undefined, 'personalTopicError')
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>{{ i18n.t('notebookAddMaterial') }}</DialogTitle>
        <DialogDescription>{{ i18n.t('notebookAddMaterialHint') }}</DialogDescription>
      </DialogHeader>
      <Tabs v-model="tab" class="min-w-0">
        <TabsList class="w-full">
          <TabsTrigger value="upload">{{ i18n.t('personalUpload') }}</TabsTrigger>
          <TabsTrigger value="paste">{{ i18n.t('personalPaste') }}</TabsTrigger>
          <TabsTrigger value="course">{{ i18n.t('notebookLinkCourse') }}</TabsTrigger>
        </TabsList>
        <TabsContent value="upload">
          <form class="grid gap-4 pt-2" @submit.prevent="upload">
            <Field>
              <FieldLabel for="notebook-material-file">{{ i18n.t('notebookFile') }}</FieldLabel>
              <Input id="notebook-material-file" type="file" accept=".pdf,.txt,.md,.csv,.html,.htm,.docx,.pptx,.xlsx,.xls,.ods,.odt,.epub"
                :disabled="busy || full" @change="chooseFile" />
              <FieldDescription>{{ i18n.t('notebookFileHint') }}</FieldDescription>
            </Field>
            <DialogFooter>
              <Button type="submit" :disabled="busy || full || !file || file.size > personalLearningLimits.uploadBytes">
                <FileUp aria-hidden="true" />{{ i18n.t('personalAddSource') }}
              </Button>
            </DialogFooter>
          </form>
        </TabsContent>
        <TabsContent value="paste">
          <form class="grid gap-4 pt-2" @submit.prevent="paste">
            <FieldGroup>
              <Field>
                <FieldLabel for="notebook-material-title">{{ i18n.t('materialTitle') }}</FieldLabel>
                <Input id="notebook-material-title" v-model="pasteTitle" dir="auto" required :maxlength="studyMaterialLimits.title" :disabled="busy || full" />
              </Field>
              <Field>
                <FieldLabel for="notebook-material-text">{{ i18n.t('personalSourceText') }}</FieldLabel>
                <Textarea id="notebook-material-text" v-model="pasted" rows="6" dir="auto" required class="max-h-64" :maxlength="studyMaterialLimits.text" :disabled="busy || full" />
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button type="submit" :disabled="busy || full || !pasted.trim() || !pasteTitle.trim()">{{ i18n.t('personalAddSource') }}</Button>
            </DialogFooter>
          </form>
        </TabsContent>
        <TabsContent value="course">
          <form class="grid gap-4 pt-2" @submit.prevent="link">
            <Field>
              <FieldLabel for="notebook-course">{{ i18n.t('notebookCourse') }}</FieldLabel>
              <NativeSelect id="notebook-course" v-model="course" class="w-full" :disabled="busy || !courses.length">
                <NativeSelectOption value="">{{ i18n.t('personalChooseTopic') }}</NativeSelectOption>
                <NativeSelectOptGroup v-for="collection in courses" :key="collection.id" :label="collection.title">
                  <NativeSelectOption v-for="space in collection.spaces" :key="space.id" :value="space.id" :lang="space.lang">{{ space.label }}</NativeSelectOption>
                </NativeSelectOptGroup>
              </NativeSelect>
              <FieldDescription>{{ i18n.t(courses.length ? 'notebookLinkCourseHint' : 'personalTopicsEmpty') }}</FieldDescription>
            </Field>
            <DialogFooter>
              <Button type="submit" :disabled="busy || !course">{{ i18n.t('personalLinkTopic') }}</Button>
            </DialogFooter>
          </form>
        </TabsContent>
      </Tabs>
      <WorkspaceNotice v-if="full && tab !== 'course'" :text="i18n.t('personalSourceLimit')" />
      <WorkspaceNotice v-if="message" :text="i18n.t(message)" tone="error" />
    </DialogContent>
  </Dialog>
</template>
