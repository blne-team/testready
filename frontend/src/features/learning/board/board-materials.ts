import { onScopeDispose, shallowReactive } from 'vue'
import type { DocumentRef, Material } from '@testready/shared'
import { readMaterial } from '@/app/materials'

const keyOf = ({ materialId, revision }: DocumentRef) => `${materialId}:${revision}`

/**
 * The materials a board's document viewers show, each read once while the board is open (`GET /catalog/materials/…`) and
 * kept in memory: its title, original and sections. `material` answers what is read so far (undefined while it loads,
 * null when it could not be read) and reads it the first time; `retry` reads a failed one again.
 */
export function useBoardMaterials() {
  const read = shallowReactive(new Map<string, Material | null>())
  const loading = new Set<string>()
  const aborter = new AbortController()
  onScopeDispose(() => aborter.abort())

  function load(document: DocumentRef) {
    const key = keyOf(document)
    if (read.has(key) || loading.has(key)) return
    loading.add(key)
    readMaterial(document, aborter.signal)
      .then(material => read.set(key, material), () => { if (!aborter.signal.aborted) read.set(key, null) })
      .finally(() => loading.delete(key))
  }

  return {
    material(document: DocumentRef) {
      load(document)
      return read.get(keyOf(document))
    },
    retry(document: DocumentRef) {
      read.delete(keyOf(document))
      load(document)
    },
  }
}
