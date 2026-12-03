import { createRouter, createWebHashHistory } from 'vue-router'

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: '/exams' },
    { path: '/exams', name: 'catalog', component: () => import('@/views/CatalogView.vue') },
    { path: '/exams/:slug/sample', redirect: to => ({ name: 'my-practice', query: { set: to.params.slug, locale: to.query.locale } }) },
    { path: '/learning/personal/:personalSpaceId/canvas/:personalCanvasId', name: 'learning-personal-canvas', component: () => import('@/views/LearningView.vue') },
    { path: '/learning/personal/:personalSpaceId', name: 'learning-personal-space', component: () => import('@/views/LearningView.vue') },
    { path: '/learning/spaces/:spaceId', name: 'learning-space', component: () => import('@/views/LearningView.vue') },
    { path: '/learning/:id?', name: 'learning', component: () => import('@/views/LearningView.vue') },
    { path: '/my-practice/:id?', name: 'my-practice', component: () => import('@/views/HostedPracticeView.vue') },
    { path: '/mine', name: 'mine', redirect: { name: 'practice-records' } },
    { path: '/mine/settings', name: 'settings', component: () => import('@/views/SettingsView.vue') },
    { path: '/mine/records', name: 'practice-records', component: () => import('@/views/HostedPracticeView.vue'), props: { historyOnly: true } },
    {
      path: '/staff', redirect: '/manager', component: () => import('@/components/workspace/StaffWorkspace.vue'),
      children: [
        { path: '/manager', name: 'manager', component: () => import('@/views/ManagerView.vue') },
        { path: '/manager/ai', name: 'manager-ai', component: () => import('@/views/HostedAiSettingsView.vue') },
        { path: '/manager/ai/groups', name: 'manager-ai-groups', component: () => import('@/views/HostedAiAssignmentsView.vue') },
        { path: '/manager/ai/reports', name: 'manager-ai-reports', component: () => import('@/views/PracticeTutorReportsView.vue') },
        { path: '/generate', name: 'generate', component: () => import('@/views/HostedGenerateView.vue') },
        { path: '/search', name: 'search', component: () => import('@/views/SearchHomeView.vue') },
        { path: '/search/text', name: 'search-text', component: () => import('@/views/TextSearchView.vue') },
        { path: '/search/photo', name: 'search-photo', component: () => import('@/views/PhotoSearchView.vue') },
      ],
    },
    { path: '/privacy', name: 'privacy', component: () => import('@/views/PolicyView.vue'), props: { kind: 'privacy' } },
    { path: '/terms', name: 'terms', component: () => import('@/views/PolicyView.vue'), props: { kind: 'terms' } },
    { path: '/:pathMatch(.*)*', redirect: '/exams' },
  ],
})

router.beforeEach(to => to.name === 'manager' && to.query.section === 'ai' ? { name: 'manager-ai' } : undefined)

export default router
