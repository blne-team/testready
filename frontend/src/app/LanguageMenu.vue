<script setup lang="ts">
import { Languages } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/ui/components/dropdown-menu'
import LanguageOptions from './LanguageOptions.vue'

/** The interface language of someone who has not signed in; afterwards it is in their account menu. It is hidden when the site offers one language. */
const i18n = useI18nStore()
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
      <LanguageOptions />
    </DropdownMenuContent>
  </DropdownMenu>
</template>
