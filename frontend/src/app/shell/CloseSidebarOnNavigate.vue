<script setup lang="ts">
import { watch } from 'vue'
import { useRoute } from 'vue-router'
import { useSidebar } from '@/ui/components/sidebar'

/** On phones the staff sidebar is a sheet over the page; following one of its links closes it. Renders nothing. */
const route = useRoute()
const { setOpenMobile } = useSidebar()
watch(() => route.fullPath, () => setOpenMobile(false))
</script>

<template><slot /></template>
