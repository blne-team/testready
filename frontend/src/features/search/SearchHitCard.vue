<script setup lang="ts">
import { optionLetters, type QuestionMatch } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import MarkdownText from '@/ui/MarkdownText.vue'
import { Badge } from '@/ui/components/badge'
import { Card, CardContent, CardHeader } from '@/ui/components/card'
import { interactionLabel } from '@/ui/question/itemLabels'

/** A matching practice question; its prompt, options and set title are site content, in the content language. */
defineProps<{ match: QuestionMatch }>()
const i18n = useI18nStore()
</script>

<template>
  <Card class="gap-3 py-4">
    <CardHeader class="flex flex-row flex-wrap items-center gap-2 px-4">
      <Badge variant="secondary">{{ i18n.t(interactionLabel(match.item)) }}</Badge>
      <Badge variant="outline" class="max-w-1/2 truncate" v-bind="i18n.content">{{ match.setTitle }}</Badge>
    </CardHeader>
    <CardContent class="space-y-2 px-4" v-bind="i18n.content">
      <MarkdownText :text="match.item.prompt" class="text-base" />
      <ol v-if="match.item.interaction.kind === 'choice'" class="space-y-1 text-sm text-muted-foreground">
        <li v-for="(option, index) in match.item.interaction.options" :key="option.id" class="flex gap-2">
          <span aria-hidden="true">{{ optionLetters[index] }}.</span>
          <MarkdownText inline :text="option.text" class="min-w-0" />
        </li>
      </ol>
    </CardContent>
  </Card>
</template>
