// One position can move with a parent and change color with a child.
// Report the choice explicitly instead of silently collecting both rules.
export function hitTest(changes, x, y) {
  const choices = changes.filter(change =>
    change.boxes.some(box =>
      box.x <= x && x < box.x + box.w && box.y <= y && y < box.y + box.h
    )
  ).map(change => change.id)
  return { choices, selected: choices.length === 1 ? choices[0] : null }
}
