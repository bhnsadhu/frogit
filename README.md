<img src="public/logo.svg" width="75" alt="">

# Frogit

**Click a change on a web page and get a Git patch for just that edit.**

**[Try the record shop](https://frogit.bhanusadhu.com/)** · No install or sign-in. Pick the orange button and watch the title and cart go back to their original styles.

![In a record shop redesign, a frog catches the orange button. The preview keeps that one change and the download contains just its CSS rule.](docs/screenshots/demo.gif)

## The problem

You asked for a new button. You also got a different typeface, a redesigned cart and a stylesheet to untangle. You can see exactly what you want to keep, but Git asks you to choose lines of code.

Frogit lets you start with the page. **The goal is a patch you can inspect and apply to the original revision while your working copy stays intact.**

## How it works

1. **Compare.** From a trusted Git project, run `npx github:bhnsadhu/frogit`. Frogit compares tracked HTML and CSS with `HEAD` and opens a local viewer. Use `--page public/index.html` for a nested page.
2. **Pick.** Click a numbered area in **All edits**. If more than one edit touches that area, choose the one you meant. The list lets you add or remove edits directly.
3. **Review.** **Your pick** shows the page with just those changes. **View patch** shows the exact lines. One CSS rule can affect several elements.
4. **Download.** Frogit checks the patch with Git in a temporary folder and compares the resulting files with your selection. Save `frogit.patch` and apply it in a clean checkout of the displayed revision.

In the demo, the orange background and rounded corners belong to the same `.buy` rule. Both travel together. The `.title` and `.bag` edits stay out.

<img src="docs/screenshots/patch.png" width="540" alt="The downloaded patch changes the background and border radius of the Add to cart button.">

For your own project, run `git apply --check /path/to/frogit.patch` from the clean checkout first. Remove `--check` to apply. Your working copy already contains the edits. For the record shop sample, add `--directory=examples/shop` from the root of this repository.

## Product decisions

| Decision | Trade-off |
| --- | --- |
| Use a rendered page as the starting point | A button is easy to recognize. Offscreen edits need the list or a different viewport. |
| Keep a CSS rule together | Related declarations stay together, even if you only wanted the color. |
| Ask when regions overlap | Selecting the intended rule takes another click. It avoids silently taking both. |
| Export a patch | You choose where to apply it. Frogit never stages, resets or overwrites the files under review. |
| Render static files locally | You can review a page without starting its development server. Script-driven views are out of scope. |

## Architecture

```mermaid
flowchart TD
  subgraph capture["Compare"]
    direction LR
    a["Git base + working files"] --> b["Separate edits"] --> c["Render variants"]
  end
  subgraph select["Select"]
    direction LR
    d["Changed pixels"] --> e["Click or choose a rule"] --> f["Compose files"]
  end
  subgraph verify["Verify"]
    direction LR
    g["Check and apply in scratch folder"] --> h["Compare bytes"] --> i["Preview and download"]
  end
  capture --> select --> verify
```

The CLI serves the viewer on `127.0.0.1` with a per-session link. It closes after 30 minutes of inactivity or when you press Ctrl+C. The hosted demo uses precomputed screenshots and patches from [the example shop](examples/shop). Your repository stays on your machine.

## Hard problems

**Which code changed these pixels?** Two screenshots show where a page differs. To connect that difference to code, [the renderer](src/review.js) captures the original, the edited page twice and one version per omitted edit. [Pixel comparison](src/vision.js) ignores unstable pixels. For the **3** shop edits that takes **6** initial renders.

**Which rule did the click mean?** In the planner example, list spacing moved a button whose color also changed. Taking every match included an unwanted edit. [Hit testing](public/selection.js) now offers both candidates and returns just the chosen rule. It also accounts for the gap between a scaled highlight and a rounded browser click.

**What if an older preview finishes last?** Each selection gets a new request number. The viewer disables downloads until the latest selection passes. [The browser test](test/viewer.test.js) delivers two responses in reverse order, downloads the patch and checks the resulting CSS.

## Results

| Check | Outcome |
| --- | --- |
| [Test suite](test) on Node.js 22.14 and 24.16 | **35 passed on each** on macOS, including a live CLI session and an offline mobile viewport. |
| [Four synthetic sites](scripts/fixtures) at 1200 × 800 | **9** direct hits and **1** explicit choice. All **10** applied patches matched the expected stylesheet exactly. |
| [Offline record shop](test/offline.test.js) | All **7** nonempty selections produced the expected image and patch with network access disabled. |

These are controlled examples in Chromium. They do not measure how often developers pick the right edit on their own sites, or whether the result works at other screen sizes.

## How it was built

1. **Start with Git.** Rebuild a selected file from its base and verify it in a disposable folder.
2. **Separate the edits.** Match CSS rules and HTML siblings, including adjacent rules on one line.
3. **Map edits to the screen.** Omit one change at a time, then add a chooser for overlapping regions.
4. **Exercise the full flow.** Run the CLI and browser together, download real patches and replay the shop offline.

## Tech stack

| Layer | Technology |
| --- | --- |
| Local runner | Node.js, Git, Playwright Core and a Chromium browser |
| Source comparison | PostCSS, structural HTML matching and `diff` |
| Image comparison | `pngjs` and connected pixel regions |
| Viewer | HTML, CSS, JavaScript and SVG |
| Demo | Static files on Vercel |

## Run it locally

Use Node.js 22.14 or newer, Git and Chrome or Edge.

```bash
# Try the included example
npx github:bhnsadhu/frogit demo

# Compare a tracked page in your repository with the previous commit
npx github:bhnsadhu/frogit --page public/index.html --base HEAD~1

# Work on Frogit from a fresh checkout
git clone https://github.com/bhnsadhu/frogit.git
cd frogit
npm ci
npm run demo         # Stop with Ctrl+C before continuing
npm test             # Unit and browser tests
npm run trial        # Reproduce the ten selection cases
npm run offline      # Write .work/Frogit.html
npm run build        # Build the static demo in dist/
```

Set `FROGIT_CHROME` to a Chromium executable if discovery fails. Use `--no-open` to print the private URL without opening a tab. To review a narrow viewport, pass `--width 390 --height 844`.

## Project structure

```text
bin/frogit.js        CLI options and session lifetime
src/project.js       Read Git files and check a patch
src/changes.js       Separate and reassemble source edits
src/render.js        Render a page from captured assets
src/vision.js        Locate changed regions and compare previews
src/review.js        Build variants and prepare a selection
src/server.js        Serve the local viewer
public/              Picker, mascot and precomputed demo
examples/shop/       Original and edited shop styles
scripts/             Demo builds and reproducible trial
test/                Source, renderer, server and browser tests
```

## What's next

- A comparison covers up to **32 edits** in modified, tracked HTML and CSS. Added, deleted and untracked files are excluded. Unchanged assets come from the base commit.
- The selected page's folder is the web root. Page scripts and remote assets stay off. A layout that depends on them can look different.
- A patch can apply cleanly and still affect other elements or screen sizes. Check shared rules in context before merging.

The next test is to give developers a real redesign and compare the time and unwanted edits for visual selection and line-by-line review.
