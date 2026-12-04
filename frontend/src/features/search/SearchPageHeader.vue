<script setup lang="ts">
import { ArrowLeft } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import PageHeader from '@/ui/PageHeader.vue'

/** Title and description of a search page, with a way back to the choice of search modes. */
defineProps<{ title: string; description: string }>()
const i18n = useI18nStore()
</script>

<template>
  <div class="space-y-2">
    <Button variant="ghost" size="sm" class="-ms-3 text-muted-foreground" as-child>
      <RouterLink :to="{ name: 'search' }"><ArrowLeft class="rtl:rotate-180" aria-hidden="true" />{{ i18n.t('searchTitle') }}</RouterLink>
    </Button>
    <PageHeader :title="title" :description="description" />
  </div>
</template>
