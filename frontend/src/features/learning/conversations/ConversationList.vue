<script setup lang="ts">
import type { TutorConversationSummary } from '@testready/shared'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/ui/components/item'
import { useI18nStore } from '@/i18n/store'
import { relativeTime } from '@/tutor/relativeTime'
import { domainIcons as domain } from '@/ui/domainIcons'
import { conversationRoute } from '../routes'

/** Tutor conversations in learnings, newest first, with what each is about and when it was last used. */
defineProps<{
  conversations: TutorConversationSummary[]
  describe: (conversation: TutorConversationSummary) => string | undefined
}>()
const i18n = useI18nStore()
</script>

<template>
  <p v-if="!conversations.length" class="flex items-center gap-2 text-sm text-muted-foreground"><domain.chats class="size-4" aria-hidden="true" />{{ i18n.t('learningChatsEmpty') }}</p>
  <ItemGroup v-else class="gap-1">
    <Item v-for="conversation in conversations" :key="conversation.id" as-child size="sm" class="px-2 py-2">
      <RouterLink :to="conversationRoute(conversation)">
        <ItemContent class="min-w-0">
          <ItemTitle class="line-clamp-2 wrap-anywhere" dir="auto">{{ conversation.title || i18n.t('learningUntitledChat') }}</ItemTitle>
          <ItemDescription>{{ [describe(conversation), relativeTime(conversation.updatedAt, i18n.locale)].filter(Boolean).join(' · ') }}</ItemDescription>
        </ItemContent>
      </RouterLink>
    </Item>
  </ItemGroup>
</template>
