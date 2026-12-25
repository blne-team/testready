import { computed, defineComponent, h, type PropType } from 'vue'
import type { BoardObjectOf } from '@testready/shared'
import { useActiveLesson } from '../player/useLessonPlayback'
import { drawing } from './drawing'
import { MovingPart } from './presentation'

/**
 * The named parts of a lesson image, over the image in its own pixels. The overlay fits its view box as `object-contain`
 * fits the image, so a part stays on its feature at any box size, letterboxing included. A part shows while a step marks
 * it or a cue or control presents it.
 */
export default defineComponent({
  props: {
    item: { type: Object as PropType<BoardObjectOf<'image', 'page'>>, required: true },
    natural: { type: Object as PropType<{ width: number; height: number }>, required: true },
    /** Classes of the marks on parts, by part id (`lesson-part-<mark>`). */
    marks: { type: Object as PropType<Readonly<Record<string, string>>>, default: undefined },
  },
  setup(props) {
    const { frame } = useActiveLesson()
    const shown = computed(() => (props.item.parts ?? []).flatMap(part => {
      const marks = props.marks?.[part.id]
      const present = frame.value.presentation(props.item.id, part.id)
      return marks || present ? [{ part, marks, present }] : []
    }))

    return () => {
      const { width, height } = props.natural
      return h('svg', {
        class: 'pointer-events-none absolute inset-0 size-full overflow-visible', viewBox: `0 0 ${width} ${height}`,
        preserveAspectRatio: 'xMidYMid meet', role: 'group',
      }, shown.value.map(({ part, marks, present }) => {
        const x = part.box.x * width / 100
        const y = part.box.y * height / 100
        const w = part.box.width * width / 100
        const hgt = part.box.height * height / 100
        const geometry = part.shape === 'ellipse'
          ? { cx: x + w / 2, cy: y + hgt / 2, rx: w / 2, ry: hgt / 2 }
          : { x, y, width: w, height: hgt }
        const shape = h(part.shape === 'ellipse' ? 'ellipse' : 'rect', {
          ...geometry, role: 'img', 'aria-label': part.text, 'vector-effect': 'non-scaling-stroke', 'stroke-width': drawing.width,
          class: ['stroke-board-accent', marks?.includes('lesson-part-highlight') ? 'fill-board-accent/30' : 'fill-transparent'],
        })
        return present ? h(MovingPart, { key: part.id, sample: present, shape }) : h('g', { key: part.id }, [shape])
      }))
    }
  },
})
