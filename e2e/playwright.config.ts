import { defineConfig, devices } from '@playwright/test'
import { linksFile, origin, port, results } from './site.ts'

/**
 * Whole journeys through the site, in a real browser, against both Workers with a database of their own. Every journey runs
 * for each of these learners, who differ in what a page has to cope with: a screen, a way of pointing, a language, a
 * direction, a theme, and how much motion and magnification they need.
 */
const learners = [
  { name: 'laptop', use: { viewport: { width: 1280, height: 800 }, locale: 'en-US' } },
  // German words are the longest the interface has.
  { name: 'phone in German', use: { ...devices['Pixel 7'], locale: 'de-DE' } },
  { name: 'phone in Arabic, dark', use: { ...devices['Pixel 7'], locale: 'ar', colorScheme: 'dark' as const } },
  { name: 'tablet in Chinese', use: { viewport: { width: 820, height: 1180 }, hasTouch: true, locale: 'zh-CN' } },
  // A 1280 pixel window at 400% zoom, which a page must reflow to (WCAG 1.4.10).
  { name: 'magnified, little motion', use: { viewport: { width: 320, height: 640 }, locale: 'en-US', contextOptions: { reducedMotion: 'reduce' as const } } },
]

export default defineConfig({
  testDir: 'journeys',
  outputDir: `${results}/tests`,
  // Every test makes its own people, so they run side by side, on a quarter of the machine's threads: a browser takes several.
  fullyParallel: true,
  workers: '25%',
  // A journey that fails sometimes has a cause to find (AGENTS.md), so nothing is tried again.
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: `${results}/report` }]],
  // The browser has a microphone that hears a tone, and lets a page use it when asked.
  use: { baseURL: origin, channel: 'chrome', launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: {
    command: `pnpm --dir ../frontend exec vite build --logLevel warn && node ../workers/scripts/preview-local.mjs --links ${linksFile} --outbound e2e/provider.ts`,
    // With CI set, the browser that takes the assistant's pictures starts without its sandbox, which containers do not allow. It opens the site's own pages alone.
    env: { TESTREADY_PREVIEW_PORT: String(port), CI: '1' }, timeout: 120_000,
    // It answers requests while it is still being set up, and says when everyone in it exists.
    wait: { stdout: /TestReady local preview: / },
  },
  projects: [
    { name: 'owner', testDir: '.', testMatch: 'owner.setup.ts' },
    ...learners.map(({ name, use }) => ({ name, use, dependencies: ['owner'] })),
  ],
})
