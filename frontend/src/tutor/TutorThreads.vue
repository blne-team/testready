<script setup lang="ts">
import { onMounted } from 'vue'
import { Check } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import { DropdownMenuItem } from '@/ui/components/dropdown-menu'
import { relativeTime } from './relativeTime'
import type { Conversation } from './useConversation'

/** A place's conversations, in the switcher or directly in an empty board transcript. */
const props = defineProps<{ conversation: Conversation; menu?: boolean }>()
const i18n = useI18nStore()
const { listTask, conversations, moreConversations, openId, listConversations, open } = props.conversation
onMounted(() => { if (!conversations.value) listConversations() })
</script>

<template>
  <p v-if="listTask.message.value" class="px-2 py-1.5 text-sm text-destructive" role="alert">{{ i18n.t(listTask.message.value) }}</p>
  <p v-else-if="!conversations" class="px-2 py-1.5 text-sm text-muted-foreground" role="status">{{ i18n.t('commonLoading') }}</p>
  <p v-else-if="!conversations.length" class="px-2 py-1.5 text-sm text-muted-foreground">{{ i18n.t('learningChatsEmpty') }}</p>
  <component :is="menu ? DropdownMenuItem : 'button'" v-for="item in conversations" :key="item.id"
    :class="menu ? 'items-start' : 'rounded-lg px-2 py-3 text-start text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring'"
    @click="open(item.id)">
    <Check v-if="menu" class="mt-0.5" :class="item.id === openId ? 'opacity-100' : 'opacity-0'" aria-hidden="true" />
    <span class="grid min-w-0">
      <span class="line-clamp-2 wrap-anywhere" dir="auto">{{ item.title || i18n.t('learningUntitledChat') }}</span>
      <span class="text-xs text-muted-foreground">{{ relativeTime(item.updatedAt, i18n.locale) }}</span>
    </span>
  </component>
  <component :is="menu ? DropdownMenuItem : 'button'" v-if="moreConversations" :disabled="listTask.busy.value"
    class="rounded-md px-2 py-2 text-start text-sm hover:bg-muted" @select.prevent @click="listConversations(true)">
    {{ i18n.t('learningMoreChats') }}
  </component>
</template>
