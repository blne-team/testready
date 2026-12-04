<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core'
import { ListTree, PanelLeft, Sparkles } from '@lucide/vue'
import { Button } from '@/ui/components/button'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/ui/components/resizable'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/ui/components/sheet'
import { useI18nStore } from '@/i18n/store'

/**
 * The frame of a board page (a lesson or a notebook board). On wide screens the course outline sits in a collapsible
 * column and the tutor in a resizable panel beside the board, which shrinks rather than being covered. On phones and
 * tablets a bar under the board opens the outline and the tutor as bottom sheets.
 */
defineProps<{ outlineTitle?: string; outlineProgress?: string }>()
const tutorOpen = defineModel<boolean>('tutor', { required: true })
const outlineOpen = defineModel<boolean>('outline', { default: true })
const outlineSheet = defineModel<boolean>('outlineSheet', { default: false })
const wide = useMediaQuery('(min-width: 64rem)')
const i18n = useI18nStore()

defineExpose({ wide })
</script>

<template>
  <div class="flex h-full min-h-0 flex-1 flex-col">
    <header class="flex h-12 shrink-0 items-center gap-1 border-b bg-background px-2 sm:px-3">
      <Button v-if="$slots.outline && wide" variant="ghost" size="icon-sm" :aria-label="i18n.t(outlineOpen ? 'learningHideOutline' : 'learningShowOutline')"
        :aria-expanded="outlineOpen" @click="outlineOpen = !outlineOpen">
        <PanelLeft aria-hidden="true" />
      </Button>
      <div class="min-w-0 flex-1 px-1"><slot name="breadcrumb" /></div>
      <slot name="actions" />
      <Button v-if="wide" :variant="tutorOpen ? 'secondary' : 'default'" size="sm" :aria-expanded="tutorOpen" @click="tutorOpen = !tutorOpen">
        <Sparkles aria-hidden="true" />{{ i18n.t('learningAskTutor') }}
      </Button>
    </header>
    <div class="flex min-h-0 flex-1">
      <aside v-if="$slots.outline && wide && outlineOpen" class="flex w-72 shrink-0 flex-col overflow-hidden border-e bg-sidebar"
        :aria-label="outlineTitle">
        <slot name="outline" />
      </aside>
      <ResizablePanelGroup direction="horizontal" class="min-w-0 flex-1">
        <ResizablePanel id="study-board" :order="1" :min-size="40" class="flex min-w-0 flex-col">
          <slot name="board" />
        </ResizablePanel>
        <template v-if="wide && tutorOpen">
          <ResizableHandle with-handle />
          <ResizablePanel id="study-tutor" :order="2" :default-size="36" :min-size="24" :max-size="60" class="min-w-0">
            <slot name="tutor" />
          </ResizablePanel>
        </template>
      </ResizablePanelGroup>
    </div>
    <nav v-if="!wide" class="flex shrink-0 items-center gap-2 border-t bg-background px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
      :aria-label="i18n.t('learningStudyBar')">
      <Button v-if="$slots.outline" variant="outline" class="min-w-0" :aria-expanded="outlineSheet" @click="outlineSheet = true">
        <ListTree aria-hidden="true" /><span class="truncate">{{ i18n.t('learningOutline') }}</span>
        <span v-if="outlineProgress" class="text-muted-foreground tabular-nums">{{ outlineProgress }}</span>
      </Button>
      <slot name="bar" />
      <Button class="ms-auto" :aria-expanded="tutorOpen" @click="tutorOpen = true">
        <Sparkles aria-hidden="true" />{{ i18n.t('learningAskTutor') }}
      </Button>
    </nav>
    <Sheet v-if="!wide && $slots.outline" v-model:open="outlineSheet">
      <SheetContent side="bottom" class="h-[85dvh] gap-0 rounded-t-xl p-0">
        <SheetHeader class="sr-only">
          <SheetTitle>{{ outlineTitle }}</SheetTitle>
          <SheetDescription>{{ i18n.t('learningOutline') }}</SheetDescription>
        </SheetHeader>
        <slot name="outline" />
      </SheetContent>
    </Sheet>
    <Sheet v-if="!wide" v-model:open="tutorOpen">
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
