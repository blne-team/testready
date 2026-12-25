/** How long the object URL outlives the click: browsers read it asynchronously (FileSaver.js waits as long). */
const urlLifetime = 40_000

/** Saves `blob` as a file named `name` through a temporary object URL. */
export function downloadFile(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), urlLifetime)
}
