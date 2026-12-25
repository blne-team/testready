import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { areas, type AreaPage } from './areas'
import { useOrganization } from '../access/organization'

/** The areas and pages the open organization offers this person, and where they are among them. */
export function useNavigation() {
  const route = useRoute()
  const organization = useOrganization()
  const offered = computed(() => organization.current
    ? areas.map(area => ({ ...area, pages: area.pages.filter(({ needs }) => !needs.length || needs.some(organization.may)) })).filter(area => area.pages.length) : [])
  /** The page an address belongs to: the one it names, or that its route says it is part of. */
  const page = computed(() => String(route.meta.partOf ?? route.name))
  const isCurrent = (entry: AreaPage) => entry.route === page.value
  const area = computed(() => offered.value.find(({ pages }) => pages.some(isCurrent)) ?? offered.value[0])
  /** The address of a page in the open organization, also from a page outside any. */
  const to = (entry: AreaPage) => ({ name: entry.route, params: { organization: organization.current!.organization.slug } })
  return { areas: offered, area, isCurrent, to }
}
