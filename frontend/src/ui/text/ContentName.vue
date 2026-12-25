<script setup lang="ts">
import { useI18nStore } from '@/i18n/store'

/**
 * A name from the organization's content, such as a lecture's title, among the interface's own words: read in the
 * content's language and direction, and placed where the page puts it, also when the two run opposite ways.
 */
const i18n = useI18nStore()
</script>

<template><bdi v-bind="i18n.content"><slot /></bdi></template>
