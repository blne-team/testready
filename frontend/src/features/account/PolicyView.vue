<script setup lang="ts">
import { shallowRef, watch } from 'vue'
import { useRequestTask } from '@/app/useRequestTask'
import { localeDirection, type Locale } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import MarkdownText from '@/ui/MarkdownText.vue'
import PageHeader from '@/ui/PageHeader.vue'
import { Button } from '@/ui/components/button'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { policies, policyText, policyValues, type PolicyKind } from './policies'

/**
 * The privacy policy or terms in the interface language, fetched as its own chunk, with the site's name, its limits and
 * the interface's labels filled in; a failed fetch offers a retry.
 */
const props = defineProps<{ kind: PolicyKind }>()
const i18n = useI18nStore()
const policy = shallowRef<{ locale: Locale; markdown: string }>()
const { busy, message, run, cancel } = useRequestTask()

function load() {
  const { locale } = i18n
  const { kind } = props
  cancel()
  return run(async signal => {
    const { default: markdown } = await policies[locale][kind]()
    if (signal.aborted) return
    policy.value = { locale, markdown: policyText(markdown, policyValues(i18n)) }
  }, 'requestLoadFailed')
}
watch([() => i18n.locale, () => props.kind], load, { immediate: true })
</script>

<template>
  <article class="mx-auto max-w-3xl space-y-6">
    <PageHeader :title="i18n.t(kind === 'privacy' ? 'privacyTitle' : 'termsTitle')" />
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
      <Button variant="outline" size="sm" type="button" :disabled="busy" @click="load">{{ i18n.t('commonRetry') }}</Button>
    </WorkspaceNotice>
    <MarkdownText v-else-if="policy" :text="policy.markdown" :lang="policy.locale" :dir="localeDirection(policy.locale)" />
  </article>
</template>
