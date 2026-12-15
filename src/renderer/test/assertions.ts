import { findBannedWording } from '../../../scripts/checks/wording-rules'

const TEXT_ATTRIBUTES = ['aria-label', 'aria-description', 'title', 'placeholder', 'alt'] as const

/**
 * Fails when rendered UI chrome carries banned probability or verdict wording: the text content
 * and the aria-label, aria-description, title, placeholder and alt attributes of `root` and
 * every descendant. Call it from every component test of a screen.
 */
export function expectNoBannedWording(root: HTMLElement): void {
  const found = new Set<string>()

  const check = (text: string, where: string): void => {
    for (const hit of findBannedWording(text)) {
      found.add(`"${hit.match}" (${hit.ruleId}) in ${where}`)
    }
  }

  check(root.textContent ?? '', 'text content')

  // textContent glues neighbouring elements together (`<p>false</p><b>ok</b>` reads "falseok"),
  // which hides a word at an element edge from the word-boundary patterns. Check each text node too.
  const textNodes = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = textNodes.nextNode(); node !== null; node = textNodes.nextNode()) {
    check(node.textContent ?? '', 'text content')
  }

  for (const element of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
    for (const attribute of TEXT_ATTRIBUTES) {
      const value = element.getAttribute(attribute)
      if (value !== null) {
        check(value, `${attribute} on <${element.tagName.toLowerCase()}>`)
      }
    }
  }

  if (found.size > 0) {
    const lines = [...found].map((line) => `  - ${line}`)
    throw new Error(`Banned wording in rendered UI:\n${lines.join('\n')}`)
  }
}
