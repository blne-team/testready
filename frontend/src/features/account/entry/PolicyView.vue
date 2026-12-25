<script setup lang="ts">
import { shallowRef, watch } from 'vue'
import { useRequestTask } from '@/app/requests/useRequestTask'
import { localeDirection, type Locale } from '@/i18n/messages'
import ReadState from '@/app/requests/ReadState.vue'
import PageFrame from '@/ui/page/PageFrame.vue'
import { useI18nStore } from '@/i18n/store'
import MarkdownText from '@/ui/text/MarkdownText.vue'
import { policies, policyText, policyValues, type PolicyKind } from '../policies'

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
  <PageFrame width="reading" :title="i18n.t(kind === 'privacy' ? 'privacyTitle' : 'termsTitle')">
    <ReadState v-slot="{ value }" :value="policy" :message="message" :busy="busy" @retry="load">
      <MarkdownText :text="value.markdown" :lang="value.locale" :dir="localeDirection(value.locale)" />
    </ReadState>
  </PageFrame>
</template>
