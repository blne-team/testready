<script setup lang="ts">
import { Languages } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/ui/components/dropdown-menu'

/** The interface language picker. It lists only the languages this site offers and is hidden when it offers one. */
const i18n = useI18nStore()

function choose(code: unknown) {
  const option = i18n.availableLocales.find(locale => locale.code === code)
  if (option) i18n.setLocale(option.code)
}
</script>

<template>
  <DropdownMenu v-if="i18n.availableLocales.length > 1">
    <DropdownMenuTrigger as-child>
      <Button variant="ghost" size="sm" class="gap-1.5 px-2 pointer-coarse:h-11 pointer-coarse:min-w-11">
        <Languages aria-hidden="true" /><span class="sr-only">{{ i18n.t('settingsLanguage') }}</span>
        <span class="hidden uppercase lg:inline">{{ i18n.locale }}</span>
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="min-w-44">
      <DropdownMenuLabel>{{ i18n.t('settingsLanguage') }}</DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuRadioGroup :model-value="i18n.locale" @update:model-value="choose">
        <DropdownMenuRadioItem v-for="option in i18n.availableLocales" :key="option.code" :value="option.code" :lang="option.code">
          {{ option.nativeName }}
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
