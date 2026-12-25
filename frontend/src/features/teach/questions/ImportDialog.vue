<script lang="ts">
import type { Question } from '@testready/shared'

/** A file's questions, their images stored, and whether the file keeps them for exams. */
export interface ImportedQuestions { examOnly: boolean; questions: Question[] }
</script>

<script setup lang="ts">
import { computed, ref, shallowRef, useId } from 'vue'
import { Upload } from '@lucide/vue'
import { newId, practiceSetFileSchema, practiceSetImportLimits } from '@testready/shared'
import { prepareStoredImage } from '@/app/content/storedImages'
import { useRequestTask } from '@/app/requests/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import DialogContent from '@/ui/overlays/DialogContent.vue'
import FilePicker from '@/ui/controls/FilePicker.vue'
import ProgressBar from '@/ui/notices/ProgressBar.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import { Spinner } from '@/ui/components/spinner'
import { questionsApi } from './api'
import { importProblems } from './importIssues'

/** An image of the file to store before a draft names it: its id, its question's number and its data URL. */
interface ImportImage { id: string; number: number; data: string }

/**
 * Reads a practice set file into the set's draft. The browser checks the file with the schema the Worker uses and stores each
 * image as every stored image is prepared; the questions are then the editor's, which saves them. Trying again stores only the
 * images that are missing. `fresh` is a set without questions, which takes over that the file is for exams only.
 */
const props = defineProps<{ courseId: string; examOnly: boolean; fresh: boolean; disabled?: boolean }>()
const emit = defineEmits<{ imported: [file: ImportedQuestions] }>()
const i18n = useI18nStore()
const id = useId()
const { busy, message, run } = useRequestTask()
const open = ref(false)
const filename = ref('')
const issues = ref<string[]>([])
const plan = shallowRef<ImportedQuestions & { title: string; images: ImportImage[] }>()
/** The images stored so far, by id. */
const stored = ref(new Set<string>())
const failedQuestion = ref<number>()

const { uploadConcurrency, shownIssues } = practiceSetImportLimits
const example = JSON.stringify({
  title: 'Circuit fundamentals',
  questions: [{
    item: {
      prompt: 'Which unit measures resistance?',
      interaction: { kind: 'choice', options: [{ text: 'Ohm', correct: true }, { text: 'Volt', feedback: 'The volt measures potential difference.' }] },
      explanation: 'Resistance is measured in ohms.',
    },
  }],
}, null, 2)
const progress = computed(() => i18n.t('practiceSetImportProgress', { uploaded: stored.value.size }, plan.value?.images.length ?? 0))

function clearFile() {
  filename.value = ''
  plan.value = undefined
  issues.value = []
  message.value = null
  stored.value = new Set()
  failedQuestion.value = undefined
}

function setOpen(value: boolean) {
  if (busy.value) return
  open.value = value
  if (!value) clearFile()
}

/** The bytes of a base64 image data URL, which the schema has checked. */
function imageBlob(data: string) {
  const [header, encoded] = data.split(',') as [string, string]
  return new Blob([Uint8Array.from(atob(encoded), character => character.charCodeAt(0))], { type: header.slice('data:'.length, header.indexOf(';')) })
}

async function readFile(file: File) {
  clearFile()
  filename.value = file.name
  let json: unknown
  try {
    json = JSON.parse(await file.text())
  } catch {
    issues.value = [i18n.t('practiceSetImportInvalidJson')]
    return
  }
  const parsed = practiceSetFileSchema.safeParse(json)
  if (!parsed.success) {
    const problems = importProblems(json, parsed.error.issues, i18n)
    const more = problems.length - shownIssues
    issues.value = [...problems.slice(0, shownIssues), ...more > 0 ? [i18n.t('practiceSetImportMoreIssues', more)] : []]
    return
  }
  const images: ImportImage[] = []
  const questions = parsed.data.questions.map(({ item, image }, index): Question => {
    if (!image) return { id: newId(), item }
    const imageId = newId()
    images.push({ id: imageId, number: index + 1, data: image.data })
    return { id: newId(), item, image: { id: imageId, description: image.description } }
  })
  plan.value = { title: parsed.data.title, examOnly: parsed.data.examOnly, questions, images }
}

