/** The first letters of a name's first `words` words, for the picture of who or what has no other. */
export const initials = (name: string, locale: string, words = 1) =>
  // Kept apart, so that the letters of a joined script do not run into a word.
  name.trim().split(/\s+/).slice(0, words).map(word => [...word][0] ?? '').join('\u200c').toLocaleUpperCase(locale)
