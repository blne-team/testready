<script setup lang="ts">
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Trash2 } from '@lucide/vue'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import LearningLoadNotice from './LearningLoadNotice.vue'
import MaterialSections from './MaterialSections.vue'
import { learning } from './api'
import { useLearningAccess, useLearningOverview } from './learningContext'
import { useLearningStore } from './store'
import { overviewRoute } from './routes'
import { useLearningResource } from './useLearningResource'

const route = useRoute()
const router = useRouter()
const i18n = useI18nStore()
const store = useLearningStore()
const overview = useLearningOverview()
const { canUseBoards } = useLearningAccess()
const id = route.params.id as string
const learningId = overview.value.id
const { data, message, failure, load } = useLearningResource(signal => learning.material(learningId, id, signal), 'learningMaterialError')
const { run, busy, message: removeError } = useRequestTask()
const removing = ref(false)

function remove() {
  return run(async signal => {
    await learning.removeMaterial(learningId, id, signal)
    if (signal.aborted) return
    store.removeMaterial(learningId, id)
    await router.replace(overviewRoute(learningId))
  }, undefined, 'learningMaterialError')
}
</script>

<template>
  <article v-if="data" class="grid max-w-3xl gap-5">
    <header class="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
      <h1 class="text-3xl font-semibold tracking-tight wrap-anywhere" dir="auto">{{ data.material.title }}</h1>
      <Button v-if="canUseBoards" variant="outline" size="sm" :disabled="busy" @click="removing = true">
        <Trash2 aria-hidden="true" />{{ i18n.t('learningMaterialRemove') }}
      </Button>
    </header>
    <MaterialSections :sections="data.material.sections" />
    <ConfirmAction destructive v-model:open="removing" :title="i18n.t('learningDeleteNamed', { title: data.material.title })"
      :description="i18n.t('learningMaterialRemoveDescription')" :confirm-label="i18n.t('learningMaterialRemove')" :busy="busy"
      :error="removeError && i18n.t(removeError)" @confirm="remove" />
  </article>
  <LearningLoadNotice v-else :unavailable="failure?.status === 404" :message="message" @retry="load" />
</template>
