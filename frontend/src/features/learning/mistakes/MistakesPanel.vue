<script setup lang="ts">
import { useAttemptStart } from '@/app/content/attempts'
import { useOrganization } from '@/app/access/organization'
import { useI18nStore } from '@/i18n/store'
import { domainIcons as domain } from '@/ui/domainIcons'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'

/** The learner's open mistakes in a learning, beside its path: how many wait, and the way to put them right. */
defineProps<{ learningId: string; count: number }>()
const i18n = useI18nStore()
const { may } = useOrganization()
const { busy, message, start } = useAttemptStart()
</script>

<template>
  <section class="grid gap-3 rounded-xl border p-5" aria-labelledby="learning-mistakes">
    <h2 id="learning-mistakes" class="flex items-center gap-2 font-semibold"><domain.mistakeBoard class="size-4 text-muted-foreground" aria-hidden="true" />{{ i18n.t('learningMistakesTitle') }}</h2>
    <p class="text-sm" :class="!count && 'text-muted-foreground'">{{ count ? i18n.t('homeMistakes', count) : i18n.t('learningNoMistakes') }}</p>
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
    <div v-if="count" class="flex flex-wrap gap-2">
      <Button v-if="may('practice.submit')" size="sm" class="pointer-coarse:h-11" :disabled="busy" @click="start({ kind: 'mistakes', learningId })">{{ i18n.t('learningPractiseMistakes') }}</Button>
      <Button variant="outline" size="sm" class="pointer-coarse:h-11" as-child><RouterLink :to="{ name: 'learning-mistakes', params: { learningId } }">{{ i18n.t('learningSeeMistakes') }}</RouterLink></Button>
    </div>
  </section>
</template>
