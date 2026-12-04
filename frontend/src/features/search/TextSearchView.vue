<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { hasPermission, type HostedAccount } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import SearchPageHeader from './SearchPageHeader.vue'
import SearchPanel from './SearchPanel.vue'

const props = defineProps<{ account: HostedAccount }>()
const emit = defineEmits<{ denied: [] }>()
const i18n = useI18nStore()
const route = useRoute()
const tutorMode = computed(() => route.query.mode === 'explain' && hasPermission(props.account, 'search.explain'))
</script>

<template>
  <div class="space-y-6">
    <SearchPageHeader :title="i18n.t(tutorMode ? 'workspaceAiAskTutor' : 'searchModeText')"
      :description="i18n.t(hasPermission(account, 'search.explain') ? 'workspaceSearchIntro' : 'workspaceSearchOnlyIntro')" />
    <SearchPanel :account="account" :explain-first="tutorMode" @denied="emit('denied')" />
  </div>
</template>
