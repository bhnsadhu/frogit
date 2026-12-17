# Frogit

**A visual Git history for frontend developers. Pick one element, preview a past design and review the exact lines that would change.**

**[Try it → frogit.bhanusadhu.com](https://frogit.bhanusadhu.com/#demo)** · Edit the home screen of a sample running app in your browser.

![A developer tries different Start run buttons on the Pace home screen, applies coral, undoes it, then selects the workout from the phone and the distance chart from the CSS.](docs/screenshots/demo.gif)

## The problem

You just shipped a new weekly distance chart. The same redesign also changed the most important button in the app. In a design review someone asks, “Can we see the previous Start run button with this chart?”

Checking out the old revision would bring back the old chart too. You need a way to try the button in isolation and see what it would take to keep it.

## How it works

1. **Start with the current screen.** The [Pace example](examples/pace) has a phone preview, a stylesheet and a list of designs. Choose the button on the phone or select `.start-run` in `Home.css`.
2. **Try Coral.** The corner radius drops from 36 to 14 pixels. Both the fill and the label color change. The mileage chart and illustrated workout stay in place.
3. **Choose View changes.** Read the three changed lines. **Use this version** applies the design in the sample. **Undo** brings back the lime button.
4. **Try your own project.** The local viewer reads Git history, shows the source of a matched element and lets you inspect the proposed patch. Saving writes to your working tree and creates a local backup.

On a narrow screen, tap **Show code** below the choices. The public demo ships with fixed examples and never needs access to your files.

![A local Frogit session finds Get tickets in a festival app’s TSX file and shows that the selected design will update a CSS Module.](docs/screenshots/restore.png)

## Product decisions

| Decision | Trade-off |
| --- | --- |
| Start with the rendered app | A developer can point to the desired change without knowing the file. Offscreen controls need a different route or viewport. |
| Replay edits on a frozen screen | A preview keeps the surrounding interface in view. It cannot tell you how a new interaction will behave at runtime. |
| Collapse visually identical choices | Four commits with one appearance can share a thumbnail. A difference at another breakpoint can be invisible here. |
| Skip uncertain source matches | Several cards can share a class, component or label. A shorter list is preferable to writing the wrong rule. |
| Make the diff available before saving | Reviewing a shared selector takes an extra click and can reveal effects beyond the selected page. |

## Architecture

```mermaid
flowchart TD
  subgraph identify["Identify"]
    direction LR
    route["Running app or static page"] --> snapshot["Capture visible elements"] --> target["Choose one"]
  end
  subgraph replay["Compare"]
    direction LR
    commits["First-parent commits"] --> edit["Propose a source edit"] --> pixels["Group equal renders"]
  end
  subgraph apply["Restore"]
    direction LR
    choice["Selected preview"] --> check["Inspect and verify diff"] --> backup["Save backup"] --> write["Update files"]
  end
  identify --> replay --> apply
```

A Node.js process serves the private viewer on loopback. Chromium captures the app and draws previews with page scripts disabled. The [public demo build](scripts/site.js) packages its own screenshots, changed pixels and patches as static assets.

## Hard problems

**Finding the source behind a tap.** A CSS Module can give the same button a new generated class after a single edit. The [module matcher](src/css-modules.js) follows a relative import and checks the rendered rule against the source. In the festival example, selecting a TSX button produced a change to **one stylesheet** and left the handler alone.

**Preserving responsive styles.** In a test app, an old base utility overrode the desktop breakpoint in the preview. The resulting heading measured **34 px** before saving and **60 px** after rebuilding. [Compiling the selected utilities together](src/react.js) restored their order. [Mobile and desktop tests](test/react.test.js) now check the same conditional expression at both widths.

**Comparing screenshots reliably.** Image decoding, transitions and development builds can finish at different times. The first comparison matched **29 of 36** full views. Waiting for rebuilds, [decoding images](src/render.js) and [suppressing transitions](src/app-snapshot.js) brought the repeat run to **36 of 36**.

**Keeping the editor and the phone in agreement.** The [sample generator](scripts/versions.js) replaces one rule in the original stylesheet, verifies a patch against that file and renders the result. For **all nine alternatives**, [pixel and patch tests](test/demo-versions.test.js) check that the other selectable regions stay intact and that applying the patch reproduces the intended CSS.

## Results

| Exercise | What passed |
| --- | --- |
| Automated tests | **98** passed, covering matching, rendering, patch application, stale files, browser controls and recovery. |
| Pace demo | **3** editable elements, each with a current design and **3** alternatives. All nine previews, source changes, saves and reversals worked on the hosted demo and an installed CLI. |
| Large synthetic history | **27** expected source locations found with **0** unexpected matches among 256 component files and 1,000 repeated rows. |
| Local app checks | **43** preview images matched the saved views across two Next.js projects and one Vite project. |

[Restore test breakdown and reproduction guide](docs/verification.md) · [Browser checks for the public and local demos](test/landing.test.js)

The fixture defines which elements should match. The app checks measure the accuracy of offered choices. They leave open how many useful earlier designs the matcher missed.

## How it was built

1. **Choose pending edits.** A static page and a working diff provided a way to test partial patches without changing the user's checkout.
2. **Add recovery.** File checks, backup verification and rollback made direct saves possible.
3. **Go back through Git.** Matching one element across revisions opened the same workflow to committed designs.
4. **Capture running apps.** Component matching added JSX, TSX, conditional class expressions, Tailwind and CSS Modules.
5. **Expose the source in the demo.** The Pace home screen pairs a mobile layout with the CSS rule under review.

## Tech stack

| Layer | Technology |
| --- | --- |
| Project and history | Git, Node.js |
| Source parsing | Babel parser, PostCSS, parse5 |
| Preview and comparison | Playwright Core, Chromium, Tailwind CSS, pngjs |
| Web interface | HTML, CSS, JavaScript and Canvas |
| Delivery | Node.js package installed from GitHub and a static Vercel site |

## Run it locally

You need Git, Node.js 22.14 or later, and Chrome or Edge. Only point the viewer at a trusted local app. The initial visit executes the current app in a fresh browser context.

```bash
# Explore Pace from any directory. Stop the viewer with Ctrl+C.
npx github:bhnsadhu/frogit demo

# From your Git root, inspect an already running app at its own URL.
npx github:bhnsadhu/frogit --url http://localhost:3000

# For a tracked static page, choose a path and search up to 100 commits.
npx github:bhnsadhu/frogit --page public/index.html --history 100

# From a Frogit checkout, install dependencies and run the checks.
npm ci --ignore-scripts
npm test
npm run stress

# After editing Pace, regenerate the previews and build the public site.
npm run versions
npm run build
```

Set `FROGIT_CHROME` if your Chromium executable is in a custom location. The demo needs no account or environment secrets. Vercel serves the built `dist` directory.

The default search covers **20** first-parent commits. Use `--page src/Home.tsx` alongside `--url` to narrow a component search. The separate `--review` mode chooses among pending HTML and CSS edits. Saving there sets aside unchecked changes in the reviewed files.

## Project structure

```text
examples/pace/       Home screen, artwork, CSS variants and generated previews
scripts/versions.js  Generate the sample with the same patch checks as local saves
site/                Landing page and interactive frog
public/              Shared picker, code panel and diff viewer
bin/frogit.js        Command entry point
src/history.js       Find distinct designs and manage a selection
src/project.js       Read Git objects and verify a candidate patch
src/workspace.js     Guard the files being written and support Undo
test/                Integration and regression cases
```

## What's next

- Git cannot retrieve an intermediate design that never reached a commit. Deleted global CSS can also leave an old class without a visible effect.
- The sample is a mobile web layout. Real routes that depend on credentials, remote assets or custom class builders may have incomplete previews.
- A shared source edit can change other pages. Check those pages after saving. Undo is available in the current session until you start a new review. **Show backup location** identifies the copies that remain on disk.
- The next evaluation needs a labeled set of real screens with known earlier designs, including cases that should be skipped. That would let us measure missed matches alongside incorrect ones.
