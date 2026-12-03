<script setup lang="ts">
import { computed } from 'vue'
import { ArrowRightIcon, SparklesIcon } from '@heroicons/vue/24/outline'
import { canUseHostedTutor } from '@exameow/shared'
import { exams, localizeExam } from '@/config/catalog'
import { localeDirection } from '@/i18n/locales'
import { useI18nStore } from '@/stores/i18n'
import { useHostedSession } from '@/stores/hostedSession'

const i18n = useI18nStore()
const session = useHostedSession()
const canAskAi = computed(() => session.account && canUseHostedTutor(session.account))
const entries = computed(() => exams.map(exam => localizeExam(exam, i18n.locale)))
</script>

<template>
  <div class="catalog">
    <header class="catalog-header">
      <h1>{{ i18n.t('catalogTitle') }}</h1>
      <p>{{ i18n.t('catalogIntro') }}</p>
      <RouterLink v-if="canAskAi" class="btn-tonal mt-4 gap-2" :to="{ name: 'search-text', query: { mode: 'explain' } }">
        <SparklesIcon class="size-5" aria-hidden="true" />{{ i18n.t('workspaceAiAskTutor') }}
      </RouterLink>
    </header>

    <p v-if="entries.length === 0">{{ i18n.t('catalogEmpty') }}</p>
    <ul v-else class="catalog-list">
      <li v-for="entry in entries" :key="entry.slug" class="catalog-entry">
        <div :lang="entry.locale" :dir="localeDirection(entry.locale)">
          <p class="catalog-category">
            <span>{{ entry.credential }}</span>
            <span>{{ entry.category }}</span>
          </p>
          <h2>{{ entry.name }}</h2>
          <p class="catalog-description">{{ entry.description }}</p>
        </div>
        <div class="catalog-actions">
          <p class="catalog-details">
            <span :lang="entry.locale">{{ i18n.supportedLocales.find(item => item.code === entry.locale)?.nativeName }}</span>
          </p>
          <RouterLink class="btn-filled" :to="{ name: 'my-practice', query: { set: entry.slug, locale: entry.locale } }">
            {{ i18n.t('tryPracticeSample') }}
            <ArrowRightIcon aria-hidden="true" class="w-4 h-4 rtl:rotate-180" />
          </RouterLink>
        </div>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.catalog {
  max-width: 54rem;
  margin-inline: auto;
  padding: clamp(1rem, 5vw, 3rem) clamp(0.25rem, 2vw, 1.25rem) 2rem;
}

.catalog-header {
  margin-bottom: clamp(1.5rem, 5vw, 3rem);
}

.catalog-header h1 {
  font-size: clamp(2rem, 5.5vw, 3.35rem);
  font-weight: 700;
  line-height: 1.08;
  letter-spacing: -0.035em;
  margin-bottom: 0.65rem;
}

.catalog-header p,
.catalog-description,
.catalog-details {
  color: rgb(var(--md-on-surface-variant));
}

.catalog-list {
  border-block-start: 1px solid rgb(var(--md-outline-variant));
}

.catalog-entry {
  display: grid;
  gap: 1.25rem;
  align-items: center;
  padding: clamp(1rem, 3.5vw, 1.9rem) clamp(0.75rem, 3vw, 1.75rem);
  border-block-end: 1px solid rgb(var(--md-outline-variant));
  border-inline-start: 4px solid rgb(var(--md-primary));
  background: rgb(var(--md-surface-container-low));
}

.catalog-category {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 0.65rem;
  align-items: baseline;
  color: rgb(var(--md-on-surface-variant));
  font-size: 0.875rem;
}

.catalog-category span:first-child {
  font-weight: 650;
  color: rgb(var(--md-primary));
}

.catalog-entry h2 {
  font-size: clamp(1.35rem, 3vw, 1.75rem);
  font-weight: 700;
  line-height: 1.2;
  margin-block: 0.45rem;
}

.catalog-description {
  max-width: 42ch;
}

.catalog-actions {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  align-items: start;
}

.catalog-details {
  font-size: 0.875rem;
}

@media (min-width: 44rem) {
  .catalog-entry {
    grid-template-columns: minmax(0, 1fr) minmax(0, 16rem);
  }

  .catalog-actions {
    align-items: end;
  }
}
</style>
