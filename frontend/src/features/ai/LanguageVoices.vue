<script setup lang="ts">
import { Plus, X } from '@lucide/vue'
import { aiFieldLimits, speechLimits, supportedLocales, type AiSpeechVoice } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { FieldDescription, FieldLegend, FieldSet } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'

/** The voices of particular languages, each with its pace where the provider takes one (`paced`). */
const voices = defineModel<AiSpeechVoice[]>({ required: true })
defineProps<{ paced: boolean; submitted: boolean; disabled: boolean }>()
const i18n = useI18nStore()
const pace = speechLimits.speed
const taken = (language: string) => voices.value.some(voice => voice.language === language)
function add() {
  const language = supportedLocales.find(({ code }) => !taken(code))
  if (language) voices.value.push({ language: language.code, voice: '', speed: pace.normal })
}
</script>

<template>
  <FieldSet class="min-w-0 gap-3">
    <FieldLegend variant="label">{{ i18n.t('workspaceAiLanguageVoices') }}</FieldLegend>
    <FieldDescription>{{ i18n.t('workspaceAiLanguageVoicesHint') }}</FieldDescription>
    <ul v-if="voices.length" class="grid gap-3">
      <li v-for="(entry, index) in voices" :key="entry.language" class="flex flex-wrap items-center gap-2">
        <NativeSelect v-model="entry.language" class="basis-32" :disabled="disabled" :aria-label="i18n.t('workspaceAiVoiceLanguage')">
          <NativeSelectOption v-for="{ code, nativeName } in supportedLocales" :key="code" :value="code" :lang="code" :disabled="code !== entry.language && taken(code)">{{ nativeName }}</NativeSelectOption>
        </NativeSelect>
        <Input v-model="entry.voice" class="min-w-0 flex-1 basis-36" dir="ltr" autocomplete="off" spellcheck="false" :maxlength="aiFieldLimits.voiceChars" :disabled="disabled" :aria-invalid="submitted && !entry.voice.trim()"
          :aria-label="`${i18n.t('workspaceAiVoice')} · ${i18n.languageName(entry.language)}`" />
        <Input v-if="paced" v-model.number="entry.speed" class="w-20 tabular-nums" type="number" inputmode="decimal" :min="pace.min" :max="pace.max" :step="pace.step" :disabled="disabled"
          :aria-label="i18n.t('workspaceAiVoicePace', { language: i18n.languageName(entry.language) })" />
        <Button type="button" variant="ghost" size="icon-sm" class="pointer-coarse:size-11" :disabled="disabled" :aria-label="i18n.t('workspaceAiRemoveLanguageVoice', { language: i18n.languageName(entry.language) })" @click="voices.splice(index, 1)"><X aria-hidden="true" /></Button>
      </li>
    </ul>
    <Button v-if="voices.length < supportedLocales.length" type="button" variant="outline" size="sm" class="justify-self-start pointer-coarse:h-11" :disabled="disabled" @click="add"><Plus aria-hidden="true" />{{ i18n.t('workspaceAiAddLanguageVoice') }}</Button>
  </FieldSet>
</template>
