# Frogit

**Recover a design from Git by picking the element you remember.**

**[Try Frogit in the browser](https://frogit.bhanusadhu.com/)** · The sample runs entirely on the page. Your own projects use the local CLI.

![Frogit shows the current yellow Get tickets button beside a blue version from Git, previewed on a Next.js concert listing. The toolbar identifies the source as components/Navbar.tsx.](docs/screenshots/next.png)

## One change worth keeping

A navigation redesign can mix a new route, a bug fix and a color change in one commit. Going back to the old file would discard all three. Finding the relevant lines by hand gets harder when the only detail you remember is the shape of the button.

**The goal is to recover that button and leave the rest of the diff alone.**

## Choose a route

Run Frogit at the root of a trusted Git checkout. You need Git, Node.js 22.14 or newer, and Chrome or Edge. The files you want to compare must already be tracked.

| Project | Where to start |
| --- | --- |
| Next.js | Start the dev server. In another terminal run `npx github:bhnsadhu/frogit --url http://localhost:3000`. |
| React with Vite | Run `npx github:bhnsadhu/frogit --url http://localhost:5173` with the app running. |
| Static page | Run `npx github:bhnsadhu/frogit` for a tracked `index.html` or pass `--page pages/shop.html`. |

Use your app’s actual port and route. For example, `--url http://localhost:3000/events --page components/Navbar.tsx` limits the search on the events page to the file that defines the navigation.

1. **Select the element.** Click the rendered page or use the dropdown for overlapping targets. For React, check the file and line in the toolbar.
2. **Compare the results.** Choose a thumbnail. The preview combines that design with the current page. You can switch back to the working copy before writing anything.
3. **Save the selection.** Choose **Use this version** and inspect the Git diff. In React this can update a literal `className`, an inline style object or a simple label. Check other routes that import the component.
4. **Decide whether to keep it.** Undo works through a viewer refresh. Picking another element after saving starts a new review and ends the previous Undo. **Show backup location** gives you the recovery directory.

![A recording of the public sample. The picker switches between Browse button designs, applies a choice to the example and returns to the starting design.](docs/screenshots/demo.gif)

## What a restore means

| Choice | Consequence |
| --- | --- |
| Keep today’s layout in the preview | You can judge how the old design fits. Historical fonts, surrounding markup and data may have been different. |
| Read the last 20 first-parent commits | Work on a merged branch appears through the merge result. Use `--history 100` to reach further back. |
| Group changes by rendered pixels | Equivalent edits take one slot. A hover-only difference can disappear at the selected viewport. |
| Require a unique match on the route | A button rendered repeatedly in a list may be unavailable. One source edit could change every instance. |
| Write to the working tree | You control staging and commits. A staged target or a newer file edit can prevent saving. |

## From browser to source

```mermaid
flowchart TD
  subgraph input["Current page"]
    direction LR
    rendered["Local app or HTML"] --> pick["Select a region"] --> locate["Match tracked source"]
  end
  subgraph history["Earlier designs"]
    direction LR
    read["Read Git blobs"] --> edit["Propose small edits"] --> draw["Render previews"]
  end
  subgraph save["Chosen design"]
    direction LR
    check["Verify patch"] --> backup["Copy originals"] --> write["Replace files"]
  end
  input --> history
  history --> save
```

The [viewer](src/server.js) listens on loopback. A private session link authorizes access. Keep the terminal running and the link private. Sessions close after 30 idle minutes.

**React and Next.js.** The [capture step](src/app-snapshot.js) loads the current local app with JavaScript enabled in a fresh browser. It accepts same-origin GET and HEAD requests. The app’s own server may still contact its backends. For each earlier design, Chromium renders a copy of the captured page with scripts off. Frogit never runs code from a past commit.

**Static HTML.** The [static renderer](src/render.js) reads local markup, styles and assets with page scripts disabled throughout. It can recover matching CSS declarations, inline styles and simple text.

## Cases that changed the implementation

**Two buttons can look identical.** A computed class in one component can produce the same markup as a literal class on another route. The [JSX matcher](src/jsx-source.js) keeps computed candidates around to detect conflicts, even though it cannot edit them. A [regression test](test/react.test.js) presents three misleading matches and expects zero targets.

**A historical utility can vanish from the build.** A Tailwind build may omit a color after its last use disappears. The [utility compiler](src/utilities.js) generates missing rules for a preview using Tailwind 4 and supported theme variables. The [browser test](test/react.test.js) checks that a red button actually renders teal before any file changes.

**An app can lag behind the editor.** Vite briefly served the old page just after a save during testing. The [session test](test/server.test.js) checks that Frogit retries an unchanged snapshot once and preserves Undo if the rebuild still has not arrived.

**The wrong folder can hide a design.** A nested static page used to resolve a parent stylesheet beside the page. The [nested page test](test/nested.test.js) places a second file with the same name there and checks that only the parent file changes.

## Checks and evidence

- **83 automated tests passed** with `npm test`. They cover source matching, rendered pixels, the browser picker, patch checks and file recovery.
- **Two local apps** exercised the GitHub install in a browser. In Vite, restoring a button changed its text, classes and inline styles while retaining an edited navigation link. In Next.js, the Tailwind button changed from a yellow rectangle to the blue pill shown above.
- **Eight edge pixels** differed by one red-channel level in the first Next.js comparison between the preview and the rebuilt page at 1200 × 800. The dimensions matched. Both examples returned to their original Git diffs after Undo.

These are controlled cases. There is no measured success rate for arbitrary repositories or data-dependent pages.

## Development milestones

1. **Patch selection.** Early versions isolated pending changes by rendering a page with individual edits omitted.
2. **Local recovery.** Saving gained a second check of file contents, a backup and rollback on partial failure.
3. **Visual history.** A click became the starting point for finding older designs across commits.
4. **Component support.** A local route now connects the browser’s rendered output to JSX and TSX ranges, including Tailwind classes.

## Tools

| Role | Implementation |
| --- | --- |
| Local command and session | Node.js, Git and a loopback HTTP server |
| Parsing | Babel parser, parse5 and PostCSS |
| Rendering | Playwright Core, Chromium and Tailwind CSS |
| Comparison and writes | pngjs, diff and Git patch checks |
| Hosted example | Static HTML, CSS, JavaScript and image layers on Vercel |

## Work on Frogit

```sh
# Install in a separate development folder.
git clone https://github.com/bhnsadhu/frogit.git
cd frogit
npm ci

# Open the bundled practice session.
npm run demo

# After stopping it with Ctrl+C, run the checks and build the static site.
npm test
npm run build

# Point this checkout at a running local app with tracked source.
node bin/frogit.js ../my-app --url http://localhost:3000 --width 390 --height 844
```

Set `FROGIT_CHROME` if Chromium needs an explicit executable path. The CLI needs no account or secret. The hosted example serves the contents of `dist/`.

For a separate workflow, `--review` lets you decide which pending HTML and CSS edits to keep. **Saving sets aside unchecked changes across the reviewed files.** Exporting a patch leaves the checkout intact. This mode cannot be combined with `--url`.

## Source map

```text
bin/frogit.js          Command options and viewer lifecycle
src/project.js         Tracked paths and Git snapshots
src/react.js           Rendered element matching and previews
src/element-source.js  Static markup and stylesheet edits
src/history.js         Candidate selection and deduplication
src/workspace.js       Backup, replacement and Undo
public/                Local picker shared with the example
site/                  Hosted guide and sample controls
test/                  Unit and browser regression cases
```

## Where recovery stops

- JSX matching targets individual elements. It skips computed class expressions, spread props and ambiguous matches. A restore cannot reconstruct a deleted component tree or recover an edit that never reached Git.
- The app preview uses the current stylesheet. It cannot rewind a CSS module, a separate stylesheet or a custom Tailwind plugin through JSX history. Theme and responsive differences can change the result.
- External resources, signed-in state and data loaded through POST may be absent. A loopback HTTP route that works in a fresh browser is the most useful starting point.
- A shared component can change other screens. Pause other writers, inspect the saved diff and test the affected routes. Replacements across several files are individually atomic and can require recovery if another program edits them mid-save.

The next useful test is to measure how many elements on larger apps can be matched unambiguously, with separate counts for repeated components and computed styles.

[Optional Frogit skill](skills/frogit/SKILL.md) · [File recovery code](src/workspace.js) · [Browser tests](test/)
