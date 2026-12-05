<script setup lang="ts">
import { computed } from 'vue'
import { useI18nStore } from '@/i18n/store'
import { Badge } from '@/ui/components/badge'

/** The publication state of a draft-and-publish record: never published, published as saved, or published with newer draft changes. */
const props = defineProps<{ revision: number | null; publishedRevision: number | null }>()
const i18n = useI18nStore()
const state = computed(() => props.publishedRevision === null ? 'draft' : props.publishedRevision === props.revision ? 'published' : 'changed')
</script>

<template>
  <Badge v-if="state === 'published'" variant="secondary">{{ i18n.t('managerPublished') }}</Badge>
  <Badge v-else-if="state === 'changed'" variant="outline">{{ i18n.t('materialChanges') }}</Badge>
  <Badge v-else variant="outline" class="text-muted-foreground">{{ i18n.t('managerDraft') }}</Badge>
</template>
