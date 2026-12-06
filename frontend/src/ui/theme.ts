import { computed, toRef, watchEffect } from 'vue'
import { createSharedComposable, useColorMode, useStorage } from '@vueuse/core'
import { Monitor, Moon, Sun } from '@lucide/vue'
import type { MessageKey } from '@/i18n/messages'

export type Theme = 'system' | 'light' | 'dark'
export type AccentColor = 'blue' | 'green' | 'coral' | 'purple' | 'amber'

export const themes = [
  { value: 'system', label: 'themeSystem', icon: Monitor },
  { value: 'light', label: 'themeLight', icon: Sun },
  { value: 'dark', label: 'themeDark', icon: Moon },
] as const satisfies readonly { value: Theme; label: MessageKey; icon: unknown }[]

/**
 * The display theme and accent chosen on this device. The theme puts `dark` on `<html>` (following the system's setting
 * for `system`) and the accent sets its `data-accent`; both are saved in local storage.
 */
export const useTheme = createSharedComposable(() => {
  const theme = useStorage<Theme>('testready-theme', 'system')
  const accent = useStorage<AccentColor>('testready-theme-accent', 'blue')
  // VueUse names the system setting `auto`.
  const mode = useColorMode({ storageRef: toRef(() => theme.value === 'system' ? 'auto' : theme.value) })
  const isDark = computed(() => mode.state.value === 'dark')
  watchEffect(() => document.documentElement.setAttribute('data-accent', accent.value))
  return { theme, accent, isDark }
})
