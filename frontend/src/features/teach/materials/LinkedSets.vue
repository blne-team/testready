<script setup lang="ts">
import { ref, useId } from 'vue'
import { ListChecks } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import ContentName from '@/ui/text/ContentName.vue'
import PageSection from '@/ui/page/PageSection.vue'
import { Button } from '@/ui/components/button'
import type { MaterialEdit } from './api'
import SetChoices from './SetChoices.vue'

/** The practice sets whose questions a material supports. Those of the course are read once someone asks to choose. */
defineProps<{ courseId: string; locked: boolean }>()
const linked = defineModel<MaterialEdit['practiceSets']>({ required: true })
const i18n = useI18nStore()
const id = useId()
const choosing = ref(false)
</script>

<template>
  <PageSection :title="i18n.t('materialLinkedBanks')">
    <template v-if="!locked" #actions>
      <Button type="button" variant="outline" size="sm" class="pointer-coarse:h-11" :aria-expanded="choosing" :aria-controls="choosing ? id : undefined" @click="choosing = !choosing">
        <ListChecks aria-hidden="true" />{{ i18n.t(choosing ? 'commonDone' : 'teachMaterialChooseSets') }}
      </Button>
    </template>
    <p class="max-w-prose text-sm text-muted-foreground">{{ i18n.t('teachMaterialSetsHint') }}</p>
    <SetChoices v-if="choosing" :id="id" v-model="linked" :course-id="courseId" />
    <ul v-else-if="linked.length" class="flex flex-wrap gap-2">
      <li v-for="set in linked" :key="set.id" class="rounded-md bg-secondary px-2.5 py-1 text-sm wrap-anywhere text-secondary-foreground"><ContentName>{{ set.title }}</ContentName></li>
    </ul>
    <p v-else class="text-sm text-muted-foreground">{{ i18n.t('teachMaterialNoSets') }}</p>
  </PageSection>
</template>
