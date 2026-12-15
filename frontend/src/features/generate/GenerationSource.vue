<script setup lang="ts">
import { ref, useId } from 'vue'
import { FileUp, X } from '@lucide/vue'
import { cn } from 'cn'
import { learningToolLimits } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/ui/components/field'
import { Textarea } from '@/ui/components/textarea'
import { documentAccept } from '@/ui/documentText'
import { domainIcons as domain } from '@/ui/domainIcons'
import FilePicker from '@/ui/FilePicker.vue'

/**
 * The source the questions come from: a document read in the browser (dropped or chosen) or pasted text. The parent
 * reads a chosen file and fills `source`; only the extracted text reaches the Worker.
 */
defineProps<{ disabled?: boolean }>()
const emit = defineEmits<{ file: [file: File] }>()
const source = defineModel<string>('source', { required: true })
const sourceName = defineModel<string>('sourceName', { required: true })
const editing = defineModel<boolean>('editing', { required: true })
const i18n = useI18nStore()
const id = useId()
const dragging = ref(false)

function dropFile(event: DragEvent) {
  dragging.value = false
  const file = event.dataTransfer?.files[0]
  if (file) emit('file', file)
}

function clear() {
  source.value = ''
  sourceName.value = ''
  editing.value = false
}
</script>

<template>
  <FilePicker v-slot="{ open }" :accept="documentAccept" @select="file => emit('file', file)">
    <div class="flex flex-col gap-3" @dragover.prevent="dragging = !disabled" @dragleave="dragging = false" @drop.prevent="dropFile">
      <button v-if="!sourceName && !editing" type="button" :disabled="disabled"
        :class="cn('flex min-h-48 w-full flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-6 text-center transition-colors hover:bg-accent/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50',
          dragging && 'border-primary bg-primary/5')"
        @click="open">
        <span class="grid size-12 place-items-center rounded-full bg-secondary text-secondary-foreground"><FileUp class="size-6" aria-hidden="true" /></span>
        <span class="font-semibold text-primary">{{ i18n.t('genSelectFile') }}</span>
        <span class="text-sm text-muted-foreground">{{ i18n.t('workspaceUploadFormats') }}</span>
      </button>

      <div v-if="sourceName" class="flex items-center gap-3 rounded-lg border bg-muted/50 px-3 py-2">
        <domain.material class="size-4 shrink-0 text-primary" aria-hidden="true" />
        <span class="min-w-0 flex-1 truncate text-sm font-medium" :title="sourceName">{{ sourceName }}</span>
        <Button variant="ghost" size="icon-sm" :aria-label="i18n.t('practiceClear')" :disabled="disabled" @click="clear"><X aria-hidden="true" /></Button>
      </div>

      <Field v-if="editing">
        <FieldLabel :for="`${id}-text`">{{ i18n.t('workspaceSourceText') }}</FieldLabel>
        <Textarea :id="`${id}-text`" v-model="source" class="max-h-96 min-h-32" :aria-invalid="source.length > learningToolLimits.sourceChars"
          :placeholder="i18n.t('workspaceSourcePlaceholder')" :disabled="disabled" required :aria-describedby="`${id}-count`" />
        <FieldDescription :id="`${id}-count`" class="tabular-nums">
          {{ i18n.t('workspaceSourceLimit', { used: source.length }, learningToolLimits.sourceChars) }}
        </FieldDescription>
        <FieldError v-if="source.length > learningToolLimits.sourceChars">{{ i18n.t('workspaceSourceTooLong') }}</FieldError>
      </Field>

      <div class="flex flex-wrap justify-center gap-1">
        <Button v-if="!editing" variant="link" size="sm" :disabled="disabled" @click="editing = true">
          {{ i18n.t(sourceName ? 'workspaceEditSource' : 'workspacePasteSource') }}
        </Button>
        <Button v-if="sourceName || editing" variant="link" size="sm" :disabled="disabled" @click="open">{{ i18n.t('genSelectFile') }}</Button>
        <Button v-if="editing" variant="link" size="sm" :disabled="disabled" @click="clear">{{ i18n.t('practiceClear') }}</Button>
      </div>
    </div>
  </FilePicker>
</template>
