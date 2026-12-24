import { createRouter, createWebHashHistory, type RouteComponent, type RouteLocationNormalizedLoaded, type RouteMeta, type RouteRecordRaw } from 'vue-router'
import { firstManagerSection, learnerAccess, managerAccess, managerSection, modelPanels, signedIn, type ManagerSectionId, type PageAccess } from './navigation'
import { accountPages } from '@testready/shared'
import { samePlace } from './place'
import { useHostedSession } from './session'
import type { TextKey } from '@/i18n/messages'

/**
 * How the application shell frames a page: `page` is a centered reading column, `tool` a wider working column,
 * `study` a full-height surface below the site header with no footer or phone navigation (the page supplies its own
 * controls), `bare` the page alone, which the site's own browser takes a picture of, and `area` a full-width page that frames itself with its area's sidebar (Learning, Practice, the manager
 * workspace).
 */
type AppLayout = 'page' | 'tool' | 'study' | 'area' | 'bare'

declare module 'vue-router' {
  interface RouteMeta {
    layout?: AppLayout
    /** Who may open the page; a page without it is open to everyone. The shell's `AccessGate` enforces it. */
    access?: PageAccess
    /** Why a signed-out visitor is asked to sign in, when the page says more than that it needs an account. */
    signInPrompt?: TextKey
    /** The page writes with the account's AI model, so it opens only once the account has one. */
    requiresModel?: boolean
    /** A key of its own for a page that starts over for each record it opens, beside the account's grants. */
    viewKey?: (route: RouteLocationNormalizedLoaded) => string
    /** The manager-workspace section the page belongs to, which its sidebar and breadcrumb mark. */
    section?: ManagerSectionId
  }
}

/** A manager-workspace section's page: framed as an area, marked in the sidebar, and open to the staff its section admits. */
const section = (id: ManagerSectionId) => ({ layout: 'area', section: id, access: managerSection(id).access }) as const
const learningKey = (route: RouteLocationNormalizedLoaded) => String(route.params.learningId ?? '')

function learningAuthoring(path: string, staff: boolean): RouteRecordRaw {
  return {
    path,
    component: () => import('@/features/learning/authoring/AuthoringView.vue'),
    props: route => ({ learningId: route.params.learningId, staff }),
    meta: { ...(staff ? section('collections') : { layout: 'area', access: learnerAccess('learning.create') }), viewKey: learningKey },
    children: [
      { path: '', name: staff ? 'manager-learning-edit' : 'learning-edit', component: () => import('@/features/learning/authoring/LearningEditor.vue') },
      { path: 'lectures/:lectureId', name: staff ? 'manager-lecture-edit' : 'learning-lecture-edit',
        component: () => import('@/features/learning/authoring/LectureEditorRoute.vue'), meta: { layout: 'study' } },
    ],
  }
}

/** The manager sections that share the workspace snapshot of groups and collections (`ManagerView`). */
const managerView = () => import('@/features/manage/ManagerView.vue')

/**
 * A place in a learning with its tutor: one record whose page stays while one of its conversations opens or closes,
 * which a child names in the address (`chats/:chatId`). Leaving the place leaves the record; opening a conversation does not.
 */
function learningPlace(path: string, names: { place: string; conversation: string }, component: () => Promise<{ default: RouteComponent }>, meta?: RouteMeta): RouteRecordRaw {
  return {
    path, component, meta,
    // The children only name the address with and without a conversation: they render nothing of their own.
    children: [{ path: '', name: names.place, components: {} }, { path: 'chats/:chatId', name: names.conversation, components: {} }],
  }
}

const modelViews = {
  'manager-ai': () => import('@/features/ai-settings/AiProfileList.vue'),
  'manager-ai-keys': () => import('@/features/ai-settings/AiCredentialList.vue'),
  'manager-ai-media': () => import('@/features/ai-settings/AiMediaSettings.vue'),
  'manager-ai-prompt': () => import('@/features/ai-settings/AiSystemPrompt.vue'),
  'manager-ai-allowance': () => import('@/features/ai-settings/AiDailyAllowance.vue'),
}

