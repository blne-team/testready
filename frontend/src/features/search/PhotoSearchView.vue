<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { Camera, ImageUp, RefreshCw } from '@lucide/vue'
import { cn } from 'cn'
import type { HostedAccount } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import SearchPageHeader from './SearchPageHeader.vue'
import SearchPanel from './SearchPanel.vue'
import { useImageSearch } from './useImageSearch'

/** Reads the text of a photographed question in the browser, then searches with it like a typed question. */
defineProps<{ account: HostedAccount }>()
const emit = defineEmits<{ denied: [] }>()
const i18n = useI18nStore()
const { phase, error, busy, recognize, cancel } = useImageSearch()

const cameraInput = ref<HTMLInputElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const previewUrl = ref('')
const query = ref('')
const recognizedEmpty = ref(false)
const dragging = ref(false)
let currentFile: File | null = null

// Touch devices can open the camera directly; elsewhere the file picker covers both photos and screenshots.
const canCapture = useMediaQuery('(pointer: coarse)')

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) void handleFile(file)
}

function onDrop(event: DragEvent) {
  dragging.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file?.type.startsWith('image/')) void handleFile(file)
}

async function handleFile(file: File) {
  currentFile = file
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
  previewUrl.value = URL.createObjectURL(file)
  query.value = ''
  recognizedEmpty.value = false
  const text = await recognize(file)
  if (text !== null) {
    query.value = text
    recognizedEmpty.value = !text.trim()
  }
}

onBeforeUnmount(() => {
  cancel()
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
})
</script>

<template>
  <div class="space-y-6">
    <SearchPageHeader :title="i18n.t('searchModePhoto')" :description="i18n.t('searchModePhotoDesc')" />

    <input ref="cameraInput" type="file" accept="image/*" capture="environment" class="sr-only" tabindex="-1" aria-hidden="true" @change="onFileChange" />
    <input ref="fileInput" type="file" accept="image/*" class="sr-only" tabindex="-1" aria-hidden="true" @change="onFileChange" />

    <div :class="cn('rounded-xl border-2 border-dashed bg-card p-5 transition-colors sm:p-8', dragging && 'border-primary bg-primary/5')"
      @dragover.prevent="dragging = !busy" @dragleave="dragging = false" @drop.prevent="onDrop">
      <div v-if="!previewUrl" class="flex flex-col items-center gap-4 text-center">
        <span class="grid size-14 place-items-center rounded-full bg-secondary text-secondary-foreground">
          <Camera class="size-7" aria-hidden="true" />
        </span>
        <p class="max-w-sm text-sm text-muted-foreground">{{ i18n.t('searchPhotoDrop') }}</p>
        <div class="flex flex-wrap justify-center gap-2">
          <Button v-if="canCapture" @click="cameraInput?.click()"><Camera aria-hidden="true" />{{ i18n.t('searchPhotoTake') }}</Button>
          <Button :variant="canCapture ? 'outline' : 'default'" @click="fileInput?.click()"><ImageUp aria-hidden="true" />{{ i18n.t('searchPhotoUpload') }}</Button>
        </div>
      </div>
      <div v-else class="flex flex-col items-center gap-4">
        <img :src="previewUrl" :alt="i18n.t('searchPhotoPreview')" class="max-h-72 rounded-lg object-contain" />
        <div class="flex flex-wrap justify-center gap-2">
          <Button v-if="canCapture" variant="outline" size="sm" :disabled="busy" @click="cameraInput?.click()"><Camera aria-hidden="true" />{{ i18n.t('searchPhotoTake') }}</Button>
          <Button variant="outline" size="sm" :disabled="busy" @click="fileInput?.click()"><RefreshCw aria-hidden="true" />{{ i18n.t('searchPhotoReselect') }}</Button>
        </div>
      </div>
    </div>

    <div v-if="busy" role="status" class="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-4 py-3 text-sm">
      <span class="flex items-center gap-2 text-muted-foreground">
        <Spinner aria-hidden="true" />{{ i18n.t(phase === 'loading-model' ? 'searchPhotoLoadingModel' : 'searchPhotoRecognizing') }}
      </span>
      <Button variant="outline" size="sm" @click="cancel">{{ i18n.t('practiceCancel') }}</Button>
    </div>
    <WorkspaceNotice v-else-if="error" tone="error" :text="i18n.t('workspacePhotoUnreadable')">
      <Button variant="outline" size="sm" @click="currentFile && handleFile(currentFile)">{{ i18n.t('searchRetry') }}</Button>
    </WorkspaceNotice>
    <WorkspaceNotice v-else-if="recognizedEmpty" :text="i18n.t('searchPhotoEmpty')" />

    <SearchPanel v-if="previewUrl && !busy" v-model:query="query" :account="account" @denied="emit('denied')" />
  </div>
</template>
