<img src="public/logo.svg" width="64" alt="">

# Frogit

**Click an element on your page. See its past designs from Git. Bring one back.**

**[Try the picker at frogit.bhanusadhu.com](https://frogit.bhanusadhu.com/)** · Compare four versions of the Browse button on a sample UIUC Learnathon page.

![The frog grabs the Browse button. The picker previews a blue pill and a cream button on the same page, applies the cream design and undoes it.](docs/screenshots/demo.gif)

## I liked the old button

Your coding agent got the layout right, but the button looked better a few commits ago. You remember the shape and color. You might have no idea which commit changed them.

Frogit puts earlier designs next to the current page so you can choose by sight. **Success means getting the old button back while keeping the new layout and your other work.**

## Try it in a project

Run `npx github:bhnsadhu/frogit` from the root of a trusted Git repository with a tracked HTML page and CSS. Add `--page public/index.html` for a nested page. A clean checkout works too.

1. **Click the element.** Choose a button, headline or card in the local preview. The menu lists visible targets and helps reach overlapping elements.
2. **Compare the thumbnails.** The working copy comes first. Earlier versions show the commit title, short hash and date. Select one to see it on the page you have now.
3. **Choose Use this version.** Frogit checks the proposed change and backs up the affected files before saving. Other edits in the same file stay in place.
4. **Undo or pick another element.** Undo brings back the files from before the latest save. Picking another element starts a fresh review of the updated page and ends that Undo opportunity.

<img src="docs/screenshots/history.png" width="830" alt="The local picker shows the current green button and three previous designs from a test Git repository. The cream version is previewed with the newer headline and ticket.">

The screenshot comes from a temporary Git repository with **three commits and one working copy**. The [web example](examples/learnathon/versions) uses curated sample designs and only changes the preview. You can practice with `npx github:bhnsadhu/frogit demo` as well.

## Product decisions

| Decision | Trade-off |
| --- | --- |
| Show old styles on the current page | You can judge whether the earlier button fits the new layout. The surrounding design may differ from its historical appearance. |
| Look back 20 first-parent commits by default | This bounds the search. Increase it to 100 for older work. Edits on merged branches appear through the merge result. |
| Keep one thumbnail per distinct rendered result | Several commits can describe the same look. The newest matching version represents them. |
| Require a unique CSS match on the current page | Rules shared by several elements cannot be restored in isolation. A rule can still affect another page that uses the same selector. |
| Save files locally and keep a recovery copy | Each save uses some disk space. Copies remain in the Git directory after you close the viewer. |

## Architecture

```mermaid
flowchart TD
  subgraph page["Current page"]
    direction LR
    a["Tracked files"] --> b["Render page"] --> c["Measure targets"]
  end
  subgraph history["Element history"]
    direction LR
    d["Chosen element"] --> e["Match past source"] --> f["Render candidates"] --> g["Group identical looks"]
  end
  subgraph save["Restore"]
    direction LR
    h["Chosen version"] --> i["Check files"] --> j["Save backup"] --> k["Write changes"]
  end
  page --> history --> save
```

The CLI serves a [private viewer](src/server.js) on this computer. A headless browser renders the page with scripts and external resources disabled. The public website runs a static example and never needs access to your repository.

## Why matching takes care

**The third button can move.** Matching by position alone can select the wrong sibling after a reorder. [The source matcher](src/element-source.js) uses stable IDs, unique classes or an unambiguous tag for simple text and inline styles. It leaves other attributes, handlers and nested markup alone.

**One CSS block can describe two controls.** Replacing the block for `.buy, .sell` would recolor both. The [grouped selector test](test/element-source.test.js) separates the requested selector and preserves the other declarations. Duplicate rules with ambiguous matches are skipped.

**Different source can produce identical pixels.** The [history engine](src/history.js) renders the matching changes against today's files. In a [five-commit example](test/history.test.js), equivalent reds and a heading-only edit collapse to three button choices including the working copy.

**An editor can save while the picker is open.** [The writer](src/workspace.js) rechecks Git state and exact file contents. It prepares replacements before renaming each file. A multi-file save is not atomic. A [rollback test](test/rollback.test.js) checks that a late failure preserves newer typing while restoring the other file.

## Verification

- **66 automated tests** cover Git history, markup and CSS matching, visual comparisons, browser interaction, backup and recovery, and the separate pending-edit review.
- **Nine alternatives** across three elements in the [Learnathon demo](test/demo-versions.test.js) have pixel checks. Each changes its intended region and leaves the other two regions alone.
- **Two consecutive saves** in a [temporary checkout](test/history.test.js) restore a headline and a button. Undoing the second keeps the first change. A stale tab cannot undo the newer review.

These are controlled examples. There is no measured recovery rate across production projects yet.

## How it evolved

1. **Find visible edits.** Connect changed rules to regions on a rendered page.
2. **Handle overlap.** Let the user choose when a click could refer to several edits.
3. **Save and recover.** Add checked writes, file backups and Undo.
4. **Look back through Git.** Make the element the starting point and compare its previous designs on the current page.

## Stack

| Layer | Implementation |
| --- | --- |
| Viewer | HTML, CSS, JavaScript and Canvas |
| Source history | Git, Node.js, parse5 and PostCSS |
| Visual comparison | Playwright Core, Chromium and pngjs |
| Local writes | Git patch verification, Node filesystem operations and backups |
| Web example | Pre-rendered PNG layers served as static files on Vercel |

## Commands

Use Node.js 22.14 or newer, Git and Chrome or Edge. There are no accounts or API keys to set up. Run one viewer at a time and stop it with Ctrl+C.

```bash
# Open the Learnathon practice page.
npx github:bhnsadhu/frogit demo

# Browse element history from the root of your own Git repository.
npx github:bhnsadhu/frogit

# Look further back at a smaller viewport.
npx github:bhnsadhu/frogit --history 50 --page public/index.html --width 390 --height 844

# Review pending edits against the last commit.
npx github:bhnsadhu/frogit --review

# Develop Frogit in a separate directory.
git clone https://github.com/bhnsadhu/frogit.git
cd frogit
npm ci
npm test             # Run the test suite.
npm run versions     # Regenerate the sample designs.
npm run build        # Assemble the web demo in dist/.
```

For a coding workspace, the optional [Frogit skill](skills/frogit/SKILL.md) explains how to open the picker and check the result. Set `FROGIT_CHROME` to a Chromium executable if needed. Use `--no-open` to print a private local link. Keep that link to yourself.

**Review mode** serves a different purpose. Choose the uncommitted changes you want to keep. Pressing **Keep selected** sets aside every unchecked change in the reviewed files. Downloading a patch leaves those files alone. Use `demo --review` to practice on the record shop.

## Where to look in the code

```text
bin/frogit.js          Commands and session lifecycle
src/project.js         Git history and working files
src/render.js          Browser rendering and local assets
src/history.js         Element inspection and historical previews
src/element-source.js  Matching styles and simple text
src/workspace.js       File checks, backups and Undo
src/review.js          Pending-edit review mode
public/versions.js     Version thumbnails and selection
site/                  Landing page and frog
examples/              Learnathon and record shop fixtures
test/                  Git, browser and source tests
```

## Boundaries and next steps

- Frogit works with tracked static HTML and CSS. Pages rendered by JavaScript need a tracked static version with its own history.
- Git cannot supply intermediate edits overwritten before a commit. Renamed files, replaced selectors and ambiguous elements can leave gaps.
- Results reflect one viewport. Check other pages and sizes before committing a shared stylesheet.
- Pause other writers before saving. A staged target file or newer edit can block saving or Undo. **Show backup location** points to the original files inside the local Git directory. Sessions expire after 30 idle minutes.

The next measurement is how often developers can recover the design they remember, how long it takes and whether anything else changed.
