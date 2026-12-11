import { createRouter, createWebHashHistory, type RouteRecordRaw } from 'vue-router'

/**
 * How the application shell frames a page: `page` is a centered reading column, `tool` a wider working column,
 * `study` a full-height surface below the site header with no footer or phone navigation (the page supplies its own
 * controls), and `area` a full-width page that frames itself with its area's sidebar (Learning, Practice, the manager
 * workspace).
 */
type AppLayout = 'page' | 'tool' | 'study' | 'area'

declare module 'vue-router' {
  interface RouteMeta {
    authoring?: boolean
    managerSection?: 'collections'
    layout?: AppLayout
  }
}

function learningAuthoring(path: string, staff: boolean): RouteRecordRaw {
  return {
    path,
    component: () => import('@/features/learning/authoring/AuthoringView.vue'),
    props: route => ({ learningId: route.params.learningId, staff }),
    meta: { layout: 'area', authoring: true, ...(staff && { managerSection: 'collections' }) },
    children: [
      { path: '', name: staff ? 'manager-learning-edit' : 'learning-edit', component: () => import('@/features/learning/authoring/LearningEditor.vue') },
      { path: 'lectures/:lectureId', name: staff ? 'manager-lecture-edit' : 'learning-lecture-edit',
        component: () => import('@/features/learning/authoring/LectureEditorRoute.vue'), meta: { layout: 'study' } },
    ],
  }
}

const lectureRoute = () => import('@/features/learning/LearningLectureRoute.vue')
const boardRoute = () => import('@/features/learning/LearningBoardRoute.vue')

const router = createRouter({
  history: createWebHashHistory(),
  // Back and forward restore the scroll position, a link to a section of a page (`#/mine/settings#privacy-data`) scrolls
  // to it, and a new page starts at the top. A change of query only (an open chat, a tab) keeps the scroll position.
  scrollBehavior: (to, from, saved) => {
    if (saved) return saved
    const target = document.getElementById(to.hash.slice(1))
    if (target) return { el: target, top: Number.parseFloat(getComputedStyle(target).scrollMarginTop) || 0 }
    return to.path === from.path ? undefined : { top: 0 }
  },
  routes: [
    { path: '/', redirect: '/exams' },
    // An invitation or recovery link; the page takes the token out of the address as it opens.
    { path: '/join/:token?', name: 'join', component: () => import('@/features/account/JoinView.vue') },
    // Where an external provider's sign-in returns; the page reports the result and moves on to the page it started from.
    { path: '/signed-in', name: 'signed-in', component: () => import('@/features/account/ProviderReturnView.vue') },
    { path: '/connect', name: 'connect', component: () => import('@/features/account/ConnectView.vue') },
    {
      path: '/exams', component: () => import('@/features/exams/ExamAccess.vue'),
      children: [
        { path: '', name: 'exams', component: () => import('@/features/exams/ExamsView.vue') },
        { path: ':examId/attempts/:attemptId', name: 'exam-attempt', props: true,
          component: () => import('@/features/exams/ExamAttemptView.vue'), meta: { layout: 'study' } },
      ],
    },
    {
      path: '/learning', component: () => import('@/features/learning/LearningAccess.vue'), meta: { layout: 'area' },
      children: [
        { path: '', name: 'learning', component: () => import('@/features/learning/LearningLibrary.vue') },
        {
          path: ':learningId', component: () => import('@/features/learning/LearningView.vue'), props: true,
          children: [
            { path: '', name: 'learning-overview', component: () => import('@/features/learning/LearningOverviewPage.vue') },
            { path: 'records', name: 'learning-records', component: () => import('@/features/learning/LearningRecordsPage.vue') },
            { path: 'chats/:chatId?', name: 'learning-chat', component: () => import('@/features/learning/LearningChatPage.vue') },
            { path: 'materials/:key', name: 'learning-material', component: () => import('@/features/learning/LearningMaterialPage.vue') },
            { path: 'own-materials/:id', name: 'learning-own-material', component: () => import('@/features/learning/LearnerMaterialPage.vue') },
            { path: 'lectures/:lectureId', name: 'learning-lecture', component: lectureRoute, meta: { layout: 'study' } },
            { path: 'lectures/:lectureId/chats/:chatId', name: 'lecture-chat', component: lectureRoute, meta: { layout: 'study' } },
            { path: 'boards/:boardId', name: 'learning-board', component: boardRoute, meta: { layout: 'study' } },
            { path: 'boards/:boardId/chats/:chatId', name: 'board-chat', component: boardRoute, meta: { layout: 'study' } },
          ],
        },
        learningAuthoring(':learningId/edit', false),
      ],
    },
    { path: '/my-practice/:id?', name: 'my-practice', component: () => import('@/features/practice/PracticeView.vue'), meta: { layout: 'area' } },
    { path: '/mine/settings', name: 'settings', component: () => import('@/features/account/SettingsView.vue') },
    { path: '/mine/records', name: 'practice-records', component: () => import('@/features/practice/PracticeView.vue'), props: { historyOnly: true }, meta: { layout: 'area' } },
    {
      path: '/staff', redirect: '/manager', component: () => import('./StaffWorkspace.vue'),
      children: [
        { path: '/manager', name: 'manager', component: () => import('@/features/manage/ManagerView.vue'), meta: { layout: 'area' } },
        {
          // A collection's tab is part of its path; the learning feature supplies the Learnings tab through a named view.
          path: '/manager/collections/:id/:tab(exams|materials|learnings|preview|settings)?',
          component: () => import('@/features/manage/ManagerView.vue'), meta: { layout: 'area', managerSection: 'collections' },
          children: [
            { path: '', name: 'manager-collection', components: { learnings: () => import('@/features/learning/CollectionLearnings.vue') } },
          ],
        },
        learningAuthoring('/manager/learnings/:learningId/edit', true),
        { path: '/manager/ai', name: 'manager-ai', component: () => import('@/features/ai-settings/AiSettingsView.vue'), meta: { layout: 'area' } },
        { path: '/manager/ai/groups', name: 'manager-ai-groups', component: () => import('@/features/ai-settings/AiAssignmentsView.vue'), meta: { layout: 'area' } },
        { path: '/manager/ai/skills', name: 'manager-tutor-skills', component: () => import('@/features/tutor-skills/TutorSkillsView.vue'), meta: { layout: 'area' } },
        { path: '/manager/data/retention', name: 'manager-retention', component: () => import('@/features/data-privacy/RetentionView.vue'), meta: { layout: 'area' } },
        { path: '/manager/data/tutor-reports', name: 'manager-tutor-reports', component: () => import('@/features/data-privacy/TutorReportsView.vue'), meta: { layout: 'area' } },
        { path: '/manager/site/languages', name: 'manager-languages', component: () => import('@/features/site-settings/LanguagesView.vue'), meta: { layout: 'area' } },
        { path: '/manager/site/sign-in', name: 'manager-sign-in', component: () => import('@/features/site-settings/SignInView.vue'), meta: { layout: 'area' } },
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
