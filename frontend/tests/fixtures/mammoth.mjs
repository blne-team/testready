import { createRequire } from 'node:module'

/** mammoth as the browser runs it: its browser build, which reads a document from an `arrayBuffer`. */
const mammoth = createRequire(import.meta.url)('mammoth/mammoth.browser.js')
export const { convertToHtml, images } = mammoth
