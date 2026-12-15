import { breakpointsTailwind, createSharedComposable, useBreakpoints, useMediaQuery } from '@vueuse/core'

/**
 * The layouts that change in script as well as in CSS, at the theme's breakpoints (Tailwind's, so each matches the CSS
 * variant of the same width), as reactive flags shared by every component that reads them:
 *
 * - `listBesideRecord` (`lg`): a list beside the record it opens.
 * - `tutorDock` (`lg`): the tutor in a side panel beside what it explains, and a citation in a side sheet beside the
 *   tutor; narrower screens open both as bottom sheets.
 * - `boardWide` (`md`): a lesson's board; narrower screens show a lecture's current page in one column and open sheets
 *   from the bottom.
 * - `sidebarSheet` (below `md`, the generated sidebar's own breakpoint): an area's sidebar opens as a sheet.
 *
 * And `hoverless`: the device's main pointer cannot hover, as on a touch screen.
 */
export const useLayoutBreakpoints = createSharedComposable(() => {
  const screens = useBreakpoints(breakpointsTailwind)
  return {
    listBesideRecord: screens.greaterOrEqual('lg'),
    tutorDock: screens.greaterOrEqual('lg'),
    boardWide: screens.greaterOrEqual('md'),
    sidebarSheet: screens.smaller('md'),
    hoverless: useMediaQuery('(hover: none)'),
  }
})
