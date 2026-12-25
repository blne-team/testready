<script setup lang="ts">
import { ArrowLeft } from '@lucide/vue'
import type { RouteLocationRaw } from 'vue-router'
import { Button } from '../components/button'

/** The link back to where a page or record was opened from (its list, its area), at the start of the page. */
defineProps<{ to: RouteLocationRaw; label: string }>()
</script>

<template>
  <Button variant="ghost" size="sm" class="-ms-2 self-start justify-self-start" as-child>
    <RouterLink :to="to"><ArrowLeft class="rtl:rotate-180" aria-hidden="true" />{{ label }}</RouterLink>
  </Button>
</template>
