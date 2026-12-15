import type { RouteLocationNormalized } from 'vue-router'

/** The page a location shows: its deepest record with a component of its own (a place's conversation addresses render none). */
const page = (route: RouteLocationNormalized) =>
  [...route.matched].reverse().find(record => Object.keys(record.components ?? {}).length)

/**
 * Where a location is, whatever conversation of the place it has open (`chatId`): the page it shows and its parameters.
 * Two locations with the same key are one place: the router keeps the scroll position, Learning keeps the page and its
 * tutor, and a board is not left, while one of the place's conversations opens or closes.
 */
export function placeKey(route: RouteLocationNormalized) {
  const { chatId: _chat, ...params } = route.params
  return JSON.stringify([page(route)?.path, params])
}

/** Whether two locations are one place (`placeKey`). */
export const samePlace = (to: RouteLocationNormalized, from: RouteLocationNormalized) => placeKey(to) === placeKey(from)
