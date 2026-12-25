<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ExternalLink } from '@lucide/vue'
import { materialViewOf, transcribedView, viewerPage, type MaterialSection } from '@testready/shared'
import { useRead } from '@/app/requests/data'
import LockedNotice from '@/app/access/LockedNotice.vue'
import { materialFileUrl, publishedMaterial } from '@/app/content/materials'
import ReadState from '@/app/requests/ReadState.vue'
import { useI18nStore } from '@/i18n/store'
import PageFrame from '@/ui/page/PageFrame.vue'
import { Button } from '@/ui/components/button'
import { materialLanguage } from '@/ui/text/materialLanguage'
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
const { value: read, message, failure, retry } = useRead(() => publishedMaterial(props.materialId))
const found = computed(() => read.value?.published)
const material = computed(() => read.value?.material)
const current = computed(() => typeof route.query.section === 'string' ? route.query.section : undefined)
/** The page of the original shown: at first the one the section the reader came for is on. */
const page = ref(1)
watch(() => material.value?.revision, () => {
  const index = material.value?.sections.findIndex(section => section.id === current.value) ?? -1
  page.value = index >= 0 ? viewerPage(material.value!, material.value!.sections[index]!, index) : 1
}, { immediate: true })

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
    <ReadState v-slot="{ value }" :value="found" :message="failure?.status === 404 ? 'materialUnavailable' : message" @retry="retry">
      <LockedNotice v-if="value.locked" :item="value.id" :locked="value.locked" />
      <template v-else-if="material">
        <MaterialOriginal v-if="view && src" ref="original" v-model:page="page" :src="src" :view="view" />
        <MaterialSections :sections="material.sections" :current="current" :playable="transcribedView(view)" v-bind="materialLanguage(material.own)" @play="play" />
      </template>
    </ReadState>
  </PageFrame>
</template>
