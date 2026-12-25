import { createRouter, createWebHashHistory, type RouteLocationNormalizedLoaded } from 'vue-router'
import { accountPages, type Permission } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'
import { pageNeeds } from './areas'
import { samePlace } from './place'

/**
 * How the shell frames a page: `page` is a centered reading column, `study` a full-height surface that brings its own
 * controls, and `bare` the page alone, which the site's own browser takes a picture of.
 */
type AppLayout = 'page' | 'study' | 'bare'

declare module 'vue-router' {
  interface RouteMeta {
    layout?: AppLayout
    /** Whom the page is for: anyone (when absent), someone signed in, a member of the organization in the address, or an operator. */
    for?: 'account' | 'member' | 'operator'
    /** In an organization, the permissions that open the page, any of them held anywhere in it; none means every member. */
    needs?: readonly Permission[]
    /** The area's page this one belongs to, which the navigation marks as current. */
    partOf?: string
    /** Why a signed-out visitor is asked to sign in, when the page says more than that it needs an account. */
    signInPrompt?: TextKey
    /** What makes the page another record's, so that it starts over. */
    viewKey?: (route: RouteLocationNormalizedLoaded) => string
  }
}

const recordKey = (param: string) => (route: RouteLocationNormalizedLoaded) => String(route.params[param] ?? '')

export const router = createRouter({
  history: createWebHashHistory(),
  // Back and forward restore the scroll position, a link to a section scrolls to it, and a new page starts at the top. A
  // change of query alone keeps the position.
  scrollBehavior: (to, from, saved) => {
    if (saved) return saved
    const target = document.getElementById(to.hash.slice(1))
    if (target) return { el: target, top: Number.parseFloat(getComputedStyle(target).scrollMarginTop) || 0 }
    return to.path === from.path || samePlace(to, from) ? undefined : { top: 0 }
  },
  routes: [
    { path: '/', name: 'start', component: () => import('@/features/account/StartView.vue') },
    // An invitation or recovery link; the page takes the token out of the address as it opens.
    { path: `${accountPages.join}/:token?`, name: 'join', component: () => import('@/features/account/JoinView.vue') },
    // Where an external provider's sign-in returns; the page reports the result and moves on to the page it started from.
    { path: accountPages.signedIn, name: 'signed-in', component: () => import('@/features/account/ProviderReturnView.vue') },
    // An agent's request to connect, which the signed-in person allows or denies.
    { path: accountPages.connect, name: 'connect', component: () => import('@/features/account/ConnectView.vue'), meta: { for: 'account', signInPrompt: 'agentConnectSignIn' } },
    // The storyboard the site's own browser takes a picture of for an agent.
    { path: accountPages.lessonView, name: 'lesson-view', component: () => import('@/features/learning/authoring/LessonViewPage.vue'), meta: { layout: 'bare' } },
    { path: '/account', name: 'settings', component: () => import('@/features/account/SettingsView.vue'), meta: { for: 'account' } },
    { path: '/privacy', name: 'privacy', component: () => import('@/features/account/PolicyView.vue'), props: { kind: 'privacy' } },
    { path: '/terms', name: 'terms', component: () => import('@/features/account/PolicyView.vue'), props: { kind: 'terms' } },
    {
      path: '/o/:organization', meta: { for: 'member' },
      children: [
        { path: '', name: 'home', component: () => import('@/features/learning/home/HomeView.vue') },
        { path: 'practice', name: 'practice', component: () => import('@/features/practice/PracticeView.vue'), meta: { needs: pageNeeds('practice') } },
        { path: 'practice/:setId', name: 'practice-set', component: () => import('@/features/practice/SetView.vue'), props: true,
          meta: { needs: pageNeeds('practice'), partOf: 'practice', viewKey: recordKey('setId') } },
        { path: 'exams', name: 'exams', component: () => import('@/features/practice/ExamsView.vue'), meta: { needs: pageNeeds('exams') } },
        { path: 'records', name: 'records', component: () => import('@/features/practice/RecordsView.vue') },
        { path: 'attempts/:attemptId', name: 'attempt', component: () => import('@/features/practice/AttemptView.vue'), props: true,
          meta: { layout: 'study', viewKey: recordKey('attemptId') } },
        // A record chosen from a list is part of its page's address.
        { path: 'manage/people/:memberId?', name: 'people', component: () => import('@/features/people/PeopleView.vue'), props: true, meta: { needs: pageNeeds('people') } },
        { path: 'manage/groups/:groupId?', name: 'groups', component: () => import('@/features/people/GroupsView.vue'), props: true, meta: { needs: pageNeeds('groups') } },
        { path: 'manage/roles/:roleId?', name: 'roles', component: () => import('@/features/people/RolesView.vue'), props: route => ({ roleId: route.params.roleId, from: route.query.from }), meta: { needs: pageNeeds('roles') } },
        { path: 'manage/requests', name: 'requests', component: () => import('@/features/people/RequestsView.vue'), meta: { needs: pageNeeds('requests') } },
        { path: 'manage/ai/:section?/:item?', name: 'ai', component: () => import('@/features/ai/AiView.vue'), props: true, meta: { needs: pageNeeds('ai') } },
        { path: 'manage/settings/:section?', name: 'organization-settings', component: () => import('@/features/settings/SettingsView.vue'), props: true, meta: { needs: pageNeeds('organization-settings') } },
        { path: 'explore', name: 'explore', component: () => import('@/features/learning/explore/ExploreView.vue'), meta: { needs: pageNeeds('explore') } },
        { path: 'courses/:courseId', name: 'course', component: () => import('@/features/learning/course/CourseView.vue'), props: true,
          meta: { needs: pageNeeds('explore'), partOf: 'explore', viewKey: recordKey('courseId') } },
        {
          path: 'materials/:materialId', name: 'material', component: () => import('@/features/learning/materials/MaterialPage.vue'), props: true,
          meta: { needs: pageNeeds('explore'), partOf: 'explore', viewKey: recordKey('materialId') },
        },
        {
          path: 'learnings/:learningId', component: () => import('@/features/learning/LearningView.vue'), props: true, meta: { needs: pageNeeds('explore'), partOf: 'explore', viewKey: recordKey('learningId') },
          children: [
            { path: '', name: 'learning', component: () => import('@/features/learning/OverviewView.vue') },
            { path: 'mistakes', name: 'learning-mistakes', component: () => import('@/features/learning/MistakesView.vue') },
            { path: 'lectures/:lectureId', name: 'lecture', component: () => import('@/features/learning/lectures/LectureView.vue'), props: true, meta: { layout: 'study' } },
          ],
        },
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: { name: 'start' } },
  ],
})

export default router
