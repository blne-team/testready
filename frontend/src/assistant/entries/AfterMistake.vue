<script setup lang="ts">
import { ref, useId } from 'vue'
import { Sparkles } from '@lucide/vue'
import { assistantLimits } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Input } from '@/ui/components/input'
import { useAssistant } from '../useAssistant'

/**
 * The first word after a mistake, where the mistake is: students who may ask for help mostly do not
 * (design/platform/assistant.md#where-it-sits). It asks how they got there, and any answer goes on beside the page. No
 * model is asked before they say something, and going on is as easy as ever.
 */
const props = defineProps<{ question: string }>()
const i18n = useI18nStore()
const id = useId()
const assistant = useAssistant()
const how = ref('')
const said = ref(false)
function say(words: string) {
  if (!words.trim()) return
  said.value = true
  assistant.open = true
  void assistant.ask(words, props.question.slice(0, assistantLimits.aboutChars))
}
</script>

<template>
  <section v-if="assistant.available && !said" class="grid gap-3 rounded-xl border-2 border-primary bg-background p-4 text-foreground" :aria-labelledby="`${id}-how`">
    <h3 :id="`${id}-how`" class="flex items-center gap-2 font-semibold"><Sparkles class="size-4 shrink-0 text-primary" aria-hidden="true" />{{ i18n.t('assistantHow') }}</h3>
    <form class="flex flex-wrap gap-2" @submit.prevent="say(how)">
      <Input v-model="how" dir="auto" class="min-w-0 flex-1 basis-48 pointer-coarse:h-11" :maxlength="assistantLimits.questionChars" :aria-labelledby="`${id}-how`" :placeholder="i18n.t('assistantHowField')" />
      <Button type="submit" class="pointer-coarse:h-11" :disabled="!how.trim() || !!assistant.asking">{{ i18n.t('assistantTalk') }}</Button>
    </form>
    <div class="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" size="sm" class="pointer-coarse:h-11" :disabled="!!assistant.asking" @click="say(i18n.t('assistantGuessed'))">{{ i18n.t('assistantGuessed') }}</Button>
      <Button type="button" variant="outline" size="sm" class="pointer-coarse:h-11" :disabled="!!assistant.asking" @click="say(i18n.t('assistantShowMe'))">{{ i18n.t('assistantShowMe') }}</Button>
      <p class="text-sm text-muted-foreground">{{ i18n.t('assistantOrGoOn') }}</p>
    </div>
  </section>
</template>
