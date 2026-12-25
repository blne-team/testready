<script setup lang="ts">
import { useI18nStore } from '@/i18n/store'
import { DropdownMenuRadioGroup, DropdownMenuRadioItem } from '@/ui/components/dropdown-menu'

/** The interface languages this site offers, as the choices of a menu, padded alike on both sides since the mark of the chosen one is at the start, wherever that is. */
const i18n = useI18nStore()

function choose(code: unknown) {
  const option = i18n.availableLocales.find(locale => locale.code === code)
  if (option) i18n.setLocale(option.code)
}
</script>

<template>
  <DropdownMenuRadioGroup :model-value="i18n.locale" @update:model-value="choose">
    <DropdownMenuRadioItem v-for="option in i18n.availableLocales" :key="option.code" :value="option.code" :lang="option.code" class="px-8">
      {{ option.nativeName }}
    </DropdownMenuRadioItem>
  </DropdownMenuRadioGroup>
</template>
