<script setup lang="ts">
import { Check, Languages } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/ui/components/dropdown-menu'

/** The interface language picker. It lists only the languages this site offers and is hidden when it offers one. */
const i18n = useI18nStore()
</script>

<template>
  <DropdownMenu v-if="i18n.availableLocales.length > 1">
    <DropdownMenuTrigger as-child>
      <Button variant="ghost" size="sm" class="gap-1.5 px-2 pointer-coarse:h-11 pointer-coarse:min-w-11" :aria-label="i18n.t('settingsLanguage')">
        <Languages aria-hidden="true" />
        <span class="hidden uppercase lg:inline">{{ i18n.locale }}</span>
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="min-w-44">
      <DropdownMenuLabel>{{ i18n.t('settingsLanguage') }}</DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuItem v-for="option in i18n.availableLocales" :key="option.code" role="menuitemradio"
        :aria-checked="option.code === i18n.locale" :lang="option.code" @select="i18n.setLocale(option.code)">
        <span class="flex-1">{{ option.nativeName }}</span>
        <Check v-if="option.code === i18n.locale" class="text-primary" aria-hidden="true" />
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
