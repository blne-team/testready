<script setup lang="ts">
import { ArrowLeft } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'

/** Title and description of a search page, with a way back to the choice of search modes. */
defineProps<{ title: string; description: string }>()
const i18n = useI18nStore()
</script>

<template>
  <header class="space-y-2">
    <Button variant="ghost" size="sm" class="-ms-3 text-muted-foreground" as-child>
      <RouterLink :to="{ name: 'search' }"><ArrowLeft class="rtl:rotate-180" aria-hidden="true" />{{ i18n.t('searchTitle') }}</RouterLink>
    </Button>
    <h1 class="text-2xl font-semibold tracking-tight sm:text-3xl">{{ title }}</h1>
    <p class="max-w-prose text-muted-foreground">{{ description }}</p>
  </header>
</template>
