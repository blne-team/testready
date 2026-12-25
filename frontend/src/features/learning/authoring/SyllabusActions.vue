<script setup lang="ts">
import { ArrowDown, ArrowUp, Ellipsis, EyeOff, Pencil, Send, Trash2 } from '@lucide/vue'
import type { ContentState } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/ui/components/dropdown-menu'

/** What one does with a module or a lecture in its place: moves it a place up or down, and, less often, the rest. */
defineProps<{
  id: string; title: string; first: boolean; last: boolean; canEdit: boolean; canPublish: boolean; state: ContentState; live: boolean; removable: boolean
  /** It has nothing yet that could go live. */
  empty?: boolean
  editLabel: TextKey; removeLabel: TextKey
}>()
const emit = defineEmits<{ step: [by: -1 | 1]; edit: []; publish: []; withdraw: []; remove: [] }>()
/** More to do in the menu, after renaming. */
defineSlots<{ default?: () => unknown }>()
const i18n = useI18nStore()
const steps = [{ by: -1, label: 'learningMoveUp', icon: ArrowUp }, { by: 1, label: 'learningMoveDown', icon: ArrowDown }] as const
</script>

<template>
  <div class="flex shrink-0 items-center">
    <template v-if="canEdit">
      <Button v-for="{ by, label, icon } in steps" :key="by" type="button" variant="ghost" size="icon-sm" class="text-muted-foreground pointer-coarse:size-11" :data-step="`${id}:${by}`" :disabled="by === -1 ? first : last"
        :aria-label="i18n.t(label, { title })" @click="emit('step', by)"><component :is="icon" aria-hidden="true" /></Button>
    </template>
    <DropdownMenu v-if="canEdit || canPublish || removable">
      <DropdownMenuTrigger as-child>
        <Button type="button" variant="ghost" size="icon-sm" class="text-muted-foreground pointer-coarse:size-11" :aria-label="i18n.t('syllabusItemActions', { title })"><Ellipsis aria-hidden="true" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" class="[&_[role=menuitem]]:pointer-coarse:min-h-11">
        <template v-if="canEdit">
          <DropdownMenuItem @select="emit('edit')"><Pencil aria-hidden="true" />{{ i18n.t(editLabel) }}</DropdownMenuItem>
          <slot />
        </template>
        <DropdownMenuItem v-if="canPublish && !empty && state !== 'published'" @select="emit('publish')"><Send aria-hidden="true" />{{ i18n.t('learningPublish') }}</DropdownMenuItem>
        <DropdownMenuItem v-if="canPublish && live" @select="emit('withdraw')"><EyeOff aria-hidden="true" />{{ i18n.t('learningWithdraw') }}</DropdownMenuItem>
        <template v-if="removable">
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" @select="emit('remove')"><Trash2 aria-hidden="true" />{{ i18n.t(removeLabel) }}</DropdownMenuItem>
        </template>
      </DropdownMenuContent>
    </DropdownMenu>
  </div>
</template>
