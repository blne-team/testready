<script setup lang="ts">
import { onMounted, shallowRef } from 'vue'
import { useRoute } from 'vue-router'
import type { PublicOrganization } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import PageHeader from '@/ui/page/PageHeader.vue'
import { auth } from '../requests/http'
import SignInOptions from './SignInOptions.vue'
import { useRequestTask } from '../requests/useRequestTask'

/** Asks a signed-out visitor to sign in: to the organization in the address, by its name and in its languages, or to the platform. */
const props = defineProps<{ prompt?: TextKey }>()
const i18n = useI18nStore()
const route = useRoute()
const organization = shallowRef<PublicOrganization>()
const { run } = useRequestTask()

onMounted(() => {
  const slug = route.params.organization
  // Without it the page still signs people in, so a failure here says nothing.
  if (typeof slug === 'string') void run(async signal => {
    const found = await auth.organization(slug, signal)
    if (signal.aborted) return
    organization.value = found
    i18n.applyLanguages(found.languages)
  })
})
</script>

<template>
  <PageHeader :title="organization?.organization.name ?? i18n.t('signInDialogTitle')" :description="i18n.t(props.prompt ?? 'workspaceSignInRequired')" />
  <SignInOptions :organization="organization" />
</template>
