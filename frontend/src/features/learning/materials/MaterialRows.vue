<script setup lang="ts">
import type { Component } from 'vue'
import { ChevronRight, FileText, FileType, Presentation, Video, Volume2 } from '@lucide/vue'
import type { LearnerMaterial, MaterialView } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import ContentName from '@/ui/text/ContentName.vue'
import ListRow from '@/ui/lists/ListRow.vue'
import LockedBadge from '@/ui/notices/LockedBadge.vue'
import RowList from '@/ui/lists/RowList.vue'

/** Study materials, wherever they are listed, with what each is. `course` names where each is from. */
defineProps<{ materials: readonly LearnerMaterial[]; course?: boolean }>()
const i18n = useI18nStore()
const kinds: Record<MaterialView, { icon: Component; label: TextKey }> = {
  pdf: { icon: FileType, label: 'materialKindPdf' }, slides: { icon: Presentation, label: 'materialKindSlides' },
  audio: { icon: Volume2, label: 'materialKindAudio' }, video: { icon: Video, label: 'materialKindVideo' }, text: { icon: FileText, label: 'materialKindText' },
}
const kindOf = ({ view }: LearnerMaterial) => kinds[view ?? 'text']
</script>

<template>
  <RowList>
    <li v-for="material in materials" :key="material.id">
      <ListRow :to="{ name: 'material', params: { materialId: material.id } }">
        <template #media><component :is="kindOf(material).icon" class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" /></template>
        <ContentName>{{ material.title }}</ContentName>
        <template #detail>
          <template v-if="course"><ContentName>{{ material.collection.title }}</ContentName> · </template>{{ i18n.t(kindOf(material).label) }}<template v-if="material.edition"> · <ContentName>{{ material.edition }}</ContentName></template>
        </template>
        <template #end>
          <LockedBadge v-if="material.locked" />
          <ChevronRight class="size-5 text-muted-foreground rtl:rotate-180" aria-hidden="true" />
        </template>
      </ListRow>
    </li>
  </RowList>
</template>
