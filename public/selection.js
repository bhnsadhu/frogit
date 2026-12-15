// Prefer exact hits. The outline adds a few screen pixels and covers rounding
// when a browser turns a fractional pointer position into an integer click.
export function hitTest(changes, x, y, outline = 0) {
  const at = pad => changes.filter(change =>
    change.boxes.some(box =>
      box.x - pad <= x && x < box.x + box.w + pad &&
      box.y - pad <= y && y < box.y + box.h + pad
    )
  ).map(change => change.id)
  let choices = at(0)
  if (!choices.length && outline > 0) choices = at(outline)
  return { choices, selected: choices.length === 1 ? choices[0] : null }
}
