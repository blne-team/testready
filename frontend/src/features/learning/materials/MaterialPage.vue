<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, useTemplateRef } from 'vue'
import { useRoute } from 'vue-router'
import { ExternalLink } from '@lucide/vue'
import { materialViewOf, transcribedView, viewerPage, type LearnerMaterial, type Material, type MaterialSection } from '@testready/shared'
import LockedNotice from '@/app/LockedNotice.vue'
import { materialFileUrl, readMaterial, readPublishedMaterial } from '@/app/materials'
import ReadState from '@/app/ReadState.vue'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import PageFrame from '@/ui/PageFrame.vue'
import { Button } from '@/ui/components/button'
import { materialLanguage } from '@/ui/materialLanguage'
import MaterialOriginal from './MaterialOriginal.vue'
import MaterialSections from './MaterialSections.vue'

/**
 * A study material of a course in the reader: its original (a PDF or a presentation page by page, audio and video to play
 * from a section's moment, any original to open or save) and its text by sections. An address that names a section in
 * `section` opens at it.
 */
const props = defineProps<{ materialId: string }>()
const route = useRoute()
const i18n = useI18nStore()
const found = shallowRef<LearnerMaterial>()
const material = shallowRef<Material>()
const { message, failure, run } = useRequestTask()
const current = computed(() => typeof route.query.section === 'string' ? route.query.section : undefined)
/** The page of the original shown: at first the one the section the reader came for is on. */
const page = ref(1)
const load = () => run(async signal => {
  const { material: published } = await readPublishedMaterial(props.materialId, signal)
  const read = published.locked ? undefined : await readMaterial({ materialId: published.id, revision: published.revision }, signal)
  if (signal.aborted) return
  const index = read?.sections.findIndex(section => section.id === current.value) ?? -1
  page.value = read && index >= 0 ? viewerPage(read, read.sections[index]!, index) : 1
  material.value = read
  found.value = published
}, 'requestLoadFailed')
onMounted(load)

const original = useTemplateRef<InstanceType<typeof MaterialOriginal>>('original')
const view = computed(() => material.value?.file ? materialViewOf(material.value.file.type) : undefined)
const src = computed(() => found.value && materialFileUrl({ materialId: found.value.id, revision: found.value.revision }))
const play = (section: MaterialSection) => { if (section.start !== undefined) original.value?.play(section.start) }
const trail = computed(() => [{ to: { name: 'explore' }, label: i18n.t('navExplore') },
  ...found.value ? [{ to: { name: 'course', params: { courseId: found.value.collection.id } }, label: found.value.collection.title }] : []])
</script>

<template>
  <PageFrame width="reading" :trail="trail" :title="found?.title" :description="found?.edition" content>
    <template v-if="material" #actions>
      <Button v-if="material.file && !transcribedView(view)" as-child variant="outline" size="sm" class="pointer-coarse:h-11">
        <a :href="src" target="_blank" rel="noopener">{{ i18n.t('materialFileOpen') }}<ExternalLink aria-hidden="true" /></a>
      </Button>
      <Button v-if="material.sourceUrl" as-child variant="ghost" size="sm" class="pointer-coarse:h-11">
        <a :href="material.sourceUrl" target="_blank" rel="noopener noreferrer">{{ i18n.t('lectureOriginalSource') }}<ExternalLink aria-hidden="true" /></a>
      </Button>
    </template>
    <ReadState v-slot="{ value }" :value="found" :message="failure?.status === 404 ? 'materialUnavailable' : message" @retry="load">
      <LockedNotice v-if="value.locked" :item="value.id" :locked="value.locked" @opened="load" />
      <template v-else-if="material">
        <MaterialOriginal v-if="view && src" ref="original" v-model:page="page" :src="src" :view="view" />
        <MaterialSections :sections="material.sections" :current="current" :playable="transcribedView(view)" v-bind="materialLanguage(material.own)" @play="play" />
      </template>
    </ReadState>
  </PageFrame>
</template>
