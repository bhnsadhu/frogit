# Checking a Frogit restore

A successful restore has two parts. The preview must show what the proposed edit will produce on today's page. The saved files must contain exactly that edit, and Undo must recover the bytes present before the save. Neither check proves that an entire old page can be reconstructed.

## Repeatable checks

Run these from the Frogit checkout with Git, Node.js 22.14 or later and a local Chrome or Edge installation.

```sh
npm ci --ignore-scripts
npm test
npm run stress
npm run build
npm pack --dry-run
```

[The stress test](../scripts/stress.js) creates a disposable Git repository and a loopback page. It builds 100 first-parent commits, including 95 that leave the relevant source alone. The working tree has 256 JSX and TSX files, 1,000 rendered rows, uncommitted changes and an unrelated staged edit.

The expected set contains 27 unique file, line and label combinations. A duplicate label in two files, an unknown expression, an ambiguous branch, a hidden element, a link to another route and repeated elements all challenge the matcher. The test fails on either an extra match or a missed match.

For each of three controls, the test checks five visually distinct options, including the working copy. It compares the control's color and every pixel outside its box. It then saves the oldest option and checks every tracked file, the backup and the staged tree before and after Undo.

[Verify Frogit](../.github/workflows/verify.yml) runs the suite, stress test and build on Linux and macOS. It also installs the packed archive in an empty directory and runs CLI, history, React and browser tests against the installed files.

## Version 0.2.0

The synthetic run on macOS with Node.js 24.16 and Chromium 159 returned **27 of 27** expected matches and **zero extra matches**. The three saves covered a Tailwind class, an active branch inside `cn()` and an imported CSS Module. These are measurements on a fixture with a known answer.

For the app checks, each project ran from an isolated local checkout. The two Next.js 16.4.6 development servers used local copies of their fonts. No login or live database was required. Each row counts a specific route and viewport. The same design can appear on both desktop and mobile.

| Project and route | Viewport | Commits | Selectable elements | Restores checked | Identical full previews |
| --- | --- | ---: | ---: | ---: | ---: |
| Accord home | 1200 × 800 | 20 | 22 | 6 | 6 |
| Accord home | 390 × 844 | 20 | 19 | 4 | 4 |
| Accord how it works | 1200 × 800 | 20 | 13 | 4 | 4 |
| Dishwise home | 1200 × 800 | 20 | 38 | 9 | 9 |
| Dishwise home | 390 × 844 | 20 | 28 | 8 | 8 |
| Dishwise how it works | 1200 × 800 | 20 | 31 | 5 | 5 |
| Vite 7.3.6 portfolio home | 1200 × 800 | 100 | 29 | 7 | 7 |

Each candidate came from a real commit. The checks saved the proposed edit, allowed the dev server to rebuild, opened the saved route in a fresh browser context and compared the new full screenshot with the preview. Both screenshots used Frogit's frozen rendering path. The tests then checked staging and used Undo before the next restore.

The **36 Next.js restores** also compared the actual diff with the reviewed diff, the backup with the original bytes, and the rendered class and rectangle with the selected preview. The **7 Vite restores** covered four elements styled by a separate stylesheet. Each changed just that stylesheet and left a clean checkout after Undo.

On the first Next.js run, **29 of 36** entire screenshots and **35 of 36** selected regions matched. Some differences were outside the chosen element. One navigation header still reflected an earlier save. The final run waited for the dev server to serve the expected class after each save and Undo. The renderer also waits for visible images to decode, suppresses transitions during measurement and uses software rendering to reduce image variation.

## Checking the result in the running app

Two portfolio previews matched the saved page even though both had lost the photo. Restoring the frame removed the flex layout that gave the image its height. The frame still had a visible box, so a screenshot comparison alone missed the problem.

Since commit `6e6ba42`, Frogit checks whether a Vite stylesheet edit hides or collapses a previously visible image inside the selected element. When both versions have a single image in a figure, it can retry with the matching image rule. If the image still disappears, Frogit skips that option.

A fresh GitHub install restored three layouts in a disposable copy of the portfolio. All three production builds displayed the image on desktop and mobile. The desktop photo regions matched the previews. Two unrelated text areas differed by 673 pixels in total, including before the edits. The local capture could not load a remote font.

In a separate run, an uncommitted button label survived the restore of a photo layout from 77 commits earlier. After a fresh browser load, all 169,560 pixels in the selected image region matched the preview. Undo restored the stylesheet byte for byte and preserved the button edit. Neither operation changed the Git index or HEAD.

## Checking another repository

1. Use a temporary clone with enough Git history. Record the current branch, working diff and staged diff. Keep unrelated work in the fixture to test preservation.
2. Start the project's own local development server and wait for the route to finish building. Choose a page with no required login. For static HTML, skip the server and use `--page`.
3. Run `npx github:bhnsadhu/frogit --url http://localhost:3000 --history 20`. Substitute the actual port and route. Set `--width 390 --height 844` to test mobile.
4. Check the file and line, then select **View changes**. Record the expected files and any warning about missing CSS. Compare the preview with the current page.
5. Choose **Use this version**. Check the actual diff, the files under **Show backup location** and the staged tree. Let the app rebuild, reload the route in a separate browser and confirm that the selected content is visible. For images, verify decoding and nonzero dimensions. Check other uses of any shared style or component.
6. Choose **Undo** and compare the original bytes and staged tree. Wait for the app to reflect the reversal before opening another review.

## What the results cover

A selectable element can have no earlier visual match. No complete inventory of restorable elements exists for the real apps, so these counts cannot establish a general match rate. Shared components can affect other routes. One tested link recovered its old class while its global CSS rule was gone. The viewer warns about missing rules, and the screenshot still matched the resulting page.

The public demo runs a fixed example. Its buttons exercise the interface without opening a visitor's repository. The local checks did not cover signed-in pages, external services, every browser or every operating system.
