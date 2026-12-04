<script setup lang="ts">
import { hasPermission, type HostedAccount } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { CameraIcon, DocumentTextIcon } from '@heroicons/vue/24/outline'

defineProps<{ account: HostedAccount }>()
const i18n = useI18nStore()
</script>

<template>
  <div>
    <h1 class="text-display-sm mb-1">{{ i18n.t('searchTitle') }}</h1>
    <p class="text-body-lg mb-6" style="color: rgb(var(--md-on-surface-variant))">{{ i18n.t('searchSubtitle') }}</p>

    <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
      <RouterLink v-for="mode in [
        { path: '/search/text', title: 'searchModeText', description: hasPermission(account, 'search.explain') ? 'workspaceSearchIntro' : 'workspaceSearchOnlyIntro', icon: DocumentTextIcon },
        { path: '/search/photo', title: 'searchModePhoto', description: 'searchModePhotoDesc', icon: CameraIcon },
      ] as const" :key="mode.path" :to="mode.path" class="card-filled flex items-start gap-4 p-5 transition-shadow hover:shadow-md">
        <span class="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[rgb(var(--md-secondary-container))] text-[rgb(var(--md-on-secondary-container))]">
          <component :is="mode.icon" class="size-6" aria-hidden="true" />
        </span>
        <div class="min-w-0">
          <div class="text-title-md">{{ i18n.t(mode.title) }}</div>
          <p class="mt-1 text-body-sm text-[rgb(var(--md-on-surface-variant))]">{{ i18n.t(mode.description) }}</p>
        </div>
      </RouterLink>
    </div>
  </div>
</template>
