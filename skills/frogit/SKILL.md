---
name: frogit
description: Open a visual picker for older versions of a button, heading, card or other element in tracked static HTML and CSS. Use when someone asks to see or restore a previous design of a single element while keeping the rest of the page. For ordinary redesigns or whole-project rollbacks, follow the project workflow.
---

# Frogit

Start at the Git root of the requested frontend. Identify its tracked HTML entry point and linked CSS. If it depends on client-side rendering, explain that Frogit needs tracked static markup and matching CSS. An export only has the history actually committed for those files.

For a trusted project, use Git, Node.js 22.14 or newer and installed Chrome or Edge. Use the project's own checkout of the Frogit CLI if available. Otherwise run the public command below with the relevant relative entry path.

```sh
npx github:bhnsadhu/frogit --page index.html
```

The viewer opens locally. Keep the command running for the review. With `--no-open`, share its private loopback URL only with the user in the current session. Never publish it. For an example with no project writes, run `npx github:bhnsadhu/frogit demo`.

- Click the requested element and compare the thumbnails in the current page. The default search covers 20 first-parent commits. Use `--history 100` to look further. Identical rendered results collapse into one option.
- If the user asked to compare options, leave the choice to them. If they specified the exact version to restore, verify the preview and choose **Use this version**. Check for effects on other pages sharing the same rule. Avoid concurrent edits. Leave staging untouched.
- **Undo** restores the previous files in that running session. **Show backup location** identifies the saved copies in the local Git directory. After a save, check the diff for unrelated changes and report what actually changed.
- If a suitable version is missing, say why if known. A shared or renamed selector may be impossible to isolate. Git cannot recover an unsaved intermediate design that it never recorded.
- Reserve `--review` for users who want to choose which pending edits to keep. In that mode unchecked edits across all reviewed files are set aside when saving.
