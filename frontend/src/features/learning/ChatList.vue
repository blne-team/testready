<script setup lang="ts">
import type { LearningSessionSummary } from '@testready/shared'
import { Button } from '@/ui/components/button'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/ui/components/item'
import { useI18nStore } from '@/i18n/store'
import { chatRoute } from './routes'
import { relativeTime } from './time'
import { domainIcons as domain } from '@/ui/domainIcons'

/** Chats in a learning, newest first, with what each is about and when it was last used. */
defineProps<{
  chats?: LearningSessionSummary[]
  active?: string
  more: boolean
  busy: boolean
  describe: (chat: LearningSessionSummary) => string | undefined
}>()
const emit = defineEmits<{ more: [] }>()
const i18n = useI18nStore()
</script>

<template>
  <p v-if="!chats" class="text-sm text-muted-foreground" role="status">{{ i18n.t('learningLoading') }}</p>
  <p v-else-if="!chats.length" class="flex items-center gap-2 text-sm text-muted-foreground"><domain.chats class="size-4" aria-hidden="true" />{{ i18n.t('learningChatsEmpty') }}</p>
  <ItemGroup v-else class="gap-1">
    <Item v-for="chat in chats" :key="chat.id" as-child size="sm" class="px-2 py-2" :class="{ 'bg-accent': active === chat.id }">
      <RouterLink :to="chatRoute(chat)" :aria-current="active === chat.id ? 'page' : undefined">
        <ItemContent class="min-w-0">
          <ItemTitle class="line-clamp-2 wrap-anywhere" dir="auto">{{ chat.title || i18n.t('learningUntitledChat') }}</ItemTitle>
          <ItemDescription>{{ [describe(chat), relativeTime(chat.updatedAt, i18n.locale)].filter(Boolean).join(' · ') }}</ItemDescription>
        </ItemContent>
      </RouterLink>
    </Item>
  </ItemGroup>
  <Button v-if="more" variant="ghost" size="sm" class="justify-self-start" :disabled="busy" @click="emit('more')">{{ i18n.t('learningMoreChats') }}</Button>
</template>
