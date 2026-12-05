<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core'
import { studyBreakpoints } from './breakpoints'
import { Sparkles } from '@lucide/vue'
import SidebarToggle from '@/app/SidebarToggle.vue'
import { Button } from '@/ui/components/button'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/ui/components/resizable'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/ui/components/sheet'
import { useI18nStore } from '@/i18n/store'

/**
 * The frame of a board page (a lecture or a learner board) inside Learning's sidebar. On wide screens the tutor sits in a
 * resizable panel beside the board, which shrinks rather than being covered. On phones and tablets a bar under the board
 * opens the tutor as a sheet. The header opens the learning sidebar.
 * Without `canAsk` there is no tutor to open.
 */
defineProps<{ canAsk: boolean }>()
const tutorOpen = defineModel<boolean>('tutor', { required: true })
const wide = useMediaQuery(studyBreakpoints.tutorPanel)
const i18n = useI18nStore()

defineExpose({ wide })
</script>

<template>
  <div class="flex h-full min-h-0 flex-1 flex-col">
    <header class="flex h-12 shrink-0 items-center gap-1 border-b bg-background px-2 sm:px-3">
      <SidebarToggle />
      <div class="min-w-0 flex-1 px-1"><slot name="title" /></div>
      <slot name="actions" />
      <Button v-if="wide && canAsk" :variant="tutorOpen ? 'secondary' : 'default'" size="sm" :aria-expanded="tutorOpen" @click="tutorOpen = !tutorOpen">
        <Sparkles aria-hidden="true" />{{ i18n.t('learningAskTutor') }}
      </Button>
    </header>
    <slot name="toolbar" />
    <ResizablePanelGroup direction="horizontal" class="min-h-0 min-w-0 flex-1">
      <ResizablePanel id="study-board" :order="1" :min-size="40" class="flex min-w-0 flex-col">
        <slot name="board" />
      </ResizablePanel>
      <template v-if="wide && tutorOpen">
        <ResizableHandle with-handle :aria-label="i18n.t('learningResizeTutor')" />
        <ResizablePanel id="study-tutor" :order="2" :default-size="36" :min-size="24" :max-size="60" class="min-w-0">
          <slot name="tutor" />
        </ResizablePanel>
      </template>
    </ResizablePanelGroup>
    <div v-if="!wide && canAsk" class="flex shrink-0 items-center gap-2 border-t bg-background px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <Button class="ms-auto pointer-coarse:h-11" :aria-expanded="tutorOpen" @click="tutorOpen = true">
        <Sparkles aria-hidden="true" />{{ i18n.t('learningAskTutor') }}
      </Button>
    </div>
    <Sheet v-if="!wide && (canAsk || tutorOpen)" v-model:open="tutorOpen">
      <SheetContent side="bottom" class="h-[90dvh] gap-0 overflow-hidden rounded-t-xl p-0 [&>button]:hidden">
        <SheetHeader class="sr-only">
          <SheetTitle>{{ i18n.t('workspaceTutorTitle') }}</SheetTitle>
          <SheetDescription>{{ i18n.t('workspaceTutorConversation') }}</SheetDescription>
        </SheetHeader>
        <slot name="tutor" />
      </SheetContent>
    </Sheet>
  </div>
</template>
