<script setup lang="ts">
import { FieldError } from '@/ui/components/field'
import { useDeckIssues } from './deckFields'

defineProps<{ path: string }>()
const issues = useDeckIssues()
</script>

<template>
  <FieldError v-for="message in issues(path)" :key="message">{{ message }}</FieldError>
</template>
