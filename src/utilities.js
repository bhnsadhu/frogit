import { readFile } from 'node:fs/promises'
import postcss from 'postcss'
import { compile, Polyfills } from 'tailwindcss'

const unsupported = /[\\@{};<>]|\/\*|(?:url|src|image(?:-set)?|paint)[\s_]*\(/i

// Copy only theme variables. Ignore imports, configuration, plugins and
// unrelated selectors from the app's source stylesheets.
function themeVariables(css) {
  if (!css.includes('@theme')) return ''
  let root
  try { root = postcss.parse(css, { from: undefined }) } catch { return '' }
  const rules = []
  for (const block of root.nodes) {
    if (block.type !== 'atrule' || block.name !== 'theme' || !block.nodes) continue
    const inline = block.params.split(/\s+/).includes('inline')
    const declarations = []
    for (const node of block.nodes) {
      if (node.type !== 'decl' || unsupported.test(node.value)) continue
      const reset = /^--(?:[\w-]+-)?\*$/.test(node.prop) && node.value === 'initial'
      if (!reset && !/^--[\w-]+$/.test(node.prop)) continue
      declarations.push(node.prop + ': ' + node.value + ';')
    }
    rules.push((inline ? '@theme inline' : '@theme') + ' { ' + declarations.join(' ') + ' }')
  }
  return rules.join('\n')
}

export async function utilitySheet(themeCSS = '') {
  const defaults = await readFile(new URL(import.meta.resolve('tailwindcss/theme.css')), 'utf8')
  const theme = themeVariables(themeCSS)
  // @reference gives each utility a fallback for missing variables without
  // publishing new :root styles or adding a second copy of preflight.
  const compiler = content => compile('@reference "theme"; @layer utilities { @tailwind utilities; }', {
    polyfills: Polyfills.None,
    loadStylesheet: async (id, base) => ({ path: id, base, content }),
  })
  return async tokens => {
    const candidates = tokens.filter(token => token.length <= 256 && !unsupported.test(token) &&
      !/[\s'"&]|(?:^|:)\[[^\]]*\]:/.test(token))
    if (!candidates.length) return ''
    // build() remembers every candidate it has seen. Each historical look
    // needs its own compiler so later previews cannot inherit earlier rules.
    let instance
    try { instance = await compiler(defaults + '\n' + theme) }
    catch { instance = await compiler(defaults) }
    const css = instance.build(candidates)
    return css.includes('{') ? css : ''
  }
}
