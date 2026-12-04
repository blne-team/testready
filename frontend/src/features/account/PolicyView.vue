<script setup lang="ts">
import { computed } from 'vue'
import { fallbackLocale } from '@testready/shared'
import { localeDirection } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import MarkdownText from '@/ui/MarkdownText.vue'
import PageHeader from '@/ui/PageHeader.vue'

/** The privacy policy or terms, in the interface language when translated, else the site default, else English. */
const props = defineProps<{ kind: 'privacy' | 'terms' }>()
const i18n = useI18nStore()
const policies = import.meta.glob<string>('./policies/*/*.md', {
  eager: true,
  query: '?raw',
  import: 'default',
})

const policy = computed(() => {
  for (const locale of [i18n.locale, i18n.defaultLocale, fallbackLocale]) {
    const markdown = policies[`./policies/${locale}/${props.kind}.md`]
    if (markdown) return { locale, markdown: markdown.replaceAll('{appName}', () => i18n.t('appName')) }
  }
  return undefined
})
</script>

<template>
  <article class="mx-auto max-w-3xl space-y-6">
    <PageHeader :title="i18n.t(kind === 'privacy' ? 'privacyTitle' : 'termsTitle')" />
    <MarkdownText v-if="policy" :text="policy.markdown" :lang="policy.locale" :dir="localeDirection(policy.locale)" />
  </article>
</template>
