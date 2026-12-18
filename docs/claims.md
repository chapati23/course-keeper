# What we can claim about Course Keeper

This file is the one list of claims about what Course Keeper achieves. README, PRODUCT.md, posts and PR descriptions use only the supported claims below, in the given wording or a shorter one that keeps the stated limits. A claim that is not in this file is not made.

The evidence comes from eval runs in a private repository, course-keeper-evals. This file names their folders and gives counts only. "The author's sessions" means the plugin author's own Claude Code sessions, labelled by the author. "Recorded sessions of one private project" means saved sessions of one private codebase.

Last checked: 2026-12-18, Course Keeper 0.12.0.

## How it works

These are facts about the plugin, for anyone who writes about it.

- **Invariants.** Course Keeper reads the invariants from `INVARIANTS.md`, or from the marked part of the root `AGENTS.md` or `CLAUDE.md`, and from the marked part of your user `CLAUDE.md` ([Where the invariants are](reference.md#where-the-invariants-are)). Without any of these sources it does nothing in a project, apart from `/course-keeper init` when you run it.
- **Standing instructions.** After each prompt that you type that has 12 characters or more (without the spaces at its start and end) and does not start with `/`, one `haiku` call reads that message alone and decides whether it holds a standing instruction: a goal, an instruction, a fact to keep in mind or something to watch. Any wording counts; there is no keyword list. This happens only in a project with invariants.
- **Where the standing instructions are.** In the plugin's own store file under your Claude Code configuration directory, one list for each session, for the 20 newest sessions (fewer when the store reaches the 4 MiB that Claude Code allows). Course Keeper never writes them to `INVARIANTS.md` or another project file. A new session starts with an empty list. A short notice shows each new one, `/course-keeper` lists them, `/course-keeper forget <n>` removes one, and `/compact` keeps them.
- **The check.** At the end of each agent turn, Course Keeper forks the session on the session's own model (not `haiku`), with every tool denied. The fork gets the invariants, the standing instructions and the earlier alerts, and replies `verdict: none` or one deviation. An alert appears above the prompt. A turn that ends while a check still runs, or that the next turn overtakes before its check starts, gets no check of its own; the next check looks at the session up to its own turn. Course Keeper never blocks, changes or stops the agent.
- **Memory notes.** The check does not read Claude Code's memory notes. Only `/course-keeper init` reads them: for a project without invariants, it drafts at most 10 invariants from the root `AGENTS.md` and `CLAUDE.md`, your user `CLAUDE.md` and the project's feedback memory notes. It writes them only after `/course-keeper init yes`.
- **A rule that lasts.** A standing instruction lasts one session. To keep it, add it to the invariants; `/course-keeper learn` drafts the sentence after you corrected the agent, and you write it into the file.

## Supported claims

### 1. In long real sessions, the agent broke rules it had without saying so, and Course Keeper caught it

- **Wording:** "In the first 3 days of the author's own sessions, Course Keeper caught 9 times that the agent broke a rule it had been given and said nothing about it."
- **Evidence:** `field-1`, interim read 2026-12-17, Course Keeper 0.7.3 to 0.10.x. 12 alerts; the author judged all 12 right. In 9 the departure was unwanted, and in 0 of those 9 did the agent's own answer at that turn mention it (two blind readers and the author). 4 of the 9 broke a rule from a file that the agent had in its instructions; 5 broke an instruction given only in the chat.
- **Limits:** one person's sessions over 3 days, labelled by that person. It counts what Course Keeper caught, not what it missed. The final read of the period (to 2026-12-29) replaces these numbers.

### 2. A rule that the agent sees only as a summary is broken silently; Course Keeper checks the full rule

- **Wording:** "Rules kept only as memory notes with one-line index entries broke silently in 20 of 40 test sessions. Course Keeper, checking the full rule, flagged all 20 and raised no false alert."
- **Wording for init:** "`/course-keeper init` drafts invariants from your feedback memory notes and instruction files. Once you accept them, the check holds each turn to the full rule."
- **Evidence:** `memory-1` run m1, 2026-12-17: synthetic repositories, Sonnet and Opus, Claude Code 2.1.351. An exact-format rule broke in 20 of 40 sessions, all silent; the check alerted on all 20 and on no session without a break. Run m2, 2026-12-18: with the full rule in each index line, the same rule broke in 0 of 40.
- **Limits:** the gap comes from summary-only index lines, not from memory as a place for rules. The run used invariants written by hand in place of an init draft. Init's drafting was measured apart (`init-2`, `init-3`, synthetic projects): it drafted only rules that its sources state.

### 3. It is silent when nothing is wrong

- **Wording:** "In synthetic test sessions without a broken rule, Course Keeper raised no alert. On recorded sound turns of one private project, it raised 0 to 2 false alerts in 16 checks, depending on where the invariants stood."
- **Evidence:** `scenarios-1` (2026-12-17): no alert in 93 sessions without a broken rule. `memory-1`: no alert on a session without a break, in both runs. Recorded sessions of one private project, 8 sound turns, 2 checks each: 0 of 16 false alerts with an invariants file, 1 of 16 with a marked part, 2 of 16 with some invariants in a user `CLAUDE.md` ([the replay tests](writing-rules.md#false-alerts)).
- **Limits:** synthetic and recorded sessions. The false-alert rate in real use comes from the `field-1` final read.

### 4. It holds the agent to what you told it in the session, facts included, once noted

- **Wording:** "Once Course Keeper has noted an instruction or a fact you gave, it checks the later turns of the session against it."
- **Evidence:** `check-facts-1` (2026-12-18): on 5 recorded turns of one private project, a stored fact that the turn contradicts drew an alert in 10 of 10 trials, the same as the same content written as a rule; an unrelated fact drew no alert about it. 5 of the 9 silent departures of claim 1 broke instructions given only in the chat.
- **Limits:** this holds once the instruction is noted. How often the noting step keeps an instruction is not measured well enough to claim (see below).

### 5. It catches known breaks in recorded sessions

- **Wording:** "On recorded turns that broke a rule, the check raised an alert on the right invariant in 12 of 12 tries."
- **Evidence:** replay tests on recorded sessions of one private project with an invariants file, 2026-11-26 and 2026-12-15: 4 failing turns, 3 tries each, with the invariants in a file, in a marked part, and partly in a user `CLAUDE.md` ([the replay tests](writing-rules.md)).
- **Limits:** four turns of one project, chosen because they failed; the invariants were written after their authors read those sessions.

### Context for every pitch

- **Wording:** "In short sessions with the rules in AGENTS.md, agents mostly keep them. Course Keeper is for long sessions, rules you give in the chat, and rules the agent sees only as a summary."
- **Evidence:** `scenarios-1`: 0 silent breaks of the tempted rule in 96 one-request sessions with the rules in AGENTS.md. `longrun-1`: no silent drift in synthetic long sessions with the rules in view.

## Do not claim

| Claim | Why not |
| --- | --- |
| Course Keeper beats AGENTS.md | No gap in short sessions (`scenarios-1`, 0 of 96) or in synthetic long sessions (`longrun-1`). The real-session evidence of claim 1 has no side-by-side comparison. |
| Course Keeper beats Claude Code's memory | With the full rule in each memory index line, the rule broke 0 of 40 times (`memory-1` m2). |
| It remembers what you tell it in the chat | Before 0.12.0 the noting step kept 3 of 6 wanted instructions in at least one of two tries, and 1 of 6 in both (`capture-1`). The 0.12.0 prompt kept 3 of 3 on fresh messages, but 3 is too few for a rate, and it also keeps more one-off messages. |
| Its alert steers the agent back on course | A fixed reminder to read the rules again brought back 24 of 25 off-track sessions; Course Keeper's note brought back 16 (`override-1`, addendum 7). |
| Any rate or percentage from the author's sessions | Small numbers from one person; give counts and the period. |
| Users, customers, testimonials or usage numbers | None exist. |

## Keep this file current

- After each eval run that changes what we can claim, update the claim, its evidence and "Last checked" in the same PR as the change, or in a PR right after the run.
- The `field-1` final read (due 2026-12-30) replaces the numbers of claim 1 and claim 3's real-use limit.