/** Stores the images not yet stored, a few at a time; the first failure names its question and stops the rest. */
async function storeImages(images: ImportImage[], signal: AbortSignal) {
  const pending = images.filter(image => !stored.value.has(image.id))
  let failure: { error: unknown; number: number } | undefined
  async function next() {
    for (let image = pending.shift(); image && !failure && !signal.aborted; image = pending.shift()) {
      try {
        const { blob } = await prepareStoredImage(imageBlob(image.data))
        await questionsApi.storeImage(props.courseId, image.id, blob, signal)
        stored.value = new Set(stored.value).add(image.id)
      } catch (error) {
        failure ??= { error, number: image.number }
      }
    }
  }
  await Promise.all(Array.from({ length: uploadConcurrency }, next))
  if (failure) {
    failedQuestion.value = failure.number
    throw failure.error
  }
}

function add() {
  const current = plan.value
  if (!current) return
  return run(async signal => {
    failedQuestion.value = undefined
    await storeImages(current.images, signal)
    if (signal.aborted) return
    open.value = false
    clearFile()
    emit('imported', { examOnly: current.examOnly, questions: current.questions })
  }, 'practiceImageUploadFailed')
}
</script>

<template>
  <Dialog :open="open" @update:open="setOpen">
    <DialogTrigger as-child>
      <Button variant="outline" type="button" class="pointer-coarse:h-11" :disabled="disabled"><Upload aria-hidden="true" />{{ i18n.t('practiceSetImport') }}</Button>
    </DialogTrigger>
    <DialogContent :show-close-button="false" class="max-h-[90dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{{ i18n.t('practiceSetImport') }}</DialogTitle>
        <DialogDescription>{{ i18n.t('practiceSetImportHint') }}</DialogDescription>
      </DialogHeader>
      <form class="grid min-w-0 gap-4" @submit.prevent="add">
        <div class="flex flex-wrap items-center gap-3">
          <FilePicker v-slot="{ open: choose }" accept=".json,application/json" @select="readFile">
            <Button variant="outline" type="button" class="pointer-coarse:h-11" :disabled="busy" :aria-describedby="filename ? id : undefined" @click="choose"><Upload aria-hidden="true" />{{ i18n.t('practiceSetImportFile') }}</Button>
          </FilePicker>
          <span v-if="filename" :id="id" class="min-w-0 text-sm wrap-anywhere text-muted-foreground" dir="auto">{{ filename }}</span>
        </div>

        <div v-if="plan" class="grid gap-1 rounded-lg border p-3" role="status">
          <p class="font-medium wrap-anywhere" v-bind="i18n.content">{{ plan.title }}</p>
          <Badge v-if="plan.examOnly" variant="secondary" class="justify-self-start">{{ i18n.t('practiceSetExamOnly') }}</Badge>
          <p class="text-sm text-muted-foreground">
            {{ i18n.t('practiceSetImportSummary', { questions: i18n.t('catalogQuestionCount', plan.questions.length), images: i18n.t('practiceSetImportImages', plan.images.length) }) }}
          </p>
        </div>
        <WorkspaceNotice v-if="plan?.examOnly && !examOnly && !fresh" :text="i18n.t('questionsImportOpens')" />
        <div v-if="issues.length" role="alert">
          <ul class="list-disc space-y-1 ps-5 text-sm wrap-anywhere text-destructive"><li v-for="(issue, index) in issues" :key="index">{{ issue }}</li></ul>
        </div>
        <div v-if="plan?.images.length && (busy || stored.size)" class="grid gap-2">
          <ProgressBar :value="stored.size" :max="plan.images.length" :label="progress" />
          <p class="text-sm text-muted-foreground" role="status">{{ progress }}</p>
        </div>
        <WorkspaceNotice v-if="message" tone="error" :text="failedQuestion ? i18n.t('practiceSetImportImageFailed', { number: failedQuestion, message: i18n.t(message) }) : i18n.t(message)" />

        <details class="min-w-0 rounded-lg border p-3 text-sm">
          <summary class="cursor-pointer font-medium">{{ i18n.t('practiceSetImportFormat') }}</summary>
          <p class="mt-2 text-muted-foreground">{{ i18n.t('practiceSetImportFormatHint') }}</p>
          <p class="mt-2 text-muted-foreground">{{ i18n.t('practiceSetImportExamOnlyHint') }}</p>
          <pre class="mt-2 max-w-full overflow-x-auto rounded-md bg-muted p-3 text-xs" dir="ltr"><code>{{ example }}</code></pre>
        </details>

        <DialogFooter>
          <Button variant="outline" type="button" class="pointer-coarse:h-11" :disabled="busy" @click="setOpen(false)">{{ i18n.t('commonCancel') }}</Button>
          <Button type="submit" class="pointer-coarse:h-11" :disabled="busy || !plan"><Spinner v-if="busy" aria-hidden="true" />{{ message ? i18n.t('commonRetry') : plan ? i18n.t('questionsImportAdd', plan.questions.length) : i18n.t('managerAdd') }}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
