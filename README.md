# Frogit

**Click a button on your current page, see how it looked in earlier commits and bring back the version you liked.**

**[Try it → frogit.bhanusadhu.com](https://frogit.bhanusadhu.com)** · The sample runs in your browser. You can try every option without connecting a repository.

![In the local viewer, a developer previews a round orange Get tickets button beside three alternatives. The viewer identifies the TSX component and the CSS Module that will change.](docs/screenshots/restore.png)

## The problem

Your new checkout fixes the payment flow. Somewhere along the way, the ticket button lost its rounded corners and changed color. You remember the orange version, but which commit had it?

Git can show every line that changed in the checkout. Frogit lets you start with the button and see what each candidate would look like **on the page you have today**.

## How it works

1. **Open a page.** Start your trusted local app and run `npx github:bhnsadhu/frogit --url http://localhost:3000` from its Git root. Substitute your own port and route. For a tracked static page, use `npx github:bhnsadhu/frogit --page index.html`.
2. **Pick the element.** Click the preview or use the element list. Check the component name and line. Frogit searches the latest 20 first-parent commits by default.
3. **Compare the options.** Each thumbnail shows a distinct result. Select one to see how the element fits with the rest of the current page.
4. **Read the diff.** Open **View changes**. In the example above, the button lives in `Festival.tsx`, but both edits belong in `Festival.module.css`. Only the background and corner radius change.
5. **Save and check.** Choose **Use this version**, let your app rebuild and check the result. **Undo** is available for that save in the running session. **Show backup location** reveals the original files.

![In the Learnathon sample, the Browse button cycles through designs, applies a choice and returns to the original.](docs/screenshots/demo.gif)

## Product decisions

| Decision | Trade-off |
| --- | --- |
| Show the old element in the current layout | You can judge the change beside today's content. A deleted global style or font can leave it looking different from the old site. |
| Require a unique source match | Repeated cards and ambiguous expressions can disappear from the list. This avoids picking a sibling by position after a reorder. |
| Read the main line of history | Merge commits appear once. An experiment that lived only on a side branch can be absent. |
| Group results by rendered pixels | Renaming a color without changing it produces one thumbnail. Two designs may also look identical until you change the viewport. |
| Keep a local backup and leave staging alone | Staged target files and edits made since the preview can block a save. The working tree stays under the developer's control. |

## Architecture

```mermaid
flowchart TD
  subgraph input["Current page"]
    direction LR
    a["Local route or HTML"] --> b["Chromium snapshot"] --> c["Element picker"]
  end
  subgraph history["Git history"]
    direction LR
    d["Read tracked files"] --> e["Match source ranges"] --> f["Render distinct previews"]
  end
  subgraph save["Local save"]
    direction LR
    g["Inspect diff"] --> h["Check files and patch"] --> i["Back up and write"]
    i -. "Undo" .-> j["Restore original bytes"]
  end
  input --> history --> save
```

The CLI runs the viewer on a private loopback address. Git supplies the earlier source. Chromium renders the comparisons locally. The public site serves a prerecorded set of sample designs.

## Hard problems

**Which literal actually produced that button?** A helper such as `cn("base", busy ? "muted" : "bright")` can contain styles for several states. Replacing the expression could change the busy state as well. The [class matcher](src/jsx-classes.js) enumerates literal outcomes, checks the condition structure across commits and edits only the spans behind a unique rendered match. The [stress fixture](scripts/stress.js) includes two branches with identical output. Neither branch is offered for editing.

**Where does an old utility fit in the cascade?** One desktop heading previewed at **34 px** and rebuilt at **60 px**. Appending a missing base class after an existing responsive rule reversed their order. [The preview renderer](src/react.js) now compiles the selected utilities together and scopes them to the chosen node. The [regression test](test/react.test.js) checks both viewport sizes.

**Did the page change or did the browser paint it differently?** First-pass captures matched **29 of 36** saved Next.js views. A development rebuild could be stale, a transition could report an intermediate rectangle, and an image could still be decoding. [Capture code](src/app-snapshot.js) now waits for images and suppresses transitions. [Chromium runs with software rendering](src/render.js). With the test waiting for each rebuild, **36 of 36** matched.

**Can a save protect other edits?** Frogit [checks the patch](src/project.js) against a separate copy of the reviewed files. The [writer](src/workspace.js) rechecks the working tree, verifies backups and prepares replacements before renaming them. [Rollback tests](test/rollback.test.js) cover failures partway through a multi-file change.

## Results

| Check | Observed result |
| --- | --- |
| Automated suite | **97 tests** passed on both Node.js 22.14 and 24.16. Coverage includes source matching, browser interaction, stale edits, rollback and Undo. |
| Synthetic repository | **27 of 27** expected matches and **0** extra matches across 100 commits, 256 JSX and TSX files and 1,000 repeated rows. |
| Two Next.js apps | **36 of 36** full previews matched the pages after save. The selected class, bounds, diff, backup, index and Undo also passed. |
| Vite app | **7 of 7** previews matched after saving stylesheet changes. Undo recovered the original working tree. |
| Packaged CLI | A clean install opened a React route, showed the CSS Module diff, saved the selected style and undid it after a viewer reload. |

[See the test conditions, route counts and reproduction steps](docs/verification.md). These checks measure known examples. The real apps have no complete list of recoverable elements, so the results cannot tell us how often Frogit will find an arbitrary design.

## How it was built

1. **Verify a partial edit.** The first tool separated pending HTML and CSS changes and tested a selected patch in a disposable folder.
2. **Connect pixels to source.** Rendering isolated edits made it possible to pick visible changes, including overlapping ones.
3. **Make saves reversible.** Local backups, stale-file checks and Undo allowed the viewer to write a reviewed selection.
4. **Search backward.** The picker began reading Git history and collapsing commits with identical visual results.
5. **Follow component styles.** A frozen local route connected React and Next.js output to JSX, Tailwind utilities, conditional literals and separate stylesheets.

## Tech stack

| Layer | Technology |
| --- | --- |
| Local CLI and viewer | Node.js, Git, native browser JavaScript |
| Source analysis | Babel parser, parse5, PostCSS |
| Preview | Playwright Core, Chromium, Tailwind CSS 4 |
| File verification | Unified diffs, Git apply checks, Node.js filesystem APIs |
| Tests | Node.js test runner, pngjs, disposable Git repositories |
| Public demo | Static HTML, CSS and JavaScript on Vercel |

## Run it locally

Install Git, Node.js 22.14 or newer and Chrome or Edge. To work on Frogit itself, run these commands from a clone of this repository.

```bash
# Install the locked dependencies
npm ci --ignore-scripts

# Open the interactive sample, then stop it with Ctrl+C
npm run demo

# Run the automated tests and the large-history exercise
npm test
npm run stress

# Build the static site into dist
npm run build

# Inspect another local checkout with its app already running
node bin/frogit.js /path/to/repo --url http://localhost:5173/shop --history 100
```

No API key is required. Set `FROGIT_CHROME` to a Chromium executable if browser discovery fails. The public deployment uses the static output of `npm run build`.

For a separate workflow, use `--review` to choose which pending HTML and CSS edits to keep. Saving that selection sets aside unchecked edits across the reviewed files. Check the patch and backup before continuing.

## Project structure

```text
bin/frogit.js         Command options and session lifecycle
src/project.js        Working snapshots, historical files and patch checks
src/history.js        Candidate selection, image comparison and save state
src/react.js          Mapping rendered elements to component edits
src/workspace.js      Backups, guarded writes and recovery
public/               Local review interface
site/                 Public demo layout
examples/             Sample pages and stored previews
scripts/              Site build and repeatable exercises
test/                 Browser, Git and source regression tests
```

## What's next

- **Some designs have no recoverable source.** Uncommitted intermediate states, renamed selectors and arbitrary runtime expressions can leave gaps. A missing-class warning identifies styles the current page cannot supply.
- **A captured route is one view.** Authentication, remote resources and data loaded through writes may be absent. Shared components and styles can affect other pages. Verify those uses before committing.
- **The next measurement is coverage.** Label expected matches on more routes, including repeated components and narrow screens. Count missed elements separately from incorrect matches and from elements whose appearance never changed.
