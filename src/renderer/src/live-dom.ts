// Update one report in place: keep details, text selections, scroll containers and
// input nodes alive. Event handlers on retained nodes still refer to those nodes.
const keyOf = (node: Node): string => {
  if (!(node instanceof HTMLElement)) return ''
  return (
    node.dataset.liveKey ??
    node.dataset.key ??
    node.dataset.viewAnchor ??
    (node.id
      ? 'id:' + node.id
      : node.dataset.suite
        ? 'suite:' + node.dataset.suite
        : node.dataset.testRun
          ? 'run:' + node.dataset.testRun
          : '')
  )
}
const compatible = (old: Node, next: Node): boolean =>
  old.nodeType === next.nodeType &&
  (!(old instanceof HTMLElement) ||
    (next instanceof HTMLElement &&
      old.tagName === next.tagName &&
      keyOf(old) === keyOf(next) &&
      (Boolean(keyOf(old)) || old.className === next.className)))

function syncNode(old: Node, next: Node, updateClicks: boolean): void {
  if (old.nodeType === Node.TEXT_NODE) {
    if (old.nodeValue !== next.nodeValue) old.nodeValue = next.nodeValue
    return
  }
  if (!(old instanceof HTMLElement) || !(next instanceof HTMLElement)) return
  for (const attribute of Array.from(old.attributes)) {
    if (attribute.name === 'open' && old instanceof HTMLDetailsElement) continue
    if (!next.hasAttribute(attribute.name)) old.removeAttribute(attribute.name)
  }
  for (const attribute of Array.from(next.attributes)) {
    if (attribute.name === 'open' && old instanceof HTMLDetailsElement) continue
    if (old.getAttribute(attribute.name) !== attribute.value)
      old.setAttribute(attribute.name, attribute.value)
  }
  if (old instanceof HTMLInputElement && next instanceof HTMLInputElement) {
    if (old.value !== next.value) old.value = next.value
    old.checked = next.checked
    old.disabled = next.disabled
    old.readOnly = next.readOnly
  } else if (old instanceof HTMLTextAreaElement && next instanceof HTMLTextAreaElement) {
    if (old.value !== next.value) old.value = next.value
    old.disabled = next.disabled
    old.readOnly = next.readOnly
    return
  } else if (old instanceof HTMLButtonElement && next instanceof HTMLButtonElement) {
    old.disabled = next.disabled
  }
  if (updateClicks) old.onclick = next.onclick
  syncLiveChildren(old, next, updateClicks)
}

export function syncLiveChildren(
  parent: HTMLElement,
  next: HTMLElement,
  updateClicks = false
): void {
  const remaining = new Set(Array.from(parent.childNodes))
  let cursor: ChildNode | null = parent.firstChild
  for (const desired of Array.from(next.childNodes)) {
    const key = keyOf(desired)
    let match: ChildNode | undefined
    if (key)
      match = Array.from(remaining).find((node) => keyOf(node) === key && compatible(node, desired))
    else if (cursor && remaining.has(cursor) && !keyOf(cursor) && compatible(cursor, desired))
      match = cursor
    if (match) {
      remaining.delete(match)
      if (match !== cursor) parent.insertBefore(match, cursor)
      syncNode(match, desired, updateClicks)
      cursor = match.nextSibling
    } else {
      parent.insertBefore(desired, cursor)
    }
  }
  for (const obsolete of remaining) obsolete.remove()
}
