<script setup lang="ts">
import { Ellipsis, EyeOff, Trash2 } from '@lucide/vue'
import type { MessageKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/components/dropdown-menu'

/** The less frequent actions on one syllabus row, withdrawing and deleting, kept out of the row in an overflow menu. */
defineProps<{ title: string; canWithdraw: boolean; canDelete: boolean; deleteLabel: MessageKey; disabled: boolean }>()
const emit = defineEmits<{ withdraw: []; delete: [] }>()
const i18n = useI18nStore()
</script>

<template>
  <DropdownMenu v-if="canWithdraw || canDelete">
    <DropdownMenuTrigger as-child>
      <Button variant="ghost" size="icon-sm" :disabled="disabled" :aria-label="i18n.t('syllabusItemActions', { title })"
        :title="i18n.t('syllabusItemActions', { title })">
        <Ellipsis aria-hidden="true" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      <DropdownMenuItem v-if="canWithdraw" @select="emit('withdraw')"><EyeOff aria-hidden="true" />{{ i18n.t('learningWithdraw') }}</DropdownMenuItem>
      <DropdownMenuItem v-if="canDelete" variant="destructive" @select="emit('delete')"><Trash2 aria-hidden="true" />{{ i18n.t(deleteLabel) }}</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
