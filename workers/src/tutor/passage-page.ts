import { html } from 'hono/html'
import { localeDirection } from '@testready/shared'

export function studyPassagePage(source: { title: string; body: string; locator: string; edition?: string; sourceUrl?: string; locale?: string }) {
  return html`<!doctype html>
<html lang="${source.locale ?? ''}" dir="${source.locale ? localeDirection(source.locale) : 'auto'}">
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${source.title}</title>
<style>
  html { color-scheme: light dark; }
  main { max-width: 68ch; margin: 2rem auto; padding-inline: 1rem; font: 1rem/1.6 system-ui; overflow-wrap: anywhere; }
  h1 { line-height: 1.2; }
  article { white-space: pre-wrap; }
</style>
<main>
  <h1>${source.title}</h1>
  <p>${[source.edition, source.locator].filter(Boolean).join(' · ')}</p>
  <article>${source.body}</article>
  ${source.sourceUrl ? html`<p><a href="${source.sourceUrl}" rel="noreferrer">${new URL(source.sourceUrl).hostname}</a></p>` : ''}
</main>
</html>`
}
