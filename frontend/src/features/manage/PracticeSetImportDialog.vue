<script setup lang="ts">
import { computed, ref, shallowRef, useId } from 'vue'
import { Upload } from '@lucide/vue'
import { newId, practiceSetFileSchema, practiceSetImportLimits } from '@testready/shared'
import { prepareStoredImage } from '@/app/storedImages'
import { HostedRequestError } from '@/app/http'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import DialogContent from '@/ui/DialogContent.vue'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import { Field } from '@/ui/components/field'
import { Progress } from '@/ui/components/progress'
import { Spinner } from '@/ui/components/spinner'
import FilePicker from '@/ui/FilePicker.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import type { PracticeSetForm } from '@testready/shared'
import { contentApi, practiceSetChanges } from '@/app/contentApi'
import { managerApi } from './api'
import { importProblems } from './importIssues'

/** An image of the file to store before the draft names it: its id, its question's number and its data URL. */
interface ImportImage { id: string; number: number; data: string }

/**
 * Imports a practice set file as a new draft of the collection. The browser validates the file with the schema the Worker
 * uses, stores each image as every stored image is prepared (`prepareStoredImage`), then saves the draft in as many requests as
 * its questions need. A retry keeps the draft and image ids and the revision the save reached, so it repeats only what is
 * missing.
 */
const props = defineProps<{ collectionId: string }>()
const emit = defineEmits<{ imported: [id: string] }>()
const i18n = useI18nStore()
const id = useId()
const { busy, message, run } = useRequestTask()
const open = ref(false)
const filename = ref('')
const issues = ref<string[]>([])
const plan = shallowRef<{ draft: PracticeSetForm; images: ImportImage[]; revision: number | null }>()
/** Images already stored, by id; storing one again is harmless but slow. */
const stored = ref(new Set<string>())
const saving = ref(false)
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
const requestError = computed(() => message.value && (failedQuestion.value
  ? i18n.t('practiceSetImportImageFailed', {
    number: failedQuestion.value, message: i18n.t(message.value === 'practiceSetImportFailed' ? 'practiceImageUploadFailed' : message.value),
  })
  : i18n.t(message.value)))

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
    issues.value = problems.slice(0, shownIssues)
    const more = problems.length - shownIssues
    if (more > 0) issues.value.push(i18n.t('practiceSetImportMoreIssues', more))
    return
  }

  const images: ImportImage[] = []
  const questions = parsed.data.questions.map(({ image, ...question }, index) => {
    if (!image) return { id: newId(), ...question }
    images.push({ id: newId(), number: index + 1, data: image.data })
    return { id: newId(), ...question, image: { id: images.at(-1)!.id, description: image.description } }
  })
  plan.value = {
    draft: { id: newId(), collectionId: props.collectionId, title: parsed.data.title, examOnly: parsed.data.examOnly, questions, revision: null, publishedRevision: null },
    images, revision: null,
  }
}

