<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch, type Component } from 'vue'
import { AcademicCapIcon, ArrowRightOnRectangleIcon, BookOpenIcon, ChartBarIcon, ClipboardDocumentListIcon, ChevronDownIcon, Cog6ToothIcon, MagnifyingGlassIcon, RectangleStackIcon, SparklesIcon, UserCircleIcon } from '@heroicons/vue/24/outline'
import { canOpenLearning, hasPermission } from '@exameow/shared'
import { useRoute, useRouter, type RouteLocationRaw } from 'vue-router'
import type { MessageKey } from '@/config/copy'
import { learningPages, managerSections } from '@/config/navigation'
import { product } from '@/config/product'
import { useHostedSession } from '@/stores/hostedSession'
import { useI18nStore } from '@/stores/i18n'

const i18n = useI18nStore()
const route = useRoute()
const router = useRouter()
const session = useHostedSession()
const accountMenu = ref<HTMLElement | null>(null)
const accountTrigger = ref<HTMLButtonElement | null>(null)
const showAccountMenu = ref(false)
const signingOut = ref(false)
const signOutFailed = ref(false)
const signOutController = new AbortController()
const accountRole = computed(() => session.account?.role === 'owner' ? 'managerOwner' : session.account?.role === 'manager' ? 'managerStaff' : 'managerLearner')
const learningIcons = { generate: SparklesIcon, search: MagnifyingGlassIcon }
const navItems = computed(() => {
  const account = session.account
  const items: { path: string; label: MessageKey; icon: Component; to?: RouteLocationRaw }[] = [
    { path: '/exams', label: 'navCatalog', icon: AcademicCapIcon },
  ]
  if (!account) return items

  if (canOpenLearning(account)) {
    items.push({ path: '/learning', label: 'learningTitle', icon: BookOpenIcon })
  }
  if (hasPermission(account, 'practice.view')) {
    items.push({ path: '/my-practice', label: 'savedPracticeTitle', icon: ClipboardDocumentListIcon })
  }
  items.push({ path: '/mine/records', label: 'mineRecords', icon: ChartBarIcon })
  for (const page of learningPages) {
    if (hasPermission(account, page.permission)) {
      items.push({ path: '/' + page.to.name, label: page.label, icon: learningIcons[page.to.name] })
    }
  }
  const manager = managerSections.find(section => section.visible(account))
  if (manager) {
    items.push({ path: '/manager', label: manager.id === 'ai' ? 'mineAIConfig' : 'managerTitle', icon: RectangleStackIcon, to: manager.to })
  }
  return items
})
const lessonCanvasRoute = computed(() => route.name === 'learning-personal-canvas' || (route.name === 'learning' && !!route.params.id))
const learningRoute = computed(() => route.path === '/generate' || route.path === '/search' || route.path.startsWith('/search/'))
const navActive = (path: string) => route.path === path || route.path.startsWith(path + '/')

void session.read().catch(() => {})

async function signOut() {
  if (signingOut.value) return
  signingOut.value = true
  signOutFailed.value = false
  const { signal } = signOutController
  try {
    await session.signOut(signal)
  } catch {
    if (!signal.aborted) signOutFailed.value = true
    return
  } finally {
    signingOut.value = false
  }
  if (signal.aborted) return
  if (showAccountMenu.value) accountTrigger.value?.focus()
  showAccountMenu.value = false
  await router.replace({ name: 'catalog' })
}

function closeAccountMenu(event: Event) {
  if (event instanceof KeyboardEvent ? event.key === 'Escape' : !accountMenu.value?.contains(event.target as Node)) {
    showAccountMenu.value = false
  }
}
onMounted(() => {
  document.addEventListener('pointerdown', closeAccountMenu)
  document.addEventListener('keydown', closeAccountMenu)
})
onUnmounted(() => {
  signOutController.abort()
  document.removeEventListener('pointerdown', closeAccountMenu)
  document.removeEventListener('keydown', closeAccountMenu)
})
watch(() => route.path, (path, previous) => {
  showAccountMenu.value = false
  const enteringManager = navActive('/manager') && previous !== '/manager' && !previous?.startsWith('/manager/')
  if (previous && session.account && (navActive('/mine') || navActive('/my-practice') || (navActive('/learning') && !previous.startsWith('/learning')) || enteringManager || learningRoute.value)) {
    void session.refresh().catch(() => {})
  }
}, { flush: 'sync' })
</script>

