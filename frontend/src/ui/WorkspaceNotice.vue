<script setup lang="ts">
defineProps<{ tone?: 'info' | 'error'; text: string }>()
</script>

<template>
  <div class="workspace-notice" :class="{ 'workspace-notice-error': tone === 'error' }" :role="tone === 'error' ? 'alert' : 'status'">
    <p>{{ text }}</p>
    <slot />
  </div>
</template>