/** Stores the images not yet stored, a few at a time; the first failure names its question and stops the rest. */
async function storeImages(images: ImportImage[], signal: AbortSignal) {
  const pending = images.filter(image => !stored.value.has(image.id))
  let failure: { error: unknown; number: number } | undefined
  async function next() {
    for (let image = pending.shift(); image && !failure && !signal.aborted; image = pending.shift()) {
      try {
        const { blob } = await prepareStoredImage(imageBlob(image.data))
        await managerApi.uploadQuestionImage(props.collectionId, image.id, blob, signal)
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

/**
 * Saves the import's questions from the revision an earlier attempt reached. A conflict means an earlier request saved
 * before its answer was lost: the save repeats from the draft's revision, as repeating a change is harmless. A draft that
 * is missing, as when an image's claim lapsed, fails the import, and a retry stores the images again.
 */
async function saveDraft(current: NonNullable<typeof plan.value>, signal: AbortSignal) {
  const changes = practiceSetChanges(current.draft, [])
  const save = () => contentApi.savePracticeSet({ ...current.draft, revision: current.revision }, changes, signal, ({ revision }) => {
    current.revision = revision
  })
  try {
    await save()
  } catch (error) {
    if (!(error instanceof HostedRequestError && error.status === 409)) throw error
    const { practiceSet } = await managerApi.practiceSet(current.draft.id, null, signal).catch(() => {
      stored.value = new Set()
      throw error
    })
    current.revision = practiceSet.revision
    await save()
  }
}

function importSet() {
  const current = plan.value
  if (!current || busy.value) return
  return run(async signal => {
    failedQuestion.value = undefined
    await storeImages(current.images, signal)
    if (signal.aborted) return
    saving.value = true
    try {
      await saveDraft(current, signal)
    } finally {
      saving.value = false
    }
    if (signal.aborted) return
    open.value = false
    clearFile()
    emit('imported', current.draft.id)
  }, 'practiceSetImportFailed')
}
</script>

<template>
  <Dialog :open="open" @update:open="setOpen">
    <DialogTrigger as-child>
      <Button variant="outline" type="button">
        <Upload aria-hidden="true" />{{ i18n.t('practiceSetImport') }}
      </Button>
    </DialogTrigger>
    <DialogContent :show-close-button="false" class="max-h-[90dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{{ i18n.t('practiceSetImport') }}</DialogTitle>
        <DialogDescription>{{ i18n.t('practiceSetImportHint') }}</DialogDescription>
      </DialogHeader>
      <form class="grid min-w-0 gap-4" @submit.prevent="importSet">
        <Field orientation="horizontal" class="flex-wrap">
          <FilePicker accept=".json,application/json" :label="i18n.t('practiceSetImportFile')" :disabled="busy"
            :aria-describedby="filename ? id : undefined" @select="readFile" />
          <span v-if="filename" :id="id" class="min-w-0 text-sm wrap-anywhere text-muted-foreground" dir="auto">{{ filename }}</span>
        </Field>

        <div v-if="plan" class="grid gap-1 rounded-lg border p-3" role="status">
          <p class="font-medium wrap-anywhere" v-bind="i18n.content">{{ plan.draft.title }}</p>
          <Badge v-if="plan.draft.examOnly" variant="secondary" class="justify-self-start">{{ i18n.t('practiceSetExamOnly') }}</Badge>
          <p class="text-sm text-muted-foreground">
            {{ i18n.t('practiceSetImportSummary', {
              questions: i18n.t('catalogQuestionCount', plan.draft.questions.length), images: i18n.t('practiceSetImportImages', plan.images.length) }) }}
          </p>
        </div>
        <div v-if="issues.length" role="alert">
          <ul class="list-disc space-y-1 ps-5 text-sm wrap-anywhere text-destructive">
            <li v-for="(issue, index) in issues" :key="index">{{ issue }}</li>
          </ul>
        </div>
        <div v-if="plan?.images.length && (busy || stored.size)" class="grid gap-2">
          <Progress :model-value="100 * stored.size / plan.images.length" :aria-label="progress" />
          <p class="text-sm text-muted-foreground" role="status">{{ progress }}</p>
        </div>
        <p v-if="saving" class="text-sm text-muted-foreground" role="status">{{ i18n.t('practiceSetImportSaving') }}</p>
        <WorkspaceNotice v-if="requestError" tone="error" :text="requestError" />

        <details class="min-w-0 rounded-lg border p-3 text-sm">
          <summary class="cursor-pointer font-medium">{{ i18n.t('practiceSetImportFormat') }}</summary>
          <p class="mt-2 text-muted-foreground">{{ i18n.t('practiceSetImportFormatHint') }}</p>
          <p class="mt-2 text-muted-foreground">{{ i18n.t('practiceSetImportExamOnlyHint') }}</p>
          <pre class="mt-2 max-w-full overflow-x-auto rounded-md bg-muted p-3 text-xs" dir="ltr"><code>{{ example }}</code></pre>
        </details>

        <DialogFooter>
          <Button variant="outline" type="button" :disabled="busy" @click="setOpen(false)">{{ i18n.t('commonCancel') }}</Button>
          <Button type="submit" :disabled="busy || !plan || !!issues.length">
            <Spinner v-if="busy" aria-hidden="true" />
            {{ i18n.t(message ? 'commonRetry' : 'practiceSetImportSubmit') }}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
