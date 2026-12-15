<img src="public/logo.svg" alt="" width="64">

# Frogit

**Point at the part of a redesign you like. Get the Git patch that made it.**

**[Catch an edit on the UIUC Learnathon page](https://frogit.bhanusadhu.com/)** · Try the green Browse button in your browser.

![The frog catches a flying ticket, then a click on Browse restores the original orange headline and ticket. The downloaded patch changes only the button color.](docs/screenshots/demo.gif)

## Why start with the page?

A request for a green button comes back with a pink ticket and a white headline too. You can spot those changes at a glance. Finding the lines behind them in a crowded diff takes longer, especially when the same rule styles several elements.

Frogit works between editing and committing. **Success means the button stays green, the other changes stay out of the patch and your working files stay intact.**

## From a click to a patch

1. **Compare with Git.** In a trusted repository, run `npx github:bhnsadhu/frogit`. The local viewer shows the page at `HEAD` and with your edits. Use `--page` to choose another entry file.
2. **Pick a region.** Click a numbered area or select a rule from the list. If a layout change and a color change touch the same pixels, choose which one to take.
3. **Check the preview.** Switch between **Original**, **All edits** and **Your pick**. A shared rule can affect more than the element you clicked.
4. **Read the patch.** Open **View patch**. Download the file after Frogit has tested it against the base revision in a temporary directory.

In the [Learnathon example](examples/learnathon), a single click changes one declaration in `.browse`. The heading and ticket keep their original colors.

<img src="docs/screenshots/patch.png" width="540" alt="The Learnathon patch replaces the orange background of Browse with lime.">

To check that download from a fresh clone of this repository, run `git apply --check --directory=examples/learnathon ~/Downloads/frogit.patch`. Remove `--check` to apply it to the example.

For your own project, run `git apply --check ~/Downloads/frogit.patch` in a clean checkout of the commit shown in the viewer. Your existing working copy already contains those edits. Adjust the download path as needed.

## Product decisions

| Choice | What you get and what it costs |
| --- | --- |
| Inspect one viewport | Each numbered region corresponds to a visible difference. Use the list for edits outside the frame. |
| Keep declarations in a CSS rule together | A new shape and color can travel together. You cannot select a single property within that group. |
| Render a version without each edit | The preview shows where an edit mattered, at the cost of another render per candidate. |
| Let the user resolve overlap | A second click settles an ambiguous selection before code enters the patch. |
| Save a patch | You decide where it lands. Applying it to a clean revision takes a separate step. |

## Architecture

```mermaid
flowchart TD
  subgraph sources["Source files"]
    direction LR
    a["Commit and working tree"] --> b["Match HTML and CSS"] --> c["Edit groups"]
  end
  subgraph screen["Page comparison"]
    direction LR
    d["Chromium captures"] --> e["Stable differences"] --> f["Pick a region"]
  end
  subgraph output["Patch check"]
    direction LR
    g["Rebuild selected files"] --> h["Apply patch in temporary folder"] --> i["Check bytes and export"]
  end
  sources --> screen --> output
```

The command starts a private viewer on `127.0.0.1`. It closes after 30 minutes of inactivity or when you press Ctrl+C. The public website serves a static example with precomputed patches. Reviewing a local repository does not upload your code to that site.

## What made this difficult

**Attributing a visual difference.** A before-and-after image tells you where a change appears. [The review engine](src/review.js) also renders the proposal a second time to flag unstable pixels, then leaves out one edit at a time. The [pixel analysis](src/vision.js) compares those variants. The three Learnathon edits take **6 initial renders**.

**A click can belong to two changes.** In the [planner case](scripts/fixtures/cases.js), a spacing edit moved a button while another rule recolored it. Taking both rules added an unwanted change. [The picker](public/selection.js) now returns two choices. The trial checks the selected stylesheet against the exact expected text.

**A preview can arrive late.** A slower request used to risk showing a patch for an earlier selection. [The browser test](test/viewer.test.js) holds one response, changes the selection, then releases the older response. The file download must match the latest choice.

## What the checks show

- **37 tests** passed on each of Node.js 22.14 and 24.16 on macOS. They cover source matching, patch verification, local session checks, the browser and offline use.
- **10 controlled cases** across four synthetic sites produced the expected CSS. Nine clicks resolved directly and one needed a choice. Reproduce them with `npm run trial`.
- **7 nonempty combinations** of the three Learnathon edits produced the expected patches. [The landing page test](test/landing.test.js) also clicks the flying objects at mobile width and checks the downloaded Browse patch with Git.

These tests use Chromium and controlled inputs. They leave open how often the first click is right on unfamiliar projects and how much time people save.

## How the pieces came together

- **Git first.** Capture edits already on disk and verify a smaller patch without altering the index.
- **Source matching.** Split adjacent CSS rules and nested markup. Reject a split that fails to reconstruct the changed file.
- **Visual review.** Map omitted edits to pixels, then handle ambiguous hits and clicks at the edge of a scaled image.
- **Public example.** Adapt the UIUC Learnathon page into a self-contained HTML and CSS fixture. Connect its three flying objects to the same patch picker as the command line.

## Tech stack

| Job | Tools |
| --- | --- |
| Read and compare files | Node.js, Git, PostCSS and `diff` |
| Capture and inspect pixels | Playwright Core, Chromium and `pngjs` |
| Interact with a preview | Browser JavaScript, HTML, CSS, SVG and Canvas |
| Serve the example | Static build on Vercel |

## Run locally

Install Git, Node.js 22.14 or later, and Chrome or Edge. If the browser is installed in an unusual location, set `FROGIT_CHROME` to its executable.

```bash
# Try a separate record shop example without a project
npx github:bhnsadhu/frogit demo

# From a repository root, review changes to a static page
npx github:bhnsadhu/frogit --page index.html

# Use a different commit and viewport
npx github:bhnsadhu/frogit --base HEAD~1 --page public/index.html --width 390 --height 844

# Develop Frogit from a new checkout
git clone https://github.com/bhnsadhu/frogit.git
cd frogit
npm ci
npm test             # Check source, sessions and both examples
npm run trial        # Run the ten visual selection cases
npm run offline      # Save the record shop as .work/Frogit.html
npm run build        # Assemble the public Learnathon demo in dist/
```

The page folder acts as the web root. Pass `--no-open` to print the session URL without launching a tab. If you change the Learnathon fixture, run `npm run learnathon` before rebuilding.

## Project structure

```text
bin/                 Command and browser lifecycle
src/project.js       Read the base revision and verify patch output
src/changes.js       Group and compose source edits
src/render.js        Serve captured assets to isolated browser contexts
src/vision.js        Find stable regions and preview differences
src/review.js        Render variations and check selections
src/server.js        Local review session
public/              Shared browser picker and offline example
site/                Interactive frog and landing page
examples/            Learnathon and record shop fixtures
scripts/             Build, capture and trial commands
test/                Unit and browser tests
```

## Limits and next steps

- Frogit reviews up to **32 edits** in modified, tracked HTML and CSS files. Added, deleted and untracked files are excluded. Unchanged assets come from the base revision.
- Page scripts and external resources stay off. A site that needs JavaScript to display its content needs a static example or export first.
- A successful patch check confirms the selected bytes. It cannot tell you whether an interaction still works or whether another viewport looks right.

The next measurement is a side-by-side task on real diffs. Compare the time to isolate a requested change and the number of unwanted edits that survive review.
