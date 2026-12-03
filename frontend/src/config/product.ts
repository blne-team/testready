import type { Locale } from '../i18n/locales'

export const product: {
  name: string
  logo: string
  repositoryUrl: string
  defaultLocale: Locale
  nativeRelayUrl: string
  nativeUpdates: boolean
} = {
  name: 'TestReady',
  logo: '/logo.png',
  repositoryUrl: 'https://github.com/blne-team/testready',
  defaultLocale: 'en',
  nativeRelayUrl: '',
  nativeUpdates: false,
}
