import { computed, defineComponent, h, useId, type PropType, type VNode } from 'vue'
import { illustrationAttributes, readIllustration, type BoardObjectOf, type IllustrationNode } from '@testready/shared'
import { useActiveLesson } from '../player/useLessonPlayback'
import { MovingPart } from './presentation'

/**
 * The parser admits drawing elements only. Vue creates SVG nodes and text, never raw markup. A named element is a part:
 * the marks a step puts on it (`marks`, `lesson-part-<mark>` classes by part) draw copies of its shapes in the accent, a
 * glow under it for a highlight and an outline over it for a circle or an underline, and a cue or control moves the part
 * with its marks.
 */
export default defineComponent({
  props: {
    item: { type: Object as PropType<BoardObjectOf<'illustration', 'page'>>, required: true },
    marks: { type: Object as PropType<Readonly<Record<string, string>>>, default: undefined },
  },
  setup(props) {
    const { frame } = useActiveLesson()
    const prefix = useId() + '-'
    const drawing = computed(() => readIllustration(props.item.svg))

    /** A part's shapes without their ids, which the mark's class paints in the accent. */
    function copy(node: IllustrationNode, mark?: string): VNode {
      const { id: _id, ...attrs } = illustrationAttributes(node, prefix)
      const children = node.children.map(child => typeof child === 'string' ? child : copy(child))
      return h(node.tag, mark ? { ...attrs, class: mark, 'aria-hidden': 'true' } : attrs, children)
    }

    function render(node: IllustrationNode): VNode {
      const attrs = illustrationAttributes(node, prefix)
      const children = node.children.map(child => typeof child === 'string' ? child : render(child))
      if (node.tag === 'svg') {
        return h('svg', { ...attrs, class: 'size-full', width: '100%', height: '100%', role: 'img', 'aria-label': props.item.alt }, children)
      }
      const shape = h(node.tag, attrs, children)
      const id = node.attributes.id
      const marks = id ? props.marks?.[id] : undefined
      const under = marks?.includes('lesson-part-highlight') ? [copy(node, 'illustration-glow')] : []
      const over = marks?.includes('lesson-part-circle') || marks?.includes('lesson-part-underline') ? [copy(node, 'illustration-outline')] : []
      const present = id && frame.value.presentation(props.item.id, id)
      if (present) return h(MovingPart, { sample: present, shape, under, over })
      return under.length || over.length ? h('g', [...under, shape, ...over]) : shape
    }
    return () => drawing.value ? render(drawing.value.root) : props.item.alt
  },
})
