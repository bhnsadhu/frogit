---
name: frogit
description: Open a visual picker for older designs of a button, heading, card or other element in React, Next.js, Tailwind or static HTML and CSS. Use when someone asks to compare or restore a single element from Git while keeping the rest of the page. For ordinary redesigns or whole-project rollbacks, follow the project workflow.
---

# Frogit

Start at the Git root of a trusted frontend. Use Git, Node.js 22.14 or newer, and installed Chrome or Edge. Prefer the project's own checkout of the Frogit CLI if available.

When someone asks to see options, open the picker on the requested page and leave the decision to them. For example, “Show me earlier looks for the home page sign-up button” is a preview request. Open **View changes** for an explanation if useful. Save only when the user has chosen a specific restore.

For **React or Next.js**, identify the requested route. Reuse its running dev server or start the project's usual local dev command, then pass the actual loopback HTTP URL. A Vite app might use port 5173.

```sh
npx github:bhnsadhu/frogit --url http://localhost:3000
```

The current app runs in a fresh browser. Signed-in routes, remote assets and data that require a POST may be missing. Use a local page you can inspect without credentials. Frogit matches rendered elements to tracked JSX or TSX. Check the displayed file and line. Add `--page src/Nav.tsx` to focus on the file defining the element.

Frogit can recover literal classes including Tailwind, inline styles and plain text. For conditional templates, `cn()`, `clsx()` and `classNames()`, it needs a unique active branch and unchanged conditions. Direct CSS Module references such as `styles.cta` and unique selectors in unchanged Vite development stylesheets can also match. Spreads, arbitrary computed values and repeated instances may be skipped.

For **static HTML and CSS**, pass the tracked entry path relative to the Git root. This mode keeps page scripts off.

```sh
npx github:bhnsadhu/frogit --page index.html
```

The viewer opens locally. Keep the command running for the review. With `--no-open`, share its private loopback URL only with the user in the current session. Never publish it. For an example with no project writes, run `npx github:bhnsadhu/frogit demo`.

- Orient the user to the browser tab. The page is a snapshot with selectable regions. The side panel lists matches, then shows the selected element’s history. The sample’s phone and CSS panel are specific to Pace. In a real project, **View changes** shows the proposed source diff.
- Click the requested element and compare the thumbnails in the current page. The default search covers 20 first-parent commits. Use `--history 100` to look further. Identical rendered results collapse into one option.
- For a specific restore, verify the diff and preview. Report warnings about missing CSS. Choose **Use this version**, wait for the app to rebuild and confirm the selected content is visible in the running app. Check other pages sharing that component or rule. Avoid concurrent edits. Leave staging untouched.
- **Undo** restores the previous files during the current review. Choosing **Pick another element**, stopping the command or letting the session expire ends that Undo opportunity. **Show backup location** identifies the copies in the local Git directory. After a save, check the diff for unrelated changes and report what actually changed.
- If a suitable version is missing, say why if known. A shared or renamed selector may be impossible to isolate. Git cannot recover an unsaved intermediate design that it never recorded.
- Reserve `--review` for users who want to choose which pending HTML and CSS edits to keep. In that mode unchecked edits across all reviewed files are set aside when saving. It cannot be combined with `--url`.
