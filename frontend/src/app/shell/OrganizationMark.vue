<script setup lang="ts">
import { useI18nStore } from '@/i18n/store'
import { Avatar, AvatarFallback } from '@/ui/components/avatar'
import { initials } from '@/ui/text/initials'

/** An organization's picture: its initials, which tell it from the person's others where its name has no room. The name stands beside it. */
defineProps<{ name: string }>()
const i18n = useI18nStore()
</script>

<template>
  <Avatar class="rounded-md" aria-hidden="true"><AvatarFallback class="rounded-md bg-primary text-xs font-semibold text-primary-foreground">{{ initials(name, i18n.locale, 2) }}</AvatarFallback></Avatar>
</template>
