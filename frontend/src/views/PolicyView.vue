<script setup lang="ts">
import { computed } from 'vue'
import { ArrowLeftIcon } from '@heroicons/vue/24/outline'
import { useRouter } from 'vue-router'
import { useI18nStore } from '@/stores/i18n'
import { product } from '@/config/product'
import { localeDirection } from '@/i18n/locales'
import MarkdownText from '@/components/common/MarkdownText.vue'

const props = defineProps<{ kind: 'privacy' | 'terms' }>()
const router = useRouter()
const i18n = useI18nStore()
const policies = import.meta.glob<string>('../config/policies/*/*.md', {
  eager: true,
  query: '?raw',
  import: 'default',
})

const policy = computed(() => {
  for (const locale of [i18n.locale, product.defaultLocale, 'en'] as const) {
    const markdown = policies[`../config/policies/${locale}/${props.kind}.md`]
    if (markdown) return { locale, markdown: markdown.replaceAll('{appName}', () => i18n.t('appName')) }
  }
})
</script>

<template>
  <article class="max-w-3xl mx-auto pb-10">
    <header class="flex items-center gap-2 mb-6">
      <button type="button" class="btn-icon" :aria-label="i18n.t('btnBack')" @click="router.back()">
        <ArrowLeftIcon class="w-5 h-5 rtl:rotate-180" />
      </button>
      <h1 class="text-display-sm">{{ i18n.t(kind === 'privacy' ? 'privacyTitle' : 'termsTitle') }}</h1>
    </header>
    <MarkdownText v-if="policy" :text="policy.markdown" :lang="policy.locale" :dir="localeDirection(policy.locale)" />
    <RouterLink v-if="kind === 'privacy'" class="block text-center underline mt-6" to="/terms">
      {{ i18n.t('termsTitle') }}
    </RouterLink>
  </article>
</template>
