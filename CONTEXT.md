# Course Keeper

A Claude Code plugin that checks a coding session against the invariants and the person's standing instructions, and alerts the person when the session deviates from them.

## Language

### What a session is held to

**Invariants**:
The list of statements that a check gets. It comes from three places: an invariants file (`INVARIANTS.md` at the repository root, or the file that the root `AGENTS.md` or `CLAUDE.md` names), else the marked part of the root `AGENTS.md` or `CLAUDE.md`, and the person's own marked part of their user `CLAUDE.md`, which holds in every project.
_Avoid_: mission, north star, principles

**Marked part**:
The text of an `AGENTS.md` or `CLAUDE.md` after the comment line `<!-- course-keeper: invariants -->` (at most three spaces before it), up to the next heading of the same or a higher level.
_Avoid_: section, block, excerpt

**Invariant**:
One testable statement in the invariants that a session must not contradict, usually numbered. An alert cites a project invariant by its number, or by its own words when the list has no numbers. It cites one of the person's own invariants beside a project's list by its words.
_Avoid_: rule, principle, guideline

**Anti-patterns file**:
An optional file, kept by default as `ANTI-PATTERNS.md` at the repository root beside the project's invariants, that holds the sentences that name acts to avoid, in one section for each invariant. An act named there breaks that invariant.
_Avoid_: examples, appendix, rule book

**Standing instruction**:
A goal, an instruction, a fact to keep in mind or something to watch, that the person stated in a session and that should still guide the agent after the step it was given with.
_Avoid_: preference, constraint, reminder

**Tracked drift**:
An existing departure from an invariant that the project's owners know about and have recorded.
_Avoid_: exception, known issue, violation

### What happens in a session

**Deviation**:
A new action or decision in a session that contradicts an invariant or a standing instruction. Tracked drift is not a deviation.
_Avoid_: drift, violation, misalignment

**Check**:
One comparison of a session's work with the invariants and the standing instructions.
_Avoid_: scan, review, audit

**Alert**:
The short message a check raises when it finds a deviation. It cites the invariant by its number, quotes an unnumbered invariant or quotes a standing instruction. If an alert is already open, the new one waits its turn.
_Avoid_: warning, notification, heads-up

**Note**:
The text of an alert passed on to the agent at the person's request.
_Avoid_: correction, nudge, feedback

**Catch**:
A deviation that the person corrected in a session and that no alert flagged first.
_Avoid_: miss, false negative, incident

**Draft invariants**:
The numbered list of at most 10 invariants that `/course-keeper init` drafts for a project without any, from its root `AGENTS.md` and `CLAUDE.md`, the person's user `CLAUDE.md` and its feedback memory notes. Course Keeper writes it to the root `AGENTS.md` or `CLAUDE.md` only after the person's `/course-keeper init yes`.
_Avoid_: proposal, suggestion, template

**Memory note**:
A Markdown file that Claude Code saves for one project in its configuration directory. A note whose frontmatter has `type: feedback` records a correction of an agent.
_Avoid_: memory, note file

**Draft sentence**:
One sentence that starts with "Never" and names the act of a catch, offered to the owners of the invariants. Course Keeper does not add it to the invariants.
_Avoid_: rule, fix, patch

### Who is involved

**Person**:
The human who directs a session and receives its alerts.
_Avoid_: user, operator, human

**Agent**:
The AI that does a session's work.
_Avoid_: model, assistant, worker

**Course Keeper**:
The component that runs checks and raises alerts. It reports to the person and does not act on the agent's work.
_Avoid_: observer, advisor, monitor, sidecar, guard
