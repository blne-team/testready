/** A file imported as text, such as the static assets' `_headers`. */
declare module '*?raw' {
  const text: string
  export default text
}

/** Vite's `import.meta.glob` as the tests use it: the files matching a pattern, imported as text, by path. */
interface ImportMeta {
  glob<T>(pattern: string, options: { query: '?raw'; import: 'default'; eager: true }): Record<string, T>
}
