// Preserve the reader's viewport when a live panel replaces its descendants.
export function keepView(root: HTMLElement, retainedDOM = false): () => void {
  const ancestors: { node: HTMLElement; top: number; left: number }[] = []
  for (let node: HTMLElement | null = root; node; node = node.parentElement)
    ancestors.push({ node, top: node.scrollTop, left: node.scrollLeft })
  const keyed = Array.from(
    root.querySelectorAll<HTMLElement>('[data-view-anchor], [data-key], [id]')
  )
  const key = (node: HTMLElement): string => node.dataset.viewAnchor ?? node.dataset.key ?? node.id
  const positions = new Map(
    keyed.map((node) => [key(node), { top: node.scrollTop, left: node.scrollLeft }])
  )
  const disclosures = new Map(
    Array.from(root.querySelectorAll<HTMLDetailsElement>('details[data-key]')).map((node) => [
      node.dataset.key!,
      node.open
    ])
  )
  const focused = root.contains(document.activeElement)
    ? (document.activeElement as HTMLElement)
    : null
  const focusKey = focused ? key(focused) : ''
  const selection =
    focused instanceof HTMLTextAreaElement || focused instanceof HTMLInputElement
      ? [focused.selectionStart, focused.selectionEnd]
      : null
  const viewport = root.getBoundingClientRect()
  const visible = keyed.filter((node) => {
    if (!node.dataset.viewAnchor) return false
    const rect = node.getBoundingClientRect()
    return rect.height > 0 && rect.bottom > viewport.top && rect.top < viewport.bottom
  })
  // Choose the visible message/check, rather than its enclosing scenario card.
  const anchors = visible.filter(
    (node) => !visible.some((child) => child !== node && node.contains(child))
  )
  const anchor =
    [...anchors].reverse().find((node) => {
      const rect = node.getBoundingClientRect()
      return rect.top <= viewport.top + 4 && rect.bottom > viewport.top + 4
    }) ?? anchors.find((node) => node.getBoundingClientRect().top >= viewport.top)
  const anchorKey = anchor ? key(anchor) : ''
  const offset = anchor ? anchor.getBoundingClientRect().top - viewport.top : 0
  // Horizontal code and table scroll positions have no global ID.
  const nested = Array.from(
    root.querySelectorAll<HTMLElement>('pre, .lab-table-scroll, textarea')
  ).map((node, index) => ({ index, top: node.scrollTop, left: node.scrollLeft }))
  return () => {
    const nodes = Array.from(
      root.querySelectorAll<HTMLElement>('[data-view-anchor], [data-key], [id]')
    )
    if (!retainedDOM) {
      for (const node of Array.from(root.querySelectorAll<HTMLDetailsElement>('details[data-key]')))
        if (disclosures.has(node.dataset.key!)) node.open = disclosures.get(node.dataset.key!)!
      for (const node of nodes) {
        const position = positions.get(key(node))
        if (position) {
          node.scrollTop = position.top
          node.scrollLeft = position.left
        }
      }
      const nestedNodes = root.querySelectorAll<HTMLElement>('pre, .lab-table-scroll, textarea')
      for (const item of nested) {
        const node = nestedNodes[item.index]
        if (node) {
          node.scrollTop = item.top
          node.scrollLeft = item.left
        }
      }
    }
    for (const { node, top, left } of ancestors) {
      node.scrollTop = top
      node.scrollLeft = left
    }
    const next = nodes.find((node) => key(node) === anchorKey)
    if (next && root.scrollHeight > root.clientHeight)
      root.scrollTop += next.getBoundingClientRect().top - root.getBoundingClientRect().top - offset
    if (focusKey) {
      const nextFocus = nodes.find((node) => key(node) === focusKey)
      if (nextFocus && nextFocus !== document.activeElement)
        nextFocus.focus({ preventScroll: true })
      if (
        selection &&
        (nextFocus instanceof HTMLTextAreaElement || nextFocus instanceof HTMLInputElement)
      ) {
        try {
          nextFocus.setSelectionRange(selection[0], selection[1])
        } catch {}
      }
    }
  }
}
