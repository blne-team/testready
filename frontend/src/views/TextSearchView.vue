<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { hasPermission, type HostedAccount } from '@exameow/shared'
import { useI18nStore } from '@/stores/i18n'
import { ArrowLeftIcon } from '@heroicons/vue/24/outline'
import HostedSearchPanel from '@/components/search/HostedSearchPanel.vue'

const props = defineProps<{ account: HostedAccount }>()
const emit = defineEmits<{ denied: [] }>()
const i18n = useI18nStore()
const route = useRoute()
const tutorMode = computed(() => route.query.mode === 'explain' && hasPermission(props.account, 'search.explain'))
</script>

<template>
  <div>
    <!-- Header -->
    <div class="flex items-center gap-2 mb-1">
      <RouterLink to="/search" class="btn-icon" :aria-label="i18n.t('btnBack')">
        <ArrowLeftIcon class="size-5 rtl:rotate-180" aria-hidden="true" />
      </RouterLink>
      <h1 class="text-display-sm">{{ i18n.t(tutorMode ? 'workspaceAiAskTutor' : 'searchModeText') }}</h1>
    </div>
    <p class="text-body-lg mb-4" style="color: rgb(var(--md-on-surface-variant))">{{ i18n.t(hasPermission(account, 'search.explain') ? 'workspaceSearchIntro' : 'workspaceSearchOnlyIntro') }}</p>

    <HostedSearchPanel :account="account" :explain-first="tutorMode" @denied="emit('denied')" />
  </div>
</template>
