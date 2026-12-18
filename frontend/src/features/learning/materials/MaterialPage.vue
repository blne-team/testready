<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ExternalLink, Trash2 } from '@lucide/vue'
import { materialViewOf, pagedView, transcribedView, viewerPage, type MaterialSection } from '@testready/shared'
import { materialFileUrl, readMaterial } from '@/app/materials'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { materialLanguage } from '@/ui/materialLanguage'
import { Button } from '@/ui/components/button'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import LearningLoadNotice from '../LearningLoadNotice.vue'
import MaterialPages from './MaterialPages.vue'
import MaterialSections from './MaterialSections.vue'
import { learning } from '../api'
import { useLearningAccess, useLearningOverview } from '../learningContext'
import { useLearningStore } from '../store'
import { overviewRoute } from '../routes'
import { useLearningResource } from '../useLearningResource'

/**
 * A material of the learning in the reader, at the revision the learning cites or the learner's own: its details, its
 * original (a PDF or a presentation page by page, at the page of the section the reader came for; audio and video to play
 * from a section's moment; any original to open or save), and its sections, with the one the reader came for in view. The learner removes a material of their own here.
 */
const route = useRoute()
const router = useRouter()
const i18n = useI18nStore()
const store = useLearningStore()
const overview = useLearningOverview()
const { canUseBoards } = useLearningAccess()
const learningId = overview.value.id
const shown = { materialId: route.params.materialId as string, revision: Number(route.params.revision) }
const current = route.params.sectionId as string | undefined
const { data: material, message, failure, load } = useLearningResource(signal => readMaterial(shown, signal), 'learningMaterialError')
const { run, busy, message: removeError } = useRequestTask()
const removing = ref(false)
const player = useTemplateRef<HTMLMediaElement>('player')
const view = computed(() => material.value?.file ? materialViewOf(material.value.file.type) : undefined)
const paged = computed(() => pagedView(view.value) ? view.value : undefined)
/** The page of the original shown: the one the section the reader came for is on, else the first. */
const page = ref(1)
watch(material, read => {
  const index = read && current ? read.sections.findIndex(section => section.id === current) : -1
  page.value = read && index >= 0 ? viewerPage(read, read.sections[index]!, index) : 1
}, { immediate: true })
const language = computed(() => materialLanguage(material.value?.own))

function play(section: MaterialSection) {
  if (!player.value || section.start === undefined) return
  player.value.currentTime = section.start / 1000
  void player.value.play()
}

function remove() {
  return run(async signal => {
    await learning.removeMaterial(learningId, shown.materialId, signal)
    if (signal.aborted) return
    store.removeMaterial(learningId, shown.materialId)
    await router.replace(overviewRoute(learningId))
  }, 'learningMaterialError')
}
</script>

<template>
  <article v-if="material" class="grid max-w-3xl gap-5">
    <header class="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
      <div class="min-w-0" v-bind="language">
        <h1 class="text-3xl font-semibold tracking-tight wrap-anywhere">{{ material.title }}</h1>
        <p v-if="material.edition" class="mt-1 text-sm text-muted-foreground">{{ material.edition }}</p>
      </div>
      <div class="flex flex-wrap gap-2">
        <Button v-if="material.file && view && !transcribedView(view)" as-child variant="outline" size="sm">
          <a :href="materialFileUrl(shown)" target="_blank" rel="noopener">{{ i18n.t('materialFileOpen') }}<ExternalLink aria-hidden="true" /></a>
        </Button>
        <Button v-if="material.sourceUrl" as-child variant="ghost" size="sm">
          <a :href="material.sourceUrl" target="_blank" rel="noopener noreferrer">{{ i18n.t('lectureOriginalSource') }}<ExternalLink aria-hidden="true" /></a>
        </Button>
        <Button v-if="material.own && canUseBoards" variant="outline" size="sm" :disabled="busy" @click="removing = true">
          <Trash2 aria-hidden="true" />{{ i18n.t('learningMaterialRemove') }}
        </Button>
      </div>
    </header>
    <MaterialPages v-if="paged" v-model:page="page" :src="materialFileUrl(shown)" :view="paged" />
    <video v-else-if="view === 'video'" ref="player" :src="materialFileUrl(shown)" controls preload="metadata" class="w-full rounded-md bg-media-backdrop" />
    <audio v-else-if="view === 'audio'" ref="player" :src="materialFileUrl(shown)" controls preload="metadata" class="w-full" />
    <MaterialSections :sections="material.sections" :current="current" :playable="view === 'audio' || view === 'video'" v-bind="language" @play="play" />
    <ConfirmAction v-if="material.own" v-model:open="removing" destructive :title="i18n.t('learningDeleteNamed', { title: material.title })"
      :description="i18n.t('learningMaterialRemoveDescription')" :confirm-label="i18n.t('learningMaterialRemove')" :busy="busy"
      :error="removeError && i18n.t(removeError)" @confirm="remove" />
  </article>
  <LearningLoadNotice v-else :unavailable="failure?.status === 404" :message="message" @retry="load" />
</template>
