<script setup lang="ts">
import { useI18nStore } from '@/i18n/store'
import type { MessageKey } from '@/i18n/messages'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import SignInOptions from './SignInOptions.vue'

/** Asks a signed-out visitor to sign in, with the ways to sign in and how to get an account. */
withDefaults(defineProps<{ prompt?: MessageKey }>(), { prompt: 'workspaceSignInRequired' })
const i18n = useI18nStore()
</script>

<template>
  <WorkspaceNotice :text="i18n.t(prompt)" />
  <SignInOptions />
</template>
