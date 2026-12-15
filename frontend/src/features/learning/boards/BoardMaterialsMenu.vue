<script setup lang="ts">
import type { DocumentPageRef, LearningMaterial, OwnMaterial } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/ui/components/dropdown-menu'
import { domainIcons as domain } from '@/ui/domainIcons'

/**
 * The learning's materials, from a board: each cited section, and each of the learner's own materials, opens on the board
 * in a document viewer, at the section's page (or the first page of their own).
 */
defineProps<{ sections: readonly LearningMaterial[]; materials: readonly OwnMaterial[]; disabled?: boolean }>()
const emit = defineEmits<{ document: [page: DocumentPageRef] }>()
const i18n = useI18nStore()
const details = (source: LearningMaterial) => [source.edition, source.locator].filter(Boolean).join(' · ')
</script>

<template>
  <DropdownMenu v-if="sections.length || materials.length">
    <DropdownMenuTrigger as-child>
      <Button variant="ghost" size="sm" class="pointer-coarse:h-11" :aria-label="i18n.t('boardMaterials')">
        <domain.material aria-hidden="true" /><span class="max-sm:sr-only">{{ i18n.t('boardMaterials') }}</span>
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" class="max-h-(--reka-dropdown-menu-content-available-height) w-72 max-w-[calc(100vw-2rem)] overflow-y-auto">
      <DropdownMenuItem v-for="source in sections" :key="`${source.materialId}:${source.id}`" :disabled="disabled"
        @select="emit('document', { materialId: source.materialId, revision: source.revision, page: source.viewerPage })">
        <domain.document aria-hidden="true" />
        <span class="grid min-w-0" v-bind="i18n.content">
          <span class="wrap-anywhere">{{ source.title }}</span>
          <span v-if="details(source)" class="text-xs text-muted-foreground">{{ details(source) }}</span>
        </span>
      </DropdownMenuItem>
      <template v-if="materials.length">
        <DropdownMenuSeparator v-if="sections.length" />
        <DropdownMenuLabel>{{ i18n.t('learningMyMaterials') }}</DropdownMenuLabel>
        <DropdownMenuItem v-for="material in materials" :key="material.id" :disabled="disabled"
          @select="emit('document', { materialId: material.id, revision: 0, page: 1 })">
          <domain.document aria-hidden="true" /><span class="wrap-anywhere" dir="auto">{{ material.title }}</span>
        </DropdownMenuItem>
      </template>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
