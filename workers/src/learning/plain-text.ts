import MarkdownIt, { type Token } from 'markdown-it'

const parser = new MarkdownIt('commonmark')

const inline = (children: Token[]) => children.map(child =>
  child.type === 'softbreak' || child.type === 'hardbreak' ? '\n' : ['text', 'code_inline', 'image'].includes(child.type) ? child.content : '').join('')

/**
 * Markdown, such as a question's analysis, as the plain text it reads as, for a board note that shows text as written:
 * one line per paragraph, heading or list item (with its marker), code as written, and emphasis and links as their text.
 */
export function plainText(markdown: string) {
  const lines: string[] = []
  let marker = ''
  for (const token of parser.parse(markdown, {})) {
    if (token.type === 'list_item_open') marker = `${token.info}${token.markup} `
    else if (token.type === 'inline') {
      lines.push(marker + inline(token.children ?? []))
      marker = ''
    } else if (token.type === 'fence' || token.type === 'code_block') lines.push(token.content.replace(/\n$/, ''))
  }
  return lines.join('\n')
}
