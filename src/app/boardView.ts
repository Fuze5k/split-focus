import { BOARD_SIZE, type ScoreEntry } from '../store/board.ts'

/** Fills an <ol class="board"> with up to `size` rows. Rows are built with textContent only, never HTML. */
export function renderBoard(
  ol: HTMLElement,
  entries: readonly ScoreEntry[],
  opts: { size?: number; meId?: string; freshIds?: ReadonlySet<string>; padEmpty?: boolean } = {},
): void {
  const size = opts.size ?? BOARD_SIZE
  ol.replaceChildren()
  for (let i = 0; i < size; i++) {
    const e = entries[i]
    const li = document.createElement('li')
    if (!e) {
      if (!opts.padEmpty) break
      li.className = 'empty'
      li.append(span('---'), span(''), span('0'))
      ol.append(li)
      continue
    }
    if (e.id === opts.meId) li.classList.add('me')
    if (opts.freshIds?.has(e.id)) li.classList.add('fresh')
    const tag = span(e.tier)
    tag.className = 'tag'
    const score = span(String(e.score))
    score.style.textAlign = 'right'
    li.append(span(e.initials), tag, score)
    ol.append(li)
  }
}

function span(text: string): HTMLSpanElement {
  const s = document.createElement('span')
  s.textContent = text
  return s
}
