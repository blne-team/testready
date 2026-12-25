<script setup lang="ts">
import type { LastChange } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'

/** Who last changed something staff prepare, and when. Work an agent did carries its name beside whom it acted for. */
defineProps<{ changed: LastChange }>()
const i18n = useI18nStore()
</script>

<template>
  <span class="inline-flex flex-wrap items-center gap-x-1.5"><time :datetime="new Date(changed.at).toISOString()">{{ i18n.d(changed.at, 'date') }}</time><template v-if="changed.by"><span aria-hidden="true">·</span><bdi>{{ changed.by.name }}</bdi></template><span v-if="changed.agent" class="rounded-sm bg-accent px-1.5 text-accent-foreground"><bdi>{{ changed.agent }}</bdi></span></span>
</template>
