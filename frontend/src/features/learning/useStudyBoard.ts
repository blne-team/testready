import { computed, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { LearnerMaterial, LearningMaterial } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import type LearningCanvasEditor from './LearningCanvasEditor.vue'
import { learning, studyCanvas } from './api'
import type { SlideLocation } from './canvas/slide-decks'
import { materialKey } from './materialKey'
import { boardRoute, lectureRoute } from './routes'
import { useStudyChat } from './useStudyChat'

type StudyChatOptions = Parameters<typeof useStudyChat>[0]

export function useStudyBoard(
  connection: ReturnType<typeof studyCanvas>,
  sections: () => LearningMaterial[],
  options: Omit<StudyChatOptions, 'boardSelection' | 'onOpen' | 'anchor'> & { anchor: NonNullable<StudyChatOptions['anchor']> },
) {
  const route = useRoute()
  const router = useRouter()
  const i18n = useI18nStore()
  const editor = ref<InstanceType<typeof LearningCanvasEditor>>()
  const tutorOpen = ref(typeof route.params.chatId === 'string')
  const sectionKeys = ref<string[]>([])
  const openedMaterials = shallowRef<LearnerMaterial[]>([])
  const materialsTask = useRequestTask()
  const openedSections = computed(() => {
    const available = new Map(sections().map(section => [materialKey(section), section]))
    return sectionKeys.value.flatMap(key => available.get(key) ?? [])
  })
  const openedKeys = computed(() => [...sectionKeys.value, ...openedMaterials.value.map(material => material.id)])
  const selectionCount = computed(() => editor.value?.selectedItems().length ?? 0)
  const { anchor, learningId } = options
  const link = (id?: string) => 'lectureId' in anchor
    ? lectureRoute(learningId, anchor.lectureId, id)
    : boardRoute(learningId, anchor.boardId, id)
  const chat = useStudyChat({
    ...options,
    boardSelection: async attachImage => await editor.value?.tutorSelection(attachImage) ?? null,
    onOpen: id => void router.replace(link(id)),
  })

  watch(() => route.params.chatId, (id, previous) => {
    if (typeof id !== 'string') {
      if (previous && chat.openId.value) tutorOpen.value = false
      return
    }
    tutorOpen.value = true
    if (id !== chat.openId.value) chat.open(id)
  }, { immediate: true })
  watch(tutorOpen, open => {
    if (!open && typeof route.params.chatId === 'string') void router.replace(link())
  })

  function toggleSection(section: LearningMaterial, open: boolean) {
    const key = materialKey(section)
    sectionKeys.value = sectionKeys.value.filter(id => id !== key)
    if (open) sectionKeys.value.push(key)
  }

  function toggleMaterial(id: string, open: boolean) {
    if (!open) {
      openedMaterials.value = openedMaterials.value.filter(material => material.id !== id)
      return
    }
    if (openedMaterials.value.some(material => material.id === id)) {
      editor.value?.focusReading()
      return
    }
    void materialsTask.run(async signal => {
      const { material } = await learning.material(options.learningId, id, signal)
      if (!signal.aborted) openedMaterials.value = [...openedMaterials.value, material]
    }, undefined, 'learningMaterialError')
  }

  function showSlides(section: LearningMaterial) {
    editor.value?.showSlides({ materialId: section.materialId, revision: section.revision, page: section.page ?? 1 }, section.title)
  }

  function askSlide(slide: SlideLocation) {
    tutorOpen.value = true
    chat.startNew(slide)
  }

  function askSelection() {
    editor.value?.finishEditing()
    tutorOpen.value = true
    chat.focus()
  }

  async function saveToCanvas(output: string, action: 'note' | 'drawing') {
    const kept = !!await editor.value?.keepTutorOutput(output, action)
    if (kept && action === 'drawing') chat.dismissCanvas(output)
    return kept
  }

  async function discardDrawing(output: string) {
    const discarded = !!await editor.value?.discardTutorDrawing(output)
    if (discarded) chat.dismissCanvas(output, true)
    return discarded
  }

  return {
    editor, tutorOpen, chat, selectionCount, openedKeys, openedSections, openedMaterials,
    toggleSection, toggleMaterial, showSlides, askSlide, askSelection, saveToCanvas, discardDrawing,
    materialError: materialsTask.message,
    transcribe: (audio: Blob, signal: AbortSignal) => connection.transcribe(i18n.locale, audio, signal),
  }
}
