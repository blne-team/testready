import { createRouter, createWebHashHistory } from 'vue-router'

/**
 * How the application shell frames a page: `page` is a centered reading column, `tool` a wider working column,
 * `canvas` a full-screen study surface without the footer, and `dashboard` the staff workspace with its sidebar.
 */
export type AppLayout = 'page' | 'tool' | 'canvas' | 'dashboard'

declare module 'vue-router' {
  interface RouteMeta {
    layout?: AppLayout
  }
}

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: '/exams' },
    { path: '/exams', name: 'catalog', component: () => import('@/features/catalog/CatalogView.vue') },
    { path: '/learning/personal/:personalSpaceId/canvas/:personalCanvasId', name: 'learning-personal-canvas', component: () => import('@/features/learning/LearningView.vue'), meta: { layout: 'canvas' } },
    { path: '/learning/personal/:personalSpaceId', name: 'learning-personal-space', component: () => import('@/features/learning/LearningView.vue') },
    { path: '/learning/spaces/:spaceId', name: 'learning-space', component: () => import('@/features/learning/LearningView.vue') },
    { path: '/learning', name: 'learning', component: () => import('@/features/learning/LearningView.vue') },
    { path: '/learning/:id', name: 'learning-lesson', component: () => import('@/features/learning/LearningView.vue'), meta: { layout: 'canvas' } },
    { path: '/my-practice/:id?', name: 'my-practice', component: () => import('@/features/practice/PracticeView.vue') },
    { path: '/mine', name: 'mine', redirect: { name: 'practice-records' } },
    { path: '/mine/settings', name: 'settings', component: () => import('@/features/account/SettingsView.vue') },
    { path: '/mine/records', name: 'practice-records', component: () => import('@/features/practice/PracticeView.vue'), props: { historyOnly: true } },
    {
      path: '/staff', redirect: '/manager', component: () => import('./StaffWorkspace.vue'),
      children: [
        { path: '/manager', name: 'manager', component: () => import('@/features/manage/ManagerView.vue'), meta: { layout: 'dashboard' } },
        { path: '/manager/ai', name: 'manager-ai', component: () => import('@/features/ai-settings/AiSettingsView.vue'), meta: { layout: 'dashboard' } },
        { path: '/manager/ai/groups', name: 'manager-ai-groups', component: () => import('@/features/ai-settings/AiAssignmentsView.vue'), meta: { layout: 'dashboard' } },
        { path: '/manager/data/retention', name: 'manager-retention', component: () => import('@/features/data-privacy/RetentionView.vue'), meta: { layout: 'dashboard' } },
        { path: '/manager/data/tutor-reports', name: 'manager-tutor-reports', component: () => import('@/features/data-privacy/TutorReportsView.vue'), meta: { layout: 'dashboard' } },
        { path: '/generate', name: 'generate', component: () => import('@/features/generate/GenerateView.vue'), meta: { layout: 'tool' } },
        { path: '/search', name: 'search', component: () => import('@/features/search/SearchHomeView.vue'), meta: { layout: 'tool' } },
        { path: '/search/text', name: 'search-text', component: () => import('@/features/search/TextSearchView.vue'), meta: { layout: 'tool' } },
        { path: '/search/photo', name: 'search-photo', component: () => import('@/features/search/PhotoSearchView.vue'), meta: { layout: 'tool' } },
      ],
    },
    { path: '/privacy', name: 'privacy', component: () => import('@/features/account/PolicyView.vue'), props: { kind: 'privacy' } },
    { path: '/terms', name: 'terms', component: () => import('@/features/account/PolicyView.vue'), props: { kind: 'terms' } },
    { path: '/:pathMatch(.*)*', redirect: '/exams' },
  ],
})


export default router
