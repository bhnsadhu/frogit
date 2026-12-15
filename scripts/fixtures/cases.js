// Coordinates are CSS pixels measured in Chrome on macOS.
export const viewport = { width: 1200, height: 800 }

export const cases = [
  {
    // Separated changes to the primary button and footer.
    id: '01-cafe', point: [253, 269],
    keep: [['#235348', '#7140a8']],
    exclude: [['#e9e7df', '#b9dfe9']],
  },
  {
    // The taller order summary moves the footer down without changing its own CSS.
    id: '02-cafe', point: [600, 413],
    keep: [['padding: 20px;\n  color: #492718;', 'padding: 42px 20px;\n  color: #492718;']],
    exclude: [['#f2e1b6', '#ffcb78'], ['#235348', '#7e322e']],
  },
  {
    // Two declarations inside one rule should survive together.
    id: '03-cafe', point: [600, 65],
    keep: [['#f2e1b6', '#f8b9b9'], ['border-radius: 8px;', 'border-radius: 24px;']],
    exclude: [['#e2ede6', '#efdfcd'], ['#b98849', '#925399'], ['#e9e7df', '#c3deeb']],
  },
  {
    // Three adjacent CSS rules form a single hunk. Keep the middle rule.
    id: '04-planner', point: [726, 266],
    keep: [['#f0d7b5', '#bcdaef']],
    exclude: [['#b4e0d6', '#f7dca4'], ['#d0d4f2', '#dfcce6']],
  },
  {
    // A grid column change expands the sidebar and moves all appointments.
    id: '05-planner', point: [370, 266],
    keep: [['230px 1fr', '362px 1fr']],
    exclude: [['#d7e9ec', '#e4b9b2'], ['#145c7c', '#72518e']],
  },
  {
    // The target was displaced by more vertical spacing in the unrelated list.
    id: '06-planner', point: [219, 456], choose: 'button',
    keep: [['#145c7c', '#794536']],
    exclude: [['margin-top: 18px;', 'margin-top: 32px;'], ['#263547', '#373524'], ['#b4e0d6', '#fad8e7']],
  },
  {
    // The selected tag shares a background token with two others. Preserve that token globally.
    id: '07-library', point: [520, 271],
    keep: [['--ink: #394a68;', '--ink: #814634;']],
    exclude: [['#c4ceb0', '#ebce92'], ['#efe1cc', '#c1dfca']],
  },
  {
    // Only the selected badge outline changes. Nearby badge shadow shares the Git hunk.
    id: '08-library', point: [520, 288],
    keep: [['outline: 2px solid transparent;', 'outline: 5px solid #e76447; outline-offset: -5px;']],
    exclude: [['box-shadow: none;', 'box-shadow: 4px 5px 0 #a9bdce;'], ['#efe1cc', '#f1bfce']],
  },
  {
    // A progress bar grows into its gray track.
    id: '09-radio', point: [497, 250],
    keep: [['width: 28%;', 'width: 76%;']],
    exclude: [['#404254', '#85475d'], ['#ede0b6', '#ceebd8']],
  },
  {
    // Keep one out of five edits, including two adjacent sibling buttons.
    id: '10-radio', point: [233, 309],
    keep: [['#8fe3c0', '#f9cc99']],
    exclude: [
      ['#404254', '#754344'],
      ['#dddcdf', '#e8e2bd'],
      ['#ede0b6', '#d0e8ea'],
      ['#f1ab8e', '#d6c2ee'],
    ],
  },
]