const router = createRouter({
  history: createWebHashHistory(),
  // Back and forward restore the scroll position, a link to a section of a page (`#/mine/settings#privacy-data`) scrolls
  // to it, and a new page starts at the top. A change of query only (a tab) or of a place's open conversation keeps the
  // scroll position.
  scrollBehavior: (to, from, saved) => {
    if (saved) return saved
    const target = document.getElementById(to.hash.slice(1))
    if (target) return { el: target, top: Number.parseFloat(getComputedStyle(target).scrollMarginTop) || 0 }
    return to.path === from.path || samePlace(to, from) ? undefined : { top: 0 }
  },
  routes: [
    { path: '/', redirect: '/exams' },
    // An invitation or recovery link; the page takes the token out of the address as it opens.
    { path: `${accountPages.join}/:token?`, name: 'join', component: () => import('@/features/account/JoinView.vue') },
    // Where an external provider's sign-in returns; the page reports the result and moves on to the page it started from.
    { path: accountPages.signedIn, name: 'signed-in', component: () => import('@/features/account/ProviderReturnView.vue') },
    // An agent's request to connect, which the signed-in person allows or denies.
    { path: accountPages.connect, name: 'connect', component: () => import('@/features/account/ConnectView.vue'),
      meta: { access: signedIn, signInPrompt: 'agentConnectSignIn' } },
    // The frames of a draft lesson's page an agent looks at, drawn for the site's own browser.
    { path: accountPages.lessonView, name: 'lesson-view', component: () => import('@/features/learning/authoring/LessonViewPage.vue'), meta: { layout: 'bare' } },
    {
      path: '/exams', meta: { access: learnerAccess('practice.read') },
      children: [
        { path: '', name: 'exams', component: () => import('@/features/exams/ExamsView.vue') },
        { path: ':examId/attempts/:attemptId', name: 'exam-attempt', props: true, component: () => import('@/features/exams/ExamAttemptView.vue'),
          meta: { layout: 'study', viewKey: route => String(route.params.attemptId) } },
      ],
    },
    {
      path: '/learning', meta: { layout: 'area', access: learnerAccess('learning.read') },
      children: [
        { path: '', name: 'learning', component: () => import('@/features/learning/library/LearningLibrary.vue') },
        {
          // Each learning starts its page over, as its own record.
          path: ':learningId', component: () => import('@/features/learning/LearningView.vue'), props: true, meta: { viewKey: learningKey },
          children: [
            learningPlace('', { place: 'learning-overview', conversation: 'overview-chat' }, () => import('@/features/learning/LearningOverviewPage.vue')),
            { path: 'records', name: 'learning-records', component: () => import('@/features/learning/records/LearningRecordsPage.vue') },
            { path: 'materials/:materialId/:revision/:sectionId?', name: 'learning-material', component: () => import('@/features/learning/materials/MaterialPage.vue') },
            learningPlace('lectures/:lectureId', { place: 'learning-lecture', conversation: 'lecture-chat' },
              () => import('@/features/learning/lectures/LearningLectureRoute.vue'), { layout: 'study' }),
            learningPlace('boards/:boardId', { place: 'learning-board', conversation: 'board-chat' },
              () => import('@/features/learning/boards/LearningBoardRoute.vue'), { layout: 'study', access: learnerAccess('learning.boards') }),
          ],
        },
        learningAuthoring(':learningId/edit', false),
      ],
    },
    { path: '/my-practice/:id?', name: 'my-practice', component: () => import('@/features/practice/PracticeView.vue'),
      meta: { layout: 'area', access: learnerAccess('practice.read') } },
    // Practice records stay open to every signed-in account after practice access ends.
    { path: '/mine/records', name: 'practice-records', component: () => import('@/features/practice/PracticeView.vue'), props: { historyOnly: true },
      meta: { layout: 'area', access: signedIn } },
    { path: '/mine/settings', name: 'settings', component: () => import('@/features/account/SettingsView.vue'), meta: { access: signedIn } },
    { path: '/generate', name: 'generate', component: () => import('@/features/generate/GenerateView.vue'),
      meta: { layout: 'tool', access: learnerAccess('ai.generate'), requiresModel: true } },
    { path: '/search', name: 'search', component: () => import('@/features/search/SearchView.vue'), meta: { layout: 'tool', access: learnerAccess('catalog.search') } },
    {
      // The workspace's own address opens the first section the account can use (see the guard below).
      path: '/manager', name: 'manager', component: () => import('./ManagerLayout.vue'), meta: { layout: 'area', access: managerAccess },
      children: [
        { path: 'collections', name: 'manager-collections', component: managerView, meta: section('collections') },
        {
          // A collection's tab and the record open in it are part of its path; the learning feature supplies the Learnings
          // tab through a named view.
          path: 'collections/:id/:tab(practice|exams|materials|learnings|preview|settings)?/:item?', component: managerView, meta: section('collections'),
          children: [
            { path: '', name: 'manager-collection', components: { learnings: () => import('@/features/learning/library/CollectionLearnings.vue') } },
          ],
        },
        { path: 'users/:accountId?', name: 'manager-users', component: managerView, meta: section('users') },
        { path: 'groups/:groupId?', name: 'manager-groups', component: managerView, meta: section('groups') },
        { path: 'audit', name: 'manager-audit', component: managerView, meta: section('audit') },
        {
          path: 'ai/models', component: () => import('@/features/ai-settings/AiSettingsView.vue'), meta: section('ai'),
          children: [
            ...modelPanels.map(({ path, name }) => ({ path, name, component: modelViews[name] })),
            { path: ':profileId', name: 'manager-ai-profile', component: () => import('@/features/ai-settings/AiProfileEditor.vue') },
          ],
        },
        { path: 'ai/groups/:groupId?', name: 'manager-ai-groups', component: () => import('@/features/ai-settings/AiAssignmentsView.vue'), meta: section('ai-groups') },
        { path: 'ai/skills', name: 'manager-tutor-skills', component: () => import('@/features/tutor-skills/TutorSkillsView.vue'), meta: section('tutor-skills') },
        { path: 'data/retention', name: 'manager-retention', component: () => import('@/features/data-privacy/RetentionView.vue'), meta: section('retention') },
        { path: 'data/tutor-reports/:reportId?', name: 'manager-tutor-reports', component: () => import('@/features/data-privacy/TutorReportsView.vue'),
          meta: section('tutor-reports') },
        { path: 'data/lecture-feedback', name: 'manager-lecture-feedback', component: () => import('@/features/data-privacy/LectureFeedbackView.vue'),
          meta: section('lecture-feedback') },
        { path: 'site/languages', name: 'manager-languages', component: () => import('@/features/site-settings/LanguagesView.vue'), meta: section('languages') },
        { path: 'site/limits', name: 'manager-limits', component: () => import('@/features/site-settings/LimitsView.vue'), meta: section('limits') },
        { path: 'site/sign-in', name: 'manager-sign-in', component: () => import('@/features/site-settings/SignInView.vue'), meta: section('sign-in') },
      ],
    },
    learningAuthoring('/manager/learnings/:learningId/edit', true),
    { path: '/privacy', name: 'privacy', component: () => import('@/features/account/PolicyView.vue'), props: { kind: 'privacy' } },
    { path: '/terms', name: 'terms', component: () => import('@/features/account/PolicyView.vue'), props: { kind: 'terms' } },
    { path: '/:pathMatch(.*)*', redirect: '/exams' },
  ],
})

/** The workspace's own address leads to the first section the account can open, once the session is known. */
router.beforeEach(async to => {
  if (to.name !== 'manager') return
  const account = await useHostedSession().read().catch(() => null)
  const first = account && firstManagerSection(account)
  if (first) return { name: first.route, replace: true }
})

export default router
