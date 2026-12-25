<script setup lang="ts">
import { computed } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import { Item } from '../components/item'

/**
 * A row of a list: its name, what else there is to say of it, something before it (`media`) and something at its end.
 * With `to` the whole row leads there, with `action` it is a button that says `choose`, and otherwise it only holds what
 * it shows, such as buttons of its own. `current` marks the record that is open.
 */
const props = defineProps<{ to?: RouteLocationRaw; action?: boolean; disabled?: boolean; current?: boolean }>()
const emit = defineEmits<{ choose: [] }>()
defineSlots<{ default: () => unknown; media?: () => unknown; detail?: () => unknown; end?: () => unknown }>()
const element = computed(() => props.to ? { is: 'RouterLink', with: { to: props.to, 'aria-current': props.current ? 'true' : undefined } }
  : props.action ? { is: 'button', with: { type: 'button', disabled: props.disabled, onClick: () => emit('choose') } } : { is: 'div', with: {} })
</script>

<template>
  <Item as-child class="min-h-14 w-full gap-x-4 gap-y-3 rounded-none px-4 py-3 text-start text-base focus-visible:ring-inset disabled:opacity-60"
    :class="[(to || action) && 'hover:bg-accent/50', current && 'bg-secondary text-secondary-foreground hover:bg-secondary']">
    <component :is="element.is" v-bind="element.with">
      <slot name="media" />
      <span class="grid min-w-0 flex-1 gap-0.5" :class="!to && !action && 'basis-64'">
        <span class="font-medium wrap-anywhere"><slot /></span>
        <span v-if="$slots.detail" class="text-sm wrap-anywhere" :class="!current && 'text-muted-foreground'"><slot name="detail" /></span>
      </span>
      <slot name="end" />
    </component>
  </Item>
</template>
