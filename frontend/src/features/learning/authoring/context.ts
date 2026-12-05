import { computed, inject, provide, type InjectionKey, type Ref } from 'vue'
import type { LearningWorkspace } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { editorRoute, managerCollectionRoute } from '../routes'

const workspaceKey: InjectionKey<Ref<LearningWorkspace | undefined>> = Symbol('authoring workspace')

export function provideAuthoringWorkspace(workspace: Ref<LearningWorkspace | undefined>) {
  provide(workspaceKey, workspace)
}

export function useAuthoringWorkspace() {
  const workspace = inject(workspaceKey)!
  return computed({
    get: () => workspace.value!,
    set: value => { workspace.value = value },
  })
}

export function useAuthoringTrail(workspace: Ref<LearningWorkspace | undefined>) {
  const i18n = useI18nStore()
  const home = computed(() => {
    const entry = workspace.value?.learning
    return entry && !entry.owned
      ? { label: i18n.t('navManage'), to: managerCollectionRoute(entry.collectionId) }
      : { label: i18n.t('learningTitle'), to: { name: 'learning' } }
  })
  const editorTrail = computed(() => {
    const entry = workspace.value!.learning
    return [home.value, { label: entry.title, to: editorRoute(entry.id, !entry.owned), lang: i18n.contentLocale }]
  })
  return { home, editorTrail }
}
