<script setup lang="ts">
import { CircleAlert, Info } from '@lucide/vue'
import { Alert, AlertDescription } from '@/ui/components/alert'

/** A status or error message with optional actions. Errors are announced immediately; other messages politely. */
defineProps<{ tone?: 'info' | 'error'; text: string }>()
</script>

<template>
  <Alert :variant="tone === 'error' ? 'destructive' : 'default'" :role="tone === 'error' ? 'alert' : 'status'">
    <CircleAlert v-if="tone === 'error'" aria-hidden="true" />
    <Info v-else aria-hidden="true" />
    <AlertDescription>
      <p>{{ text }}</p>
      <div v-if="$slots.default" class="mt-2 flex flex-wrap gap-2">
        <slot />
      </div>
    </AlertDescription>
  </Alert>
</template>
