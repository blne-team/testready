<script setup lang="ts">
import type { LearnerMaterialSummary, LearningMaterial } from '@testready/shared'
import { materialKey } from './materialKey'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuSub,
  DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuItem, DropdownMenuTrigger,
} from '@/ui/components/dropdown-menu'
import { domainIcons as domain } from '@/ui/domainIcons'

defineProps<{ sections: readonly LearningMaterial[]; materials?: readonly LearnerMaterialSummary[]; opened: readonly string[]; disabled?: boolean }>()
const emit = defineEmits<{
  toggle: [material: LearningMaterial, open: boolean]
  material: [id: string, open: boolean]
  slides: [material: LearningMaterial]
}>()
const i18n = useI18nStore()
</script>

<template>
  <DropdownMenu v-if="sections.length || materials?.length">
    <DropdownMenuTrigger as-child>
      <Button variant="ghost" size="sm" class="pointer-coarse:h-11" :aria-label="i18n.t('canvasMaterials')">
        <domain.material aria-hidden="true" /><span class="max-sm:sr-only">{{ i18n.t('canvasMaterials') }}</span>
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" class="max-h-(--reka-dropdown-menu-content-available-height) w-72 max-w-[calc(100vw-2rem)] overflow-y-auto">
      <template v-for="source in sections" :key="materialKey(source)">
        <DropdownMenuSub v-if="source.document">
          <DropdownMenuSubTrigger>
            <span class="grid min-w-0" v-bind="i18n.content">
              <span class="wrap-anywhere">{{ source.title }}</span>
              <span v-if="source.edition || source.locator" class="text-xs text-muted-foreground">{{ [source.edition, source.locator].filter(Boolean).join(' · ') }}</span>
            </span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuCheckboxItem :model-value="opened.includes(materialKey(source))" @update:model-value="emit('toggle', source, $event === true)">
              {{ i18n.t('canvasOpenMaterialText') }}
            </DropdownMenuCheckboxItem>
            <DropdownMenuItem :disabled="disabled" @select="emit('slides', source)">
              <domain.slides aria-hidden="true" />{{ i18n.t('canvasShowSlides') }}
            </DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuCheckboxItem v-else :model-value="opened.includes(materialKey(source))"
          @update:model-value="emit('toggle', source, $event === true)" @select.prevent>
          <span class="grid min-w-0" v-bind="i18n.content">
            <span class="wrap-anywhere">{{ source.title }}</span>
            <span v-if="source.edition || source.locator" class="text-xs text-muted-foreground">{{ [source.edition, source.locator].filter(Boolean).join(' · ') }}</span>
          </span>
        </DropdownMenuCheckboxItem>
      </template>
      <DropdownMenuCheckboxItem v-for="material in materials" :key="material.id" :model-value="opened.includes(material.id)"
        @update:model-value="emit('material', material.id, $event === true)" @select.prevent>
        <span class="wrap-anywhere" dir="auto">{{ material.title }}</span>
      </DropdownMenuCheckboxItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
