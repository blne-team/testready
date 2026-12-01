<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { Exam, ExamCatalog } from '../shared/catalog'

const exams = ref<Exam[]>([])
const state = ref<'loading' | 'ready' | 'error'>('loading')

async function loadCatalog() {
  state.value = 'loading'

  try {
    const response = await fetch('/api/exams')
    if (!response.ok) {
      throw new Error('The exam catalog request failed.')
    }

    const catalog: ExamCatalog = await response.json()
    exams.value = catalog.exams
    state.value = 'ready'
  } catch {
    state.value = 'error'
  }
}

onMounted(loadCatalog)
</script>

<template>
  <header class="site-header">
    <div class="page-width wordmark">TestReady</div>
  </header>

  <main class="page-width">
    <h1>Exam catalog</h1>
    <p class="intro">Browse the exams we’re building practice for.</p>

    <p v-if="state === 'loading'" role="status">Loading exams…</p>
    <div v-else-if="state === 'error'">
      <p role="alert">The exam catalog couldn’t load.</p>
      <button type="button" @click="loadCatalog">Try again</button>
    </div>
    <p v-else-if="exams.length === 0">There are no exams in the catalog yet.</p>
    <ul v-else class="exam-list" aria-label="Exams">
      <li v-for="exam in exams" :key="exam.slug">
        <h2>{{ exam.name }}</h2>
        <p>{{ exam.credential }} · {{ exam.category }}</p>
      </li>
    </ul>
  </main>
</template>
