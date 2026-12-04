<script setup lang="ts">
import { computed, onMounted, shallowRef } from 'vue'
import { toast } from 'vue-sonner'
import { Download, Pencil, Plus } from '@lucide/vue'
import { canWriteHostedAiConfig, tutorSkillLimits, type HostedAccount, type TutorSkill } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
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
const props = defineProps<{ account: HostedAccount }>()
const emit = defineEmits<{ denied: [] }>()
const i18n = useI18nStore()
const skills = shallowRef<TutorSkill[]>()
/** The skill the dialog edits; `null` for a new one. */
const editing = shallowRef<TutorSkill | null>()
const canEdit = computed(() => canWriteHostedAiConfig(props.account))
const { busy, message, run } = useRequestTask(() => emit('denied'))
const dates = computed(() => new Intl.DateTimeFormat(i18n.locale, { dateStyle: 'medium' }))

function load() {
  return run(async signal => {
    const result = await tutorSkillsApi(signal).list()
    if (!signal.aborted) skills.value = result.skills
  }, undefined, 'tutorSkillsLoadError')
}

function toggle(skill: TutorSkill, enabled: boolean) {
  void run(async signal => {
    try {
      const { id, markdown, revision } = skill
      const result = await tutorSkillsApi(signal).save(id, { markdown, enabled, revision })
      if (!signal.aborted) skills.value = result.skills
    } catch (error) {
      if (!signal.aborted) await load()
      throw error
    }
  }, undefined, 'tutorSkillSaveError')
}

function exportSkill(skill: TutorSkill) {
  const url = URL.createObjectURL(new Blob([skill.markdown], { type: 'text/markdown;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'SKILL.md'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url))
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
            <span>{{ i18n.t('tutorSkillUpdated', { date: dates.format(skill.updatedAt) }) }}</span>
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

    <TutorSkillDialog v-if="editing !== undefined" :skill="editing" @close="editing = undefined" @saved="saved" @denied="emit('denied')" />
  </section>
</template>
