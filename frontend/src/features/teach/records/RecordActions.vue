<script setup lang="ts">
import { computed } from 'vue'
import type { Authoring } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/controls/ConfirmAction.vue'
import { Button } from '@/ui/components/button'
import type { Act, useActs } from './useRecord'

/**
 * What may be done with a record as a whole, each asked about first with what it leads to. Publishing is offered while there
 * is something new to publish (`ready`), and waits for unsaved edits (`dirty`), which it would leave out.
 */
const props = defineProps<{ record: Authoring & { title: string }; acts: { publish: Act; withdraw?: Act; remove: Act }; doing: ReturnType<typeof useActs>; dirty: boolean; ready: boolean }>()
const i18n = useI18nStore()
const { busy, message, start } = props.doing
const mayPublish = computed(() => props.record.can.includes('content.publish'))
const live = computed(() => props.record.state === 'published' || props.record.state === 'changed')
const publishes = computed(() => mayPublish.value && props.ready && props.record.state !== 'published')
const offered = computed(() => [
  { name: 'remove', act: props.acts.remove, shown: props.record.can.includes('content.write') && !live.value, variant: 'ghost', disabled: false },
  { name: 'withdraw', act: props.acts.withdraw, shown: mayPublish.value && live.value, variant: 'outline', disabled: false },
  { name: 'publish', act: props.acts.publish, shown: publishes.value, variant: 'default', disabled: props.dirty },
] as const)
</script>

<template>
  <template v-for="{ name, act, shown, variant, disabled } in offered" :key="name">
    <ConfirmAction v-if="act && shown" :title="act.label" :target="record.title" :description="act.effect" :confirm-label="act.label" :destructive="name === 'remove'"
      :busy="busy" :error="message && i18n.t(message)" @confirm="done => start(act, done)">
      <Button type="button" :variant="variant" class="pointer-coarse:h-11" :class="name === 'remove' && 'text-destructive'" :disabled="busy || disabled">{{ act.label }}</Button>
    </ConfirmAction>
  </template>
</template>
