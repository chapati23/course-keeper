# Where the invariants come from

Course Keeper checks a session against invariants that it reads from one of three places: `INVARIANTS.md` at the project root (or the file that a line in the project's `AGENTS.md` or `CLAUDE.md` names), or else the marked part of the project's `AGENTS.md` (then `CLAUDE.md`), and the marked part of the person's own `CLAUDE.md` in the Claude Code configuration directory. A marked part is the text after the line `<!-- course-keeper: invariants -->` up to the next heading of the same or a higher level. The person's part counts in every project. Without any source, Course Keeper does nothing on its own; only `/course-keeper init` ([Draft the first invariants](init.md)) sends a request.

## Sub-features

- `src-file` reads `INVARIANTS.md` at the project root. [Session controls](session.md) and the other journeys use it.
- `src-named` reads the file that the line `<!-- course-keeper: invariants = <path> -->` in `AGENTS.md` names, over `INVARIANTS.md` and a marked part.
- `src-agents` reads the marked part of `AGENTS.md` when the project has no `INVARIANTS.md`, and only that part.
- `src-personal-beside` adds the person's marked part after a project's invariants, under the heading `## The person's own invariants`, with its numbered items as bullets.
- `src-personal-alone` uses the person's marked part as the invariants when the project has none, numbers kept.
- `src-none` shows the not-found status and sends no plugin request when no source exists.

## How to get to it (user POV)

- Put the mark line into `AGENTS.md` above the list of invariants, and have no `INVARIANTS.md`.
- Put the line `<!-- course-keeper: invariants = VISION.md -->` into `AGENTS.md`, beside a `VISION.md`.
- Put the mark line into `CLAUDE.md` in `~/.claude` (or in `CLAUDE_CONFIG_DIR`).
- Enter `/course-keeper` to read which sources Course Keeper found.
- Type a prompt and let the turn end: the check runs against the sources.

## Driving it with control

Preconditions:

- Fixture files written by the caller: an `AGENTS.md` with a marked part and text outside it, and a user `CLAUDE.md` with a marked part and text outside it.
- `control doctor "$RUN"` exits 0. It expects the status line of the source that the plugin reads first.

The whole recipe runs as `journeys/sources` (about 15 seconds, three runs). The steps below show the core by hand.

- **Marked AGENTS.md.** Run `control start --no-invariants --agents-md <file>`. Enter `/course-keeper`. The answer starts with `course-keeper: The marked part of AGENTS.md: <run>/scratch/project/AGENTS.md` and holds `Checks: on for this session.`
- **Its check.** Script a turn: the `haiku` reply `none`, the main turn, and `verdict: none` for `<final_answer>`. Type the prompt. `control requests "$RUN"` lists the `haiku` call and the check. In `<evidence>/model-requests.jsonl` the check's `last_user` holds, under `## The project's vision`, exactly the marked part: not the text above the mark, not the mark, and not the heading that ends the part or the text below it. `control store "$RUN"` holds `"outcome": "verdict: none"`.
- **Named file.** In the same run, put `VISION.md` into the fixture project and add the line `<!-- course-keeper: invariants = VISION.md -->` to its `AGENTS.md`. Status starts with `VISION.md: <run>/scratch/project/VISION.md (named in AGENTS.md)`. After a scripted turn, the check's field is the text of `VISION.md`, and the marked part is not in it. Remove `VISION.md`: status names the marked part again and holds `VISION.md: not found or not readable (named in AGENTS.md).`
- **Personal part beside INVARIANTS.md.** Run `control start --user-claude-md <file>`. Status holds `INVARIANTS.md: <run>/scratch/project/INVARIANTS.md` and `The marked part of your user CLAUDE.md: <run>/scratch/profile/CLAUDE.md`. After a scripted turn, the check's field is `INVARIANTS.md`, an empty line, the heading block `## The person's own invariants` with its paragraph, an empty line, and the person's items with `- ` in place of their numbers.
- **Personal part alone.** Run `control start --no-invariants --user-claude-md <file>`. Status holds only `The marked part of your user CLAUDE.md: …` and `Checks: on for this session.` A typed prompt starts the `haiku` call and the check. The check's field is the marked part with its numbers and without the heading block. A deviation reply on `invariant 1` draws the row `Session breaks invariant 1 · Course Keeper` with `Your rule: “<bold lead of the person's item 1>”`.
- **No source.** Run `control start --no-invariants`. Status reads `No INVARIANTS.md or marked part of AGENTS.md, CLAUDE.md or your user CLAUDE.md found, so no checks run.` A typed prompt starts no `haiku` call and no check. [The standing-instruction journey](instructions.md), step 9, asserts this; `journeys/learn`, run C, asserts the learn answer.
- **Proof.** `control requests "$RUN" --unscripted` prints nothing and exits 0 in each run. The fixture's `AGENTS.md` and the user `CLAUDE.md` are unchanged.

## Gotchas

- Assert on the field under `## The project's vision` in the check's `last_user`, not on the whole request body. In these runs (Claude Code 2.1.347 with `--setting-sources ""`) no request held the user `CLAUDE.md`'s text outside the marked part, but a Claude Code that loads that file as memory would put it into every request.
- `## The person's own invariants` and `## The person's standing instructions` both start with `## The person's`. End a section read at the full heading.
- The doctor tells a marked file only by the mark line; a mark inside a code fence or with nothing after it makes the doctor expect a status line that the plugin does not print.
- A scripted reply proves how Course Keeper handles a reply. It does not prove that a model cites a person's invariant by its bold lead, as the heading block asks.
- Not covered here: the marked part of a project `CLAUDE.md`, which source wins when several exist, `HOME/.claude` when `CLAUDE_CONFIG_DIR` is not set, and the desktop stand-in.
