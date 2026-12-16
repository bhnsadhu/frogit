<img src="public/logo.svg" alt="" width="64">

# Frogit

**Pick changes on a web page and save just those edits to your HTML and CSS.**

**[Try it on the UIUC Learnathon page](https://frogit.bhanusadhu.com/)** · Click the green Browse button, press **Keep selected**, then try **Undo**. This demo changes only the preview.

![The frog catches an edit. Selecting Browse keeps the green button while the headline and ticket return to orange. Undo brings all three edits back.](docs/screenshots/demo.gif)

## Why keep just one change?

You asked your coding agent for a green button. It also gave you a white headline and a pink ticket. In a code review you have to track down the rules behind all three, even though you know which one you want as soon as you see the page.

**The goal is to keep the button, restore the original headline and ticket, and let you change your mind.**

## Use it on your own work

1. **Leave your changes unstaged.** From the root of a trusted Git repo with a tracked `index.html`, run `npx github:bhnsadhu/frogit`. For a nested page, add `--page public/index.html`.
2. **Pick an edit.** Click a numbered area in **All edits**. If several rules overlap, choose the one you meant. The list includes edits outside the current view.
3. **Check the result.** Compare **Your pick** to **Original**. A rule can style several elements. Look through the whole list before saving.
4. **Press Keep selected.** Frogit backs up the reviewed files and writes your selection into your working tree. **Every unchecked edit in those files is set aside**, including edits you cannot see on this page. Git staging and commits stay as they were.
5. **Use Undo** to bring back the full set of edits while this session is running. **Show backup location** gives you the directory for manual recovery later.

<img src="docs/screenshots/saved.png" width="820" alt="The local review shows the green Browse button saved to disk, two other edits set aside, Undo and Show backup location.">

A backup is a copy of each reviewed file with its project path inside `frogit/before-*` in the local Git directory. It remains on disk after Undo or exit. Keep it private. The session ends when you stop the command or leave it idle for 30 minutes.

To reproduce this save with real files, copy just `index.html` and `learnathon.css` from the [example](examples/learnathon) into a new Git repository and commit those two files. Replace the contents of `learnathon.css` with [edited.css](examples/learnathon/edited.css) and run Frogit there. After keeping Browse, `git diff` should show a single changed line. Undo should bring back all three color changes.

## Product decisions

| Decision | Trade-off |
| --- | --- |
| Start on the rendered page | You can recognize a button by sight. The list still matters for changes below the fold. |
| Select a whole CSS rule | Related style changes stay together. A color and a size change inside one rule travel as a pair. |
| Preview before saving | Each choice takes a render or reuses an existing one. You see the combined effect before touching a file. |
| Back up before writing | Recovery takes extra disk space. Old backups remain in the local Git directory until you remove them. |
| Keep patch export available | When a reviewed file has staged changes or the base is older than HEAD, you can take a patch to a clean checkout of that revision. Direct saving is disabled. |

## Architecture

```mermaid
flowchart TD
  subgraph input["Capture"]
    direction LR
    a["Git revision"] --> b["Compare files"]
    c["Working files"] --> b
    b --> d["Group edits"]
  end
  subgraph rendering["Preview"]
    direction LR
    e["Render variations"] --> f["Map changed pixels"] --> g["Pick edits"]
  end
  subgraph output["Save"]
    direction LR
    h["Verify selection"] --> i["Check files"] --> j["Back up"] --> k["Write picks"]
  end
  input --> rendering --> output
```

The CLI runs Chromium and a [local review server](src/server.js). The browser sends edit IDs. The server rebuilds the selection from its own snapshot. The hosted example uses precomputed images and patches from [the Learnathon fixture](examples/learnathon).

## What made this tricky

**One line can contain several changes.** A line diff groups adjacent minified rules. [The splitter](src/changes.js) matches rules and HTML elements by position and structure, then checks whether recombining all the edits reproduces the new text. [The adjacent-button test](test/review.test.js) separates two color edits on a single line.

**A click can mean more than one thing.** [The renderer](src/review.js) captures the original page, the edited page twice and one version per omitted edit. That takes six initial captures for three edits. [Pixel comparison](src/vision.js) filters unstable areas. In one of the ten trial cases a button moved and changed color, so the viewer asked which change to keep.

**The files can change while the viewer is open.** [The writer](src/workspace.js) checks the revision, staging, paths and exact file contents again. It prepares replacements before renaming each file. Multiple renames cannot form a single atomic operation. A [late-failure test](test/rollback.test.js) verifies that rollback restores one file and leaves new typing in the other alone.

## What the checks show

- **48 automated tests** cover parsing, visual selection, the local API, browser behavior and writes. [The browser test](test/keep-browser.test.js) saves a CSS change, restores an unchecked HTML file, reloads, undoes the save and then attempts to overwrite newer typing.
- **10 of 10** [controlled cases](scripts/fixtures/cases.js) produced the intended CSS. Nine resolved directly and one required a choice. The trial compares the patched text with a hand-specified result.
- **7 combinations** of the three Learnathon edits have [source checks](test/learnathon.test.js). Selecting Browse alone changes one background from orange to green.

These checks use controlled examples. We have yet to measure how much time developers save on their own reviews.

## How it came together

1. **File comparison.** Read committed and edited text, then verify a partial patch in a temporary directory.
2. **Visual selection.** Link edits to screen regions and give ambiguous clicks a chooser.
3. **Practice runs.** Add a record shop for offline use and the interactive Learnathon page for the web.
4. **Direct saves.** Put backup, Keep selected and Undo into the local review so applying a patch by hand is optional.

## Stack

| Layer | Tools |
| --- | --- |
| Viewer | HTML, CSS, JavaScript, SVG and Canvas |
| File comparison | Node.js, Git, PostCSS and diff |
| Rendering | Playwright Core, Chromium and pngjs |
| Verification | Node test runner, temporary Git repositories and browser tests |
| Web demo | Static files on Vercel |

## Run it locally

Install Git, Node.js 22.14 or newer and Chrome or Edge. The first command below opens the practice viewer. Stop it with Ctrl+C before starting another session.

```bash
# Practice with a record shop. This only changes the preview.
npx github:bhnsadhu/frogit demo

# Review an existing project's tracked, unstaged changes from its root.
npx github:bhnsadhu/frogit

# Compare a nested page at a phone viewport.
npx github:bhnsadhu/frogit --page public/index.html --width 390 --height 844

# Develop the tool in a separate checkout.
git clone https://github.com/bhnsadhu/frogit.git
cd frogit
npm ci
npm test                # Run automated checks.
npm run trial           # Compare the ten expected CSS outcomes.
npm run offline         # Build the standalone record shop.
npm run build           # Assemble the Learnathon site in dist/.
```

No credentials are needed. Set `FROGIT_CHROME` to a Chromium executable if automatic discovery fails. Pass `--no-open` for a private review link in the terminal. The site deploys the output of `npm run build`.

## Repository map

```text
bin/frogit.js       Start and stop a review
src/project.js      Read tracked files and check patches
src/changes.js      Separate and recombine edits
src/render.js       Capture isolated page variants
src/review.js       Build previews and verify selections
src/workspace.js    Back up, save and undo
public/             Local viewer and shared picker
site/               Web page and frog animation
examples/           Sample HTML and CSS
scripts/            Trials, demo generation and static builds
test/               Browser, Git and unit tests
```

## Limits and next steps

- One review handles up to **32 edits** in modified, tracked HTML and CSS files. New, deleted and untracked files are excluded.
- Page scripts and external resources are disabled. Pages built at runtime need a static version first. Unchanged assets come from the base commit.
- The viewer checks one viewport at a time. A successful save cannot prove how another page or screen size will behave.
- Pause other editors and automated changes while saving. If newer work blocks Undo, use the backup to recover only the parts you need.

The next experiment is a timed review on real projects, tracking both completion time and unwanted edits that make it into the final diff.