<template>
  <div class="min-h-screen flex flex-col bg-[rgb(var(--md-surface))]" :class="{ 'lesson-page': lessonCanvasRoute }">
    <header class="safe-top sticky top-0 z-30 select-none border-b border-[rgb(var(--md-outline-variant)/0.3)] bg-[rgb(var(--md-surface)/0.86)] backdrop-blur-lg">
      <div class="mx-auto flex h-14 w-full max-w-[90rem] items-center gap-2 px-3 sm:h-16 sm:gap-3 sm:px-6">
        <RouterLink to="/exams" :aria-label="i18n.t('appName')" class="flex shrink-0 items-center gap-3 text-[rgb(var(--md-on-surface))] no-underline">
          <img :src="product.logo" alt="" class="size-[38px] rounded-xl" width="38" height="38" />
          <div class="hidden lg:block">
            <div class="text-title-md font-bold leading-tight tracking-tight">{{ i18n.t('appName') }}</div>
            <div class="text-label-sm text-[rgb(var(--md-on-surface-variant))]">{{ i18n.t('appSubtitle') }}</div>
          </div>
        </RouterLink>
        <nav class="ms-6 hidden min-w-0 items-center gap-0.5 overflow-x-auto rounded-full bg-[rgb(var(--md-surface-container-high))] p-1 shadow-sm md:flex" :aria-label="i18n.t('appName')">
          <RouterLink v-for="item in navItems" :key="item.path" :to="item.to ?? item.path" custom v-slot="{ href, navigate }">
            <a :href="href" :aria-current="navActive(item.path) ? 'page' : undefined" :aria-label="i18n.t(item.label)"
              class="nav-link h-9 shrink-0 whitespace-nowrap px-3 xl:px-4" @click="navigate">
              <component :is="item.icon" aria-hidden="true" class="size-4 shrink-0" />{{ i18n.t(item.label === 'managerTitle' ? 'managerStaff' : item.label) }}
            </a>
          </RouterLink>
        </nav>
        <div ref="accountMenu" class="relative ms-auto min-w-0 shrink-0">
          <button ref="accountTrigger" type="button" class="flex h-10 max-w-[min(48vw,16rem)] items-center gap-2 rounded-full px-2 text-sm font-medium hover:bg-[rgb(var(--md-surface-container-high))] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[rgb(var(--md-primary))]" :aria-label="i18n.t('accountTitle')" :aria-expanded="showAccountMenu" aria-controls="account-menu" @click="showAccountMenu = !showAccountMenu">
            <UserCircleIcon class="size-7 shrink-0 text-[rgb(var(--md-primary))]" aria-hidden="true" />
            <span class="hidden truncate sm:block">{{ session.account?.email || i18n.t(session.account ? 'accountTitle' : 'savedSignIn') }}</span>
            <ChevronDownIcon class="size-4 shrink-0" aria-hidden="true" />
          </button>
          <div v-if="showAccountMenu" id="account-menu" class="absolute end-0 top-full z-40 mt-2 w-72 max-w-[calc(100vw-1.5rem)] rounded-lg border border-[rgb(var(--md-outline-variant)/0.5)] bg-[rgb(var(--md-surface-container-lowest))] p-2 shadow-lg">
            <div v-if="session.account" class="border-b border-[rgb(var(--md-outline-variant)/0.4)] px-3 py-3">
              <div class="break-all text-sm font-semibold text-[rgb(var(--md-on-surface))]">{{ session.account.email || i18n.t('accountTitle') }}</div>
              <div class="mt-1 text-xs text-[rgb(var(--md-on-surface-variant))]">{{ i18n.t(accountRole) }}</div>
            </div>
            <RouterLink to="/mine/settings" class="account-link" @click="showAccountMenu = false">
              <Cog6ToothIcon class="size-5 shrink-0" aria-hidden="true" />{{ i18n.t('mineSettings') }}
            </RouterLink>
            <RouterLink v-if="session.account === null" to="/my-practice" class="account-link" @click="showAccountMenu = false">
              <AcademicCapIcon class="size-5 shrink-0" aria-hidden="true" />{{ i18n.t('savedSignIn') }}
            </RouterLink>
            <button v-else-if="session.account" type="button" class="account-link w-full text-start disabled:opacity-50" :disabled="signingOut" @click="signOut">
              <ArrowRightOnRectangleIcon class="size-5 shrink-0 rtl:rotate-180" aria-hidden="true" />{{ i18n.t('savedSignOut') }}
            </button>
            <p v-if="session.account && signOutFailed" role="status" class="px-3 pb-2 text-sm text-[rgb(var(--md-error))]">
              {{ i18n.t('savedSignOutFailed') }}
            </p>
          </div>
        </div>
      </div>
    </header>

    <main class="site-main mx-auto w-full flex-1 sm:px-6" :class="lessonCanvasRoute ? 'site-main--canvas' : learningRoute ? 'max-w-5xl px-3 py-4 sm:py-7 xl:max-w-6xl' : 'max-w-6xl px-4 py-6 sm:py-9'">
      <RouterView />
    </main>

    <footer v-if="!lessonCanvasRoute" class="mx-auto flex w-full max-w-6xl flex-wrap gap-5 px-4 py-4 text-sm text-[rgb(var(--md-on-surface-variant))] sm:px-6">
      <RouterLink to="/privacy">{{ i18n.t('privacyTitle') }}</RouterLink>
      <RouterLink to="/terms">{{ i18n.t('termsTitle') }}</RouterLink>
    </footer>
    <nav class="safe-bottom sticky bottom-0 z-30 border-t border-[rgb(var(--md-outline-variant)/0.25)] bg-[rgb(var(--md-surface-container-lowest)/0.92)] backdrop-blur-xl md:hidden"
      :aria-label="i18n.t('appName')">
      <div class="mx-auto flex min-h-16 items-stretch px-2" :class="navItems.length > 6 ? 'max-[419px]:grid max-[419px]:grid-cols-4' :
          navItems.length > 5 ? 'max-[419px]:grid max-[419px]:grid-cols-3' : ''">
        <RouterLink v-for="item in navItems" :key="item.path" :to="item.to ?? item.path" custom v-slot="{ href, navigate }">
          <a :href="href" :aria-current="navActive(item.path) ? 'page' : undefined" :aria-label="i18n.t(item.label)"
            class="nav-link min-w-0 flex-1 flex-col !justify-start !gap-0.5 px-1 py-2.5 text-center !text-[11px] !leading-tight" @click="navigate">
            <span class="nav-mobile-icon grid h-7 w-11 place-items-center rounded-full">
              <component :is="item.icon" aria-hidden="true" class="size-5" />
            </span>
            <span class="max-w-full [overflow-wrap:anywhere]">{{ i18n.t(item.label === 'managerTitle' ? 'managerStaff' : item.label) }}</span>
          </a>
        </RouterLink>
      </div>
    </nav>
  </div>
</template>

<style scoped>
.lesson-page { height: 100dvh; min-height: 0; overflow: hidden; }
.site-main--canvas { max-width: none; min-height: 0; padding: 0; display: flex; flex-direction: column; }
.lesson-page > header, .lesson-page > nav { flex-shrink: 0; }

@media (min-width: 1024px) {
  .site-main:has(.hosted-tutor-panel:not([hidden])):not(.site-main--canvas) { max-width: 90rem; }
}

.account-link {
  @apply flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium no-underline;
  color: rgb(var(--md-on-surface));
}
.account-link:hover, .account-link:focus-visible { background: rgb(var(--md-surface-container-high)); }
.nav-link {
  @apply inline-flex items-center justify-center gap-2 rounded-full text-sm font-medium no-underline;
  color: rgb(var(--md-on-surface-variant));
}
.nav-link:hover { color: rgb(var(--md-on-surface)); }
.nav-link[aria-current='page'] { color: rgb(var(--md-on-secondary-container)); }
.nav-link[aria-current='page'] .nav-mobile-icon {
  background: rgb(var(--md-secondary-container));
}
@media (min-width: 768px) {
  .nav-link[aria-current='page'] { background: rgb(var(--md-secondary-container)); }
}
</style>
