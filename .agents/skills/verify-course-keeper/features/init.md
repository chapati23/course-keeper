# Draft the first invariants

In a project without a source of invariants, `/course-keeper init` drafts at most 10 invariants from the root `AGENTS.md` and `CLAUDE.md`, the person's user `CLAUDE.md` and the project's feedback memory notes. The person removes items, drops the draft, or writes it. Course Keeper writes only after `/course-keeper init yes`, and then only appends one section to the root `AGENTS.md` (else `CLAUDE.md`, else a new `AGENTS.md`).

## Sub-features

- `init-pointer` puts `Run /course-keeper init …` under the not-found status line.
- `init-draft` sends one request on the session's model and shows the numbered draft with each item's source and quote.
- `init-quote` drops an item whose quote is not 4 or more words that stand word for word in the source it names, or that begins or ends inside a word there, and says how many it dropped.
- `init-private` marks an item from a memory note or the user `CLAUDE.md` as private, and says under the items that private sources were sent.
- `init-drop` removes items by number and shows the rest.
- `init-cancel` drops the draft.
- `init-yes` appends the section and reads the marked part back.
- `init-refuse` names the project's source and points to `/course-keeper learn` when the project has one.
- `init-no-write` writes nothing before `init yes`.

## How to get to it (user POV)

- Enter `/course-keeper init` in a project without `INVARIANTS.md` and without a marked part.
- Enter `/course-keeper init drop <n> [<n>…]`, `/course-keeper init cancel` or `/course-keeper init yes`.

## Driving it with control

Preconditions:

- A run from `control start --no-invariants --agents-md <file>`, where the file has no mark line, and `control doctor "$RUN"` exits 0 on the not-found status line.
- A memory note of the project: `<run>/scratch/profile/projects/<project path with every character that is not a letter or digit as ->/memory/<name>.md`, with `type: feedback` in its frontmatter. The project path is `<run>/scratch/project`.

The whole recipe runs as `journeys/init` (about 10 seconds, one run). The steps below are the same steps by hand.

- **Pointer.** Enter `/course-keeper`. The answer holds the not-found line and `Run /course-keeper init to draft invariants from your instruction files and memory notes.`
- **Script the draft.** Put a reply in the form at the end of `prompts/init.md` in a file: `result: draft`, then blocks of `lead:`, `sentence:`, `source:` (the absolute path of `AGENTS.md` or of the note) and `quote:`. Run `control reply "$RUN" --when "# Draft the invariants of a project" --times 1 --file <file>`.
- **Draft.** Enter `/course-keeper init`. The answer reads `Course Keeper drafted <n> invariants. Nothing is written yet.`, the numbered items with `Source:` and `Quote:` lines, `(private: a memory note)` for the note's item, `Course Keeper also sent private sources …`, `Dropped 1 item: …` for an item with a false quote, and three closing lines; the first of them names the full path of `AGENTS.md`. `control requests "$RUN"` shows one request, on the model of the main-thread request of a prompt typed before: its last user message holds `AGENTS.md` and the feedback note, and no note of another type. `control store "$RUN"` holds the items under `init`.
- **Drop.** Enter `/course-keeper init drop 2`. The answer shows the rest, numbered again. The store holds one item fewer.
- **Cancel.** Enter `/course-keeper init cancel`. The answer reads `The draft invariants are dropped. Nothing was written.` Then `/course-keeper init yes` answers `No draft invariants wait for an answer. Run /course-keeper init first.`
- **Nothing written.** After each step above, `AGENTS.md` equals `<evidence>/agents.md`, the project's file list is unchanged, and the memory notes are as seeded.
- **Write.** Script and enter `/course-keeper init` again, then `/course-keeper init yes`. The answer names the file and says that nothing was committed. `AGENTS.md` is the seed, a blank line, `## Invariants`, a blank line, the mark line, a blank line and the numbered list. `/course-keeper` then starts with `The marked part of AGENTS.md: …`.
- **Refuse.** Enter `/course-keeper init`. The answer reads `This project already has invariants: the marked part of AGENTS.md at <path>. …` and no request is sent.
- **Proof.** `control requests "$RUN" --unscripted` exits 0.

## Gotchas

- A scripted draft proves how Course Keeper checks, shows and writes the items. It does not prove that a model drafts good invariants. `docs/reference.md` (Limits) says how the init prompt was tested.
- The `source:` of a scripted item must be the exact path that the request names; read it from the request's `<source path="…">` when a run's paths differ.
- The terminal draws `**lead**` in bold without the asterisks. Assert the words, and assert the exact file text on `AGENTS.md` itself.
- Long paths wrap in the terminal. Assert short parts of a line, not a whole `Source:` line.
- Not covered here: the target `CLAUDE.md` and a new `AGENTS.md`, CRLF line ends, an open code fence, a link outside the root, the size bounds, a malformed reply and a reply of `none`. The unit tests (`claude plugin test .`) cover them.
