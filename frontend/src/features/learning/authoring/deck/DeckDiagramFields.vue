<script setup lang="ts">
import { useId } from 'vue'
import { Plus, Trash2 } from '@lucide/vue'
import { deckLimits, type SlideDiagram } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Field, FieldLabel } from '@/ui/components/field'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import DeckErrors from './DeckErrors.vue'
import DeckTextField from './DeckTextField.vue'
import { addDiagramNode } from './deckFields'

const props = defineProps<{ diagram: SlideDiagram }>()
const i18n = useI18nStore()
const id = useId()

function deleteNode(index: number) {
  const [node] = props.diagram.nodes.splice(index, 1)
  if (node) props.diagram.edges = props.diagram.edges.filter(edge => edge.from !== node.id && edge.to !== node.id)
}
</script>

<template>
  <div class="grid gap-3">
    <Field class="gap-1">
      <FieldLabel :for="id">{{ i18n.t('deckDirection') }}</FieldLabel>
      <NativeSelect :id="id" v-model="diagram.direction">
        <NativeSelectOption value="across">{{ i18n.t('deckAcross') }}</NativeSelectOption>
        <NativeSelectOption value="down">{{ i18n.t('deckDown') }}</NativeSelectOption>
      </NativeSelect>
    </Field>
    <fieldset v-for="(node, index) in diagram.nodes" :key="node.id" class="grid gap-2 rounded-md border p-2">
      <legend class="px-1 text-sm font-medium">{{ i18n.t('deckNumbered', { label: i18n.t('deckNode'), n: index + 1 }) }}</legend>
      <DeckTextField v-model="node.label" :label="i18n.t('canvasLabel')" :max="deckLimits.nodeLabelChars" :path="`visual.nodes.${index}.label`" />
      <div class="flex items-end gap-2">
        <Field class="min-w-0 flex-1 gap-1">
          <FieldLabel :for="`${id}-node-${node.id}`">{{ i18n.t('deckShape') }}</FieldLabel>
          <NativeSelect :id="`${id}-node-${node.id}`" v-model="node.shape" class="w-full">
            <NativeSelectOption value="box">{{ i18n.t('canvasRectangle') }}</NativeSelectOption>
            <NativeSelectOption value="round">{{ i18n.t('deckRound') }}</NativeSelectOption>
            <NativeSelectOption value="decision">{{ i18n.t('deckDecision') }}</NativeSelectOption>
          </NativeSelect>
        </Field>
        <Button type="button" variant="ghost" size="icon-sm" :disabled="diagram.nodes.length <= 2" :aria-label="i18n.t('canvasDelete')"
          @click="deleteNode(index)"><Trash2 aria-hidden="true" /></Button>
      </div>
    </fieldset>
    <DeckErrors path="visual.nodes" />
    <Button type="button" size="sm" variant="outline" class="justify-self-start" :disabled="diagram.nodes.length >= deckLimits.diagramNodes"
      @click="addDiagramNode(diagram)"><Plus aria-hidden="true" />{{ i18n.t('deckAddNode') }}</Button>
    <fieldset v-for="(edge, index) in diagram.edges" :key="index" class="grid gap-2 rounded-md border p-2">
      <legend class="px-1 text-sm font-medium">{{ i18n.t('deckNumbered', { label: i18n.t('deckEdge'), n: index + 1 }) }}</legend>
      <div class="grid grid-cols-2 gap-2">
        <Field v-for="endpoint in (['from', 'to'] as const)" :key="endpoint" class="min-w-0 gap-1">
          <FieldLabel :for="`${id}-${index}-${endpoint}`">{{ i18n.t(endpoint === 'from' ? 'deckFrom' : 'deckTo') }}</FieldLabel>
          <NativeSelect :id="`${id}-${index}-${endpoint}`" v-model="edge[endpoint]" class="w-full" v-bind="i18n.content">
            <NativeSelectOption v-for="node in diagram.nodes" :key="node.id" :value="node.id"
              :disabled="node.id === edge[endpoint === 'from' ? 'to' : 'from']">{{ node.label || node.id }}</NativeSelectOption>
          </NativeSelect>
        </Field>
      </div>
      <div class="grid grid-cols-[1fr_auto] items-end gap-2">
        <DeckTextField v-model="edge.label" :label="i18n.t('canvasLabel')" :max="deckLimits.edgeLabelChars" :path="`visual.edges.${index}.label`" />
        <Button type="button" variant="ghost" size="icon-sm" :aria-label="i18n.t('canvasDelete')" @click="diagram.edges.splice(index, 1)">
          <Trash2 aria-hidden="true" />
        </Button>
      </div>
    </fieldset>
    <DeckErrors path="visual.edges" />
    <Button type="button" size="sm" variant="outline" class="justify-self-start" :disabled="diagram.edges.length >= deckLimits.diagramEdges || diagram.nodes.length < 2"
      @click="diagram.edges.push({ from: diagram.nodes[0]!.id, to: diagram.nodes[1]!.id, label: '' })">
      <Plus aria-hidden="true" />{{ i18n.t('deckAddEdge') }}
    </Button>
  </div>
</template>
