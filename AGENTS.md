# AGENTS.md

Instructions for coding agents working on this repo: a dependency-free block
editor that publishes posts to pablogarcor/js-pablogarcor-web.

## Rules

- Branch from `origin/main` and open the PR against `main`. Never push to `main`.
- No dependencies: no `package.json`, no npm packages, no bundler, no CDN
  scripts. Plain ES modules that run as they are in the browser and in Node.
- Keep `// @ts-check` and JSDoc types on every file in `src/`.
- Never commit a token or any credential, not even in tests.
- Do not change the house style of the serializer (`*` bullets, `**bold**`,
  `*italic*`, `**_both_**`, ATX headings, backtick fences) without a task of
  its own: it decides the diff of every edited post.

## Module boundaries

- `src/model/` and `src/markdown/`: no DOM, no network. They must stay
  testable in Node.
- `src/hugo/post.js`: the only place that knows the blog's conventions
  (paths, front matter order, slug, translationKey, `#narrow` images).
  Image paths may end in `#narrow`, which is not part of the file name:
  compare them with files only through `imageFile`. Name new images with
  `takenImageNames`; a new image never overwrites a file in `main`.
  A new post with images always gets its own folder (`dd/<slug>/`): `main`
  does not show the posts of that day that are still in a pull request.
- `src/github/`: the only code that talks to the network or sees the token.
  `connection.js` keeps it, only in memory: never in localStorage or
  sessionStorage (browsers write both to disk), never in a draft, never in a
  log. The page reads the field once to connect and empties it. `connect`
  proves the token can write by creating a loose blob, never a branch.
- Publishing always goes through `preparePublish` (src/hugo/post.js) and the
  plan the user saw. Never write to `main`.
- `src/editor/publish-flow.js`: what checking and sending a post does, without
  DOM, tested against `tests/fake-github.js`. `publish-panel.js` only shows it.
- Publishing again: only a branch with an open pull request is continued;
  never force-push or delete a branch. A file is deleted from a pull request
  only if this draft sent it there (`published.files`) and it is not in
  `main`; anything else in the branch is reported, not touched (`planUpdate`).
- After the merge: `findMerged` (publish-flow.js) compares main with the hash
  of what was sent, and `adoptMerged` (src/storage/draft.js) makes that file
  the draft's original. If main has anything else, never overwrite it. From
  then on slug, translationKey and language are fixed, in the undo history too
  (`fixMeta` in editor.js).
- `src/media/webp.js`: browser only.
- `src/editor/view.js`: what the page shows, as plain objects. No DOM, so it
  stays testable in Node.
- `src/model/editing.js`: what each key does (typing, Enter, Backspace,
  Delete, copy, paste). Pure functions `(doc, selection) -> { doc, selection }`;
  every new key behaviour goes here, with a test, not in the DOM code.
- `src/model/formatting.js`: toolbar commands (marks, links, block type,
  inserting and removing blocks), same shape as editing.js. Link targets go
  through `normalizeHref`: never accept `javascript:` or `data:` URLs.
- `src/model/from-html.js`: pasted HTML -> blocks over a minimal node
  interface (tested with a fake tree). Pasted HTML never reaches the page as
  HTML; links go through `normalizeHref`. Anything a paste cannot keep
  (images, tables, strikethrough, embeds, unsafe links) is counted in
  `skipped` and reported: never drop content silently.
- `src/model/clipboard.js`: what copy and cut write, and how it is read back.
  Any web page can write our clipboard type: keep checking every value,
  filter links, and accept raw Markdown only from the same page and images
  only from the same post. A new block type or field must be added here too.
- `src/storage/draft.js`: what a draft holds (the post as Markdown, its
  images, the session state); pure and tested. `src/storage/drafts.js` is
  the IndexedDB wrapper, browser only. Drafts never leave the machine: the
  only way out of the browser is the copy the user downloads.
- `src/storage/draft-file.js`: that copy, a .zip (`zip.js`, no compression).
  It copies known fields only and checks every value when reading: a new
  draft field must be added there too, with a test, or copies lose it. Raise
  `VERSION` if older editors could not read the file without losing data, and
  keep reading the previous ones. Loading always creates a new draft.
- `src/storage/draft-saver.js`: when the open post is saved, what is still
  pending and what to do when a save fails or another tab changed the draft.
  No DOM, the store is passed in; any change here needs a test. Never write or
  delete a stored draft without the `base` check (`canReplace`).
  `src/storage/open-drafts.js` (Web Locks) only warns.
- `src/editor/selection.js`: DOM points <-> model positions. Uses only
  nodeType, nodeName, childNodes, parentNode, data and attributes, so it is
  tested on a fake tree. Relies on the markers view.js puts in the DOM
  (`data-field`, `data-atom`, `data-filler`).
- `src/editor/editor.js`: the browser must never change the DOM on its own.
  Cancel every `beforeinput` and apply a command instead; the only exception
  is IME composition, which is applied on `compositionend`.
- Blocks that are not text are edited through form controls
  (`data-control`); editor.js ignores keyboard and input events coming from
  them, except their `input` event, which updates the model.
- `src/editor/meta-form.js`: shows and reports front matter edits only. The
  rules (slug from title, tags as a list, what may change in a published
  post) live in `src/hugo/post.js` (`metaEdit`, `parseTags`, `validatePost`).
- `src/editor/dom.js`: the only view code that touches the DOM. Post content
  goes in as text nodes and attributes, never through `innerHTML`.
- `serve.js`: local server, 127.0.0.1 only, serves `index.html` and `src/`
  with a strict CSP. Do not loosen the CSP (no inline scripts or styles,
  no external origins) without a task of its own.

## Test

There are no dependencies to install. Node 20.11 or newer.

```sh
git clone https://github.com/pablogarcor/js-pablogarcor-web.git ../js-pablogarcor-web   # once
node --test
```

Run the editor with `node serve.js` and open http://localhost:8000.
CI also type-checks `src/` with `tsc -p jsconfig.json` (JSDoc only, no
TypeScript files).

`tests/corpus.test.js` reads the real posts from `../js-pablogarcor-web`
(or `BLOG_DIR`). Any change to `src/markdown/` must keep these green:

- `corpus.test.js`: lossless round trip of every post, verified blocks,
  stable canonical output, and every post can be published again after an
  edit.
- `fuzz.test.js`: random inline content must round-trip. If it finds a
  failure, fix the serializer; do not narrow the generator.
