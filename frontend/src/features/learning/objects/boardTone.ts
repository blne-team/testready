import type { BoardColor } from '@testready/shared'

/**
 * The one mapping of the board's colours to the theme's `--board-*` tokens, as text colours (drawings paint with
 * `currentColor`). A lesson page (the chalkboard) and the plain board (`board-paper`) each give the tokens their own
 * shade, so every colour reads on either.
 */
export const boardTone: Record<BoardColor, string> = {
  ink: 'text-board-foreground',
  yellow: 'text-board-accent',
  green: 'text-board-green',
  blue: 'text-board-blue',
  red: 'text-board-red',
  violet: 'text-board-violet',
}

/** The same mapping as custom properties, for what paints outside a CSS class: a plot's graphs, drawn by function-plot. */
export const boardToken: Record<BoardColor, string> = {
  ink: '--board-foreground',
  yellow: '--board-accent',
  green: '--board-green',
  blue: '--board-blue',
  red: '--board-red',
  violet: '--board-violet',
}
