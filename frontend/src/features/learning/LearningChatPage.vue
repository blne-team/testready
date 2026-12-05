<script setup lang="ts">
import { watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import StudyTutor from './StudyTutor.vue'
import { useStudyChat } from './useStudyChat'
import { chatPageRoute } from './routes'
import { useLearningAccess, useLearningOverview } from './learningContext'

const learningId = useLearningOverview().value.id
const { canAsk } = useLearningAccess()
const route = useRoute()
const router = useRouter()
const chat = useStudyChat({
  learningId,
  onOpen: id => void router.replace(chatPageRoute(learningId, id)),
})
watch(() => route.params.chatId, (id, previous) => {
  if (typeof id === 'string' && id !== chat.openId.value) chat.open(id)
  else if (!id && previous && chat.openId.value) chat.startNew()
}, { immediate: true })
</script>

<template>
  <div class="flex h-[min(45rem,calc(100dvh-10rem))] min-h-80 max-w-3xl overflow-hidden rounded-lg border">
    <StudyTutor :chat="chat" :can-ask="canAsk" prompt="learningAskQuestion" />
  </div>
</template>
