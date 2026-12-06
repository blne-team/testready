<script setup lang="ts">
import { useSignedInAccount } from '@/app/signedInAccount'
import { computed, onMounted, shallowRef } from 'vue'
import { toast } from 'vue-sonner'
import { Download, Pencil, Plus } from '@lucide/vue'
import { canWriteHostedAiConfig, tutorSkillLimits, type TutorSkill } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { downloadFile } from '@/ui/download'
import PageHeader from '@/ui/PageHeader.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { Empty, EmptyDescription, EmptyHeader } from '@/ui/components/empty'
import { Item, ItemActions, ItemContent, ItemDescription, ItemFooter, ItemGroup, ItemTitle } from '@/ui/components/item'
import { Skeleton } from '@/ui/components/skeleton'
import { Switch } from '@/ui/components/switch'
import TutorSkillDialog from './TutorSkillDialog.vue'
import { tutorSkillsApi } from './api'

/**
 * Tutor skills under AI configuration: the ways of teaching the tutor may choose, with how often it used each and how many
 * of those replies learners reported. Editors turn skills on or off, change them and try them on a sample question.
 */
const account = useSignedInAccount()
const i18n = useI18nStore()
const skills = shallowRef<TutorSkill[]>()
/** The skill the dialog edits; `null` for a new one. */
const editing = shallowRef<TutorSkill | null>()
const canEdit = computed(() => canWriteHostedAiConfig(account.value))
const { busy, message, failure, run } = useRequestTask()

function load() {
  return run(async signal => {
    const result = await tutorSkillsApi(signal).list()
    if (!signal.aborted) skills.value = result.skills
  }, 'tutorSkillsLoadError')
}

async function toggle(skill: TutorSkill, enabled: boolean) {
  await run(async signal => {
    const { id, markdown, revision } = skill
    const result = await tutorSkillsApi(signal).save(id, { markdown, enabled, revision })
    if (!signal.aborted) skills.value = result.skills
  }, 'tutorSkillSaveError')
  if (failure.value?.status !== 409) return
  // Another editor changed the list: reload it so the switches and revisions are current, keeping the conflict's message.
  const conflict = message.value
  await load()
  message.value ??= conflict
}

function exportSkill(skill: TutorSkill) {
  downloadFile('SKILL.md', new Blob([skill.markdown], { type: 'text/markdown;charset=utf-8' }))
}

function saved(list: TutorSkill[]) {
  skills.value = list
  editing.value = undefined
  toast.success(i18n.t('tutorSkillSaved'))
}

onMounted(load)
</script>

<template>
  <section class="grid min-w-0 gap-6">
    <PageHeader :title="i18n.t('tutorSkillsTitle')" :description="i18n.t('tutorSkillsDescription')">
      <Button v-if="canEdit && skills" @click="editing = null"><Plus aria-hidden="true" />{{ i18n.t('tutorSkillNew') }}</Button>
    </PageHeader>

    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
      <Button v-if="!skills" variant="outline" size="sm" :disabled="busy" @click="load">{{ i18n.t('savedRetry') }}</Button>
    </WorkspaceNotice>
    <Skeleton v-if="!skills && !message" class="h-48 w-full" role="status" :aria-label="i18n.t('managerLoading')" />
    <Empty v-else-if="skills && !skills.length" class="border">
      <EmptyHeader><EmptyDescription>{{ i18n.t('tutorSkillsEmpty') }}</EmptyDescription></EmptyHeader>
    </Empty>
    <ItemGroup v-else-if="skills" class="gap-3">
      <Item v-for="skill in skills" :key="skill.id" variant="outline" class="items-start">
        <ItemContent class="min-w-0">
          <ItemTitle class="flex-wrap">
            <span class="font-mono">{{ skill.name }}</span>
            <Badge v-if="!skill.enabled" variant="outline">{{ i18n.t('tutorSkillOff') }}</Badge>
          </ItemTitle>
          <ItemDescription class="line-clamp-none wrap-anywhere">{{ skill.description }}</ItemDescription>
          <ItemFooter class="flex-wrap justify-start gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span>{{ i18n.t('tutorSkillUses', { n: skill.uses, days: tutorSkillLimits.usageDays }) }}</span>
            <span>{{ i18n.t('tutorSkillReports', { n: skill.reports }) }}</span>
            <span>{{ i18n.t('tutorSkillUpdated', { date: i18n.formatDate(skill.updatedAt) }) }}</span>
          </ItemFooter>
        </ItemContent>
        <ItemActions>
          <Button variant="ghost" size="icon-sm" :aria-label="i18n.t('tutorSkillExport')"
            :title="i18n.t('tutorSkillExport')" @click="exportSkill(skill)">
            <Download aria-hidden="true" />
          </Button>
          <Switch :model-value="skill.enabled" :disabled="!canEdit || busy" :aria-label="i18n.t('tutorSkillEnabledFor', { name: skill.name })"
            @update:model-value="value => toggle(skill, value)" />
          <Button v-if="canEdit" variant="ghost" size="icon-sm" :aria-label="i18n.t('tutorSkillEdit', { name: skill.name })"
            :title="i18n.t('tutorSkillEdit', { name: skill.name })" @click="editing = skill">
            <Pencil aria-hidden="true" />
          </Button>
        </ItemActions>
      </Item>
    </ItemGroup>

    <TutorSkillDialog v-if="editing !== undefined" :skill="editing" @close="editing = undefined" @saved="saved" />
  </section>
</template>
