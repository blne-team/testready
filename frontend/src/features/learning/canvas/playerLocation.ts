import type { CanvasItem } from '@testready/shared'

export const pageAt = (pages: ReadonlyMap<string, number>, item: CanvasItem) => pages.get(item.id) ?? item.page ?? 1
export const clipSource = (url: string, startMs = 0) => `${url}#t=${startMs / 1000}`
export const isVideo = (contentType: string) => contentType.startsWith('video/')
