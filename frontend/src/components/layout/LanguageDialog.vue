<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useI18nStore } from '@/stores/i18n'
import { CheckIcon, LanguageIcon, XMarkIcon } from '@heroicons/vue/24/outline'

const emit = defineEmits<{ (e: 'close'): void }>()

const i18n = useI18nStore()
const dialog = ref<HTMLDialogElement>()

onMounted(() => dialog.value?.showModal())
</script>

<template>
  <dialog
    ref="dialog"
    class="m-auto w-[calc(100%-2rem)] max-w-md p-0 rounded-[32px] shadow-2xl"
    style="background-color: rgb(var(--md-surface-container-high)); color: rgb(var(--md-on-surface));"
    aria-labelledby="interface-language"
    @click.self="emit('close')"
    @cancel.prevent="emit('close')"
  >
    <div class="p-6">
      <div class="flex items-center justify-between mb-4">
        <div class="flex items-center gap-2.5">
          <div
            class="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0"
            style="background-color: rgb(var(--md-primary-container)); color: rgb(var(--md-on-primary-container));"
          >
            <LanguageIcon class="w-5 h-5" />
          </div>
          <h2 id="interface-language" class="text-title-md font-bold tracking-tight">{{ i18n.t('settingsLanguage') }}</h2>
        </div>
        <button class="btn-icon !w-9 !h-9" type="button" :aria-label="i18n.t('pubClose')" @click="emit('close')">
          <XMarkIcon class="w-5 h-5" />
        </button>
      </div>

      <!-- Language List -->
      <div class="space-y-1.5 max-h-[60vh] overflow-y-auto pr-1">
        <button
          v-for="item in i18n.supportedLocales"
          :key="item.code"
          :aria-pressed="i18n.locale === item.code"
          class="w-full flex items-center justify-between px-4 py-3 rounded-2xl text-start transition-all duration-200 cursor-pointer border active:scale-[0.98]"
          :style="i18n.locale === item.code
            ? {
                backgroundColor: 'rgb(var(--md-primary-container))',
                color: 'rgb(var(--md-on-primary-container))',
                borderColor: 'rgb(var(--md-primary))',
              }
            : {
                backgroundColor: 'rgb(var(--md-surface-container-lowest))',
                color: 'rgb(var(--md-on-surface))',
                borderColor: 'rgb(var(--md-outline-variant)/0.3)',
              }"
          @click="i18n.setLocale(item.code); emit('close')"
        >
          <span :lang="item.code" class="text-sm font-bold leading-tight">{{ item.nativeName }}</span>
          <CheckIcon
            v-if="i18n.locale === item.code"
            class="w-5 h-5 animate-spring-pop shrink-0"
          />
        </button>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
dialog::backdrop {
  background: rgb(0 0 0 / 0.4);
  backdrop-filter: blur(4px);
}
</style>
