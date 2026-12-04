import { createRouter, createWebHashHistory } from 'vue-router'

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: '/exams' },
    { path: '/exams', name: 'catalog', component: () => import('@/features/catalog/CatalogView.vue') },
    { path: '/learning/personal/:personalSpaceId/canvas/:personalCanvasId', name: 'learning-personal-canvas', component: () => import('@/features/learning/LearningView.vue') },
    { path: '/learning/personal/:personalSpaceId', name: 'learning-personal-space', component: () => import('@/features/learning/LearningView.vue') },
    { path: '/learning/spaces/:spaceId', name: 'learning-space', component: () => import('@/features/learning/LearningView.vue') },
    { path: '/learning/:id?', name: 'learning', component: () => import('@/features/learning/LearningView.vue') },
    { path: '/my-practice/:id?', name: 'my-practice', component: () => import('@/features/practice/PracticeView.vue') },
    { path: '/mine', name: 'mine', redirect: { name: 'practice-records' } },
    { path: '/mine/settings', name: 'settings', component: () => import('@/features/account/SettingsView.vue') },
    { path: '/mine/records', name: 'practice-records', component: () => import('@/features/practice/PracticeView.vue'), props: { historyOnly: true } },
    {
      path: '/staff', redirect: '/manager', component: () => import('./StaffWorkspace.vue'),
      children: [
        { path: '/manager', name: 'manager', component: () => import('@/features/manage/ManagerView.vue') },
        { path: '/manager/ai', name: 'manager-ai', component: () => import('@/features/ai-settings/AiSettingsView.vue') },
        { path: '/manager/ai/groups', name: 'manager-ai-groups', component: () => import('@/features/ai-settings/AiAssignmentsView.vue') },
        { path: '/manager/data/retention', name: 'manager-retention', component: () => import('@/features/data-privacy/RetentionView.vue') },
        { path: '/manager/data/tutor-reports', name: 'manager-tutor-reports', component: () => import('@/features/data-privacy/TutorReportsView.vue') },
        { path: '/generate', name: 'generate', component: () => import('@/features/generate/GenerateView.vue') },
        { path: '/search', name: 'search', component: () => import('@/features/search/SearchHomeView.vue') },
        { path: '/search/text', name: 'search-text', component: () => import('@/features/search/TextSearchView.vue') },
        { path: '/search/photo', name: 'search-photo', component: () => import('@/features/search/PhotoSearchView.vue') },
      ],
    },
    { path: '/privacy', name: 'privacy', component: () => import('@/features/account/PolicyView.vue'), props: { kind: 'privacy' } },
    { path: '/terms', name: 'terms', component: () => import('@/features/account/PolicyView.vue'), props: { kind: 'terms' } },
    { path: '/:pathMatch(.*)*', redirect: '/exams' },
  ],
})


export default router
