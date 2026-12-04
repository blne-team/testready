import pluginVue from 'eslint-plugin-vue'
import tseslint from 'typescript-eslint'

/**
 * Design-system guard (`pnpm lint:ui`). Pages are built from shadcn-vue components in src/ui/components, lucide icons
 * and the theme tokens in src/ui/theme.css. These rules keep the legacy Material component classes, heroicons,
 * inline styles and raw --md-* colour values from coming back.
 */

/** Pages not yet moved to the design system. Remove a file from this list when it is migrated; never add one. */
const legacyPages = [
  'src/app/AppShell.vue',
  'src/app/StaffWorkspace.vue',
  'src/features/account/PolicyView.vue',
  'src/features/account/SettingsView.vue',
  'src/features/catalog/CatalogView.vue',
  'src/features/data-privacy/RetentionView.vue',
  'src/features/data-privacy/TutorReportsView.vue',
  'src/features/generate/FileDropZone.vue',
  'src/features/generate/GenerateView.vue',
  'src/features/generate/GenerationQuestionTypes.vue',
  'src/features/generate/GenerationSelectors.vue',
  'src/features/generate/QuestionTable.vue',
  'src/features/learning/LearningCanvasEditor.vue',
  'src/features/learning/LearningSessions.vue',
  'src/features/learning/LearningSpacePanel.vue',
  'src/features/learning/LearningView.vue',
  'src/features/learning/LessonCanvasPanel.vue',
  'src/features/learning/PersonalCanvasPanel.vue',
  'src/features/learning/PersonalLearningHome.vue',
  'src/features/learning/PersonalLearningSpacePanel.vue',
  'src/features/learning/canvas/LearningCanvasStage.vue',
  'src/features/manage/AccountAccessPanel.vue',
  'src/features/manage/AccountActions.vue',
  'src/features/manage/CollectionDelegationEditor.vue',
  'src/features/manage/GroupDelegationEditor.vue',
  'src/features/manage/GroupMembersPanel.vue',
  'src/features/manage/LearningSourcePicker.vue',
  'src/features/manage/ManagerCollections.vue',
  'src/features/manage/ManagerGroupDirectory.vue',
  'src/features/manage/ManagerLearningSpaceEditor.vue',
  'src/features/manage/ManagerLessonEditor.vue',
  'src/features/manage/ManagerMaterialEditor.vue',
  'src/features/manage/ManagerResourceEditor.vue',
  'src/features/manage/ManagerTutorGuide.vue',
  'src/features/manage/ManagerView.vue',
  'src/features/manage/PermissionEditor.vue',
  'src/features/practice/PracticeView.vue',
  'src/features/search/PhotoSearchView.vue',
  'src/features/search/SearchComposer.vue',
  'src/features/search/SearchHomeView.vue',
  'src/features/search/SearchPanel.vue',
  'src/features/search/TextSearchView.vue',
  'src/tutor/TutorChat.vue',
  'src/tutor/TutorComposer.vue',
  'src/tutor/TutorMicrophone.vue',
  'src/tutor/TutorPanel.vue',
  'src/tutor/TutorReadAloud.vue',
  'src/tutor/TutorReply.vue',
  'src/tutor/TutorSubmissionNotice.vue',
  'src/ui/BaseSelect.vue',
  'src/ui/LessonMediaPlayer.vue',
]

export default [
  { ignores: ['src/ui/components/**'] },
  ...pluginVue.configs['flat/base'],
  { files: ['src/**/*.ts'], languageOptions: { parser: tseslint.parser } },
  { files: ['src/**/*.vue'], languageOptions: { parserOptions: { parser: tseslint.parser } } },
  {
    files: ['src/**/*.{ts,vue}'],
    ignores: legacyPages,
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['@heroicons/*'], message: 'Use @lucide/vue icons.' }] }],
      'vue/no-restricted-class': ['error', '/^btn-/', '/^input-outlined$/', '/^card-(elevated|outlined|filled)$/', '/^workspace-/', '/\\[rgb\\(var\\(--md-/'],
      'vue/no-static-inline-styles': ['error', { allowBinding: false }],
    },
  },
]
