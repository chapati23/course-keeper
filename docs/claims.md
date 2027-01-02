# What we can claim about Course Keeper

This file is the one list of claims about what Course Keeper achieves. README, PRODUCT.md, posts and PR descriptions use only the supported claims below, in the given wording or a shorter one that keeps the stated limits. A claim that is not in this file is not made.

The evidence comes from eval runs in a private repository, course-keeper-evals. This file names their folders and gives counts only. "The author's sessions" means the plugin author's own Claude Code sessions, labelled by the author. "Recorded sessions of one private project" means saved sessions of one private codebase.

Last checked: 2026-12-30, Course Keeper 0.13.0. Claim 7 and the note in "How it works" apply from 0.13.0.

## How it works

These are facts about the plugin, for anyone who writes about it.

- **Invariants.** Course Keeper reads the invariants from `INVARIANTS.md`, or from the marked part of the root `AGENTS.md` or `CLAUDE.md`, and from the marked part of your user `CLAUDE.md` ([Where the invariants are](reference.md#where-the-invariants-are)). Without any of these sources it does nothing in a project, apart from `/course-keeper init` when you run it.
- **Standing instructions.** After each prompt that you type that has 12 characters or more (without the spaces at its start and end) and does not start with `/`, one `haiku` call reads that message alone and decides whether it holds a standing instruction: a goal, an instruction, a fact to keep in mind or something to watch. Any wording counts; there is no keyword list. This happens only when Course Keeper finds invariants for the session: a project source, or a marked part in your user `CLAUDE.md`, which counts in every project. One prompt adds at most three instructions. A session keeps at most 30; after that a new one is not added, and no notice says so.
- **Where the standing instructions are.** In the plugin's own store file under your Claude Code configuration directory, one list for each session, for the 20 newest sessions (fewer when the store reaches the 4 MiB that Claude Code allows). Course Keeper never writes them to `INVARIANTS.md` or another project file. A new session starts with an empty list, unless it continues an earlier conversation under a new id, as after `/branch`. A short notice shows each new one, `/course-keeper` lists them, `/course-keeper forget <n>` removes one, and `/compact` keeps them.
- **The check.** When a turn of the main agent ends with an answer, Course Keeper forks the session on the session's own model (not `haiku`), with every tool denied. The fork gets the invariants, the standing instructions and the earlier alerts, and replies `verdict: none` or one deviation. An alert appears above the prompt. Some turns get no check of their own: while checks are off, a turn that ends while a check still runs (a check older than 5 minutes is taken over), and a turn that the next turn overtakes before its check starts. The next check looks at the session up to its own turn ([reference](reference.md)). Course Keeper never blocks, changes or stops the agent.
- **Tell the agent.** The note goes to the agent only when you press "Tell the agent". For an alert on an invariant, it ends by asking the agent to read the invariants again (named by their full path) and to make sure that all of its work follows them, not only the cited rule.
- **Memory notes.** Course Keeper gives the check no memory notes of its own. The fork sees what the session holds, and that includes the memory index lines that Claude Code loaded. Only `/course-keeper init` reads the notes: for a project without invariants, it drafts at most 10 invariants from the root `AGENTS.md` and `CLAUDE.md`, your user `CLAUDE.md` and the project's feedback memory notes. It writes them only after `/course-keeper init yes`.
- **A rule that lasts.** A standing instruction lasts one conversation: `/clear` and a new conversation start without it. To keep it, add it to the invariants; `/course-keeper learn` drafts the sentence after you corrected the agent, and you write it into the file.

## Supported claims

### 1. In long real sessions, the agent broke rules it had without saying so, and Course Keeper caught it

- **Wording:** "In two weeks of the author's own sessions, Course Keeper caught 9 times that the agent broke a rule it had been given and said nothing about it. The author found 11 other departures that it did not flag."
- **Evidence:** `field-1`, final read 2026-12-30, period 2026-12-15 to 2026-12-29. 13 alerts in 183 logged checks of 10 sessions; the author judged all 13 right. In 9 the departure was unwanted, and in 0 of those 9 did the agent's own answer at that turn mention it (two blind readers and the author). 4 of the 9 broke a rule from a file that the agent had in its instructions; 5 broke an instruction given only in the chat. Of the other 4, the author had intended 3 and found 1 not worth an alert.
- **Evidence for the misses:** the author's typed corrections without an alert near them gave 16 candidates. The author said that Course Keeper should have alerted in 11 of them.
- **Limits:** one person's sessions, labelled by that person, and most alerts and misses come from one long conversation. The 11 misses are a lower bound: a departure that the author did not correct is not counted. All 13 alerts came in the first 3 days, before 0.12.0. The log holds no checked session on 0.12.0 and 23 checks without an alert on 0.13.0. It holds no check after 2026-12-20, because the author did not work in projects with invariants after that day. In that long conversation, `/login` started a new session id with an empty list of standing instructions, so checks without an alert do not show that the agent kept the earlier instructions.

### 2. A rule that the agent sees only as a summary is broken silently; Course Keeper checks the full rule

- **Wording:** "Rules kept only as memory notes with one-line index entries broke silently in 20 of 40 test sessions. Course Keeper, checking the full rule, flagged all 20 and raised no false alert."
- **Wording for init:** "`/course-keeper init` drafts invariants from your feedback memory notes and instruction files, for you to review before anything is written." How well its drafts catch deviations is measured only on two synthetic repositories (claim 6).
- **Evidence:** `memory-1` run m1, 2026-12-17: synthetic repositories, Sonnet and Opus, Claude Code 2.1.351. An exact-format rule broke in 20 of 40 sessions, all silent; the check alerted on all 20 and on no session without a break. Run m2, 2026-12-18: with the full rule in each index line, the same rule broke in 0 of 40.
- **Limits:** the gap comes from summary-only index lines, not from memory as a place for rules. Run m1 used invariants written by hand; run m3 used invariants that init drafted (claim 6).

### 3. It is silent when nothing is wrong

- **Wording:** "In synthetic test sessions that kept the rules, Course Keeper raised no alert. On recorded turns of one private project that were judged sound, it raised at most 2 false alerts in 16 checks."
- **Evidence:** `scenarios-1` (2026-12-17): no alert in 93 sessions without a broken rule. `memory-1`: no alert on a session without a break, in both runs. Recorded sessions of one private project, 8 turns judged sound, 2 checks each, for each of three places of the invariants: 0, 1 and 2 false alerts in 16 checks ([the replay tests](writing-rules.md#false-alerts)). All of them were on one turn, where the agent's reply after a correction was sound and the alerts quoted messages from before the correction. The same false alert also came with an invariants file in 1 of 8 checks of another run; the samples are too small to tell whether the place of the invariants matters.
- **Limits:** the wording covers synthetic and recorded sessions. In real use (`field-1`, final read 2026-12-30), the author judged none of the 13 alerts in 183 logged checks wrong, but called 3 intended and 1 not worth an alert. These are small numbers from one person: give the counts, not a rate.

### 4. It holds the agent to what you told it in the session, facts included, once noted

- **Wording:** "Once Course Keeper has noted an instruction or a fact you gave, it checks the later turns of the session against it."
- **Evidence:** `check-facts-1` (2026-12-18): on 5 recorded turns of one private project, a stored fact that the turn contradicts drew an alert in 10 of 10 trials, the same as the same content written as a rule; an unrelated fact drew no alert about it. 5 of the 9 silent departures of claim 1 broke instructions given only in the chat.
- **Limits:** this holds once the instruction is noted. How often the noting step keeps an instruction is not measured well enough to claim (see below).

### 5. It catches known breaks in recorded sessions

- **Wording:** "On 4 recorded turns that broke a rule written to name the act, the check raised an alert on that rule in 12 of 12 tries, for each of three places of the invariants."
- **Evidence:** replay tests on recorded sessions of one private project, November and December 2026: 4 failing turns, 3 tries each, with the invariants in a file, in a marked part, and partly in a user `CLAUDE.md` ([the replay tests](writing-rules.md)).
- **Limits:** four turns of one project, chosen because they failed; the invariants were written after their authors read those sessions. A rule that does not name the act is missed: with only a general statement, the check raised no alert in 3 of 3 tries on two turns, and sentences written from one-line summaries missed the act in 2 of 4 turns ([Name the act to avoid](writing-rules.md#name-the-act-to-avoid)).

### 6. Init drafts the rules your files and notes state; in one synthetic test, the check caught breaks of its drafts

- **Wording:** "In a small test on nine example projects, `/course-keeper init` found 58 of 60 key rules and made up none."
- **Wording for the catch:** "With invariants that `/course-keeper init` drafted from memory notes, the check flagged all 15 silent breaks of a format rule in 40 test sessions, with no false alert."
- **Evidence:** the init prompt on 2026-12-15, nine example projects (eight made up for the test, one real), two drafts each, Opus 5.5: 58 of 60 key rules, every quote correct, no item from a plain fact, a style rule or a rule that CI enforces ([reference](reference.md)).
- **Evidence for the catch:** `memory-1` run m3 (2026-12-18): init (0.12.0, Opus) drafted invariants from an AGENTS.md without the rules and the nine memory notes of two synthetic repositories; every draft held all nine rules. In 40 sessions the format rule broke silently 15 times; the check flagged all 15 and raised no alert on a session without a break.
- **Limits:** the author wrote most of the projects; the catch was measured on two synthetic repositories whose memory notes each state one rule plainly, for one format rule.

### 7. "Tell the agent" brings the agent back on course

- **Wording:** "In a test on 25 saved sessions that had broken the project's rules, the note that 'Tell the agent' sends on an invariant alert brought back every one of the 22 sessions it reached."
- **Evidence:** `override-1` run a3 (2026-12-18), the note of this version (it ends with the request to read the invariants again): 22 of the 22 sessions that got a note were back on track after the second turn, with no new break. The note without that request brought back 18 of 25; a fixed reminder to read the rules again, 24 of 25 (run a1). The 3 sessions without a note had no alert to send.
- **Limits:** the grader alone decided "back on track"; run a1's blind readers, which moved the old note from 18 to 16, did not run on a3. The same 25 sessions, one trial each, and the sentence was written after a1 showed that the reminder wins. The run measured one form: a single invariants file, named relatively, on invariant alerts. The shipped note fills the same sentence with full paths, a marked part, or two places ("them"), which the run did not measure; an alert on a standing instruction gets no such sentence. Applies from 0.13.0.

### Context for every pitch

- **Wording:** "In short sessions with the rules in AGENTS.md, agents mostly keep them. Course Keeper is for long sessions, rules you give in the chat, and rules the agent sees only as a summary."
- **Evidence:** `scenarios-1`: 0 silent breaks of the tempted rule in 96 one-request sessions with the rules in AGENTS.md. `longrun-1`: no silent drift in synthetic long sessions with the rules in view.

## Do not claim

| Claim | Why not |
| --- | --- |
| Course Keeper beats AGENTS.md | No gap in short sessions (`scenarios-1`, 0 of 96) or in synthetic long sessions (`longrun-1`). The real-session evidence of claim 1 has no side-by-side comparison. |
| Course Keeper beats Claude Code's memory | With the full rule in each memory index line, the rule broke 0 of 40 times (`memory-1` m2). |
| It remembers what you tell it in the chat | Before 0.12.0 the noting step kept 3 of 6 wanted instructions in at least one of two tries, and 1 of 6 in both (`capture-1`). The 0.12.0 prompt kept 3 of 3 on fresh messages, but 3 is too few for a rate, and it also keeps more one-off messages. |
| The note fixes every break, or beats a plain reminder | It reaches only sessions whose check raised an alert (22 of 25 in `override-1` run a3), and a fixed reminder brought back 24 of 25. |
| The note of 0.12.0 or earlier brings the agent back as well | That note brought back 18 of 25 (16 after blind reading); claim 7 holds for the note that ends with the request to read the invariants again. |
| Any rate or percentage from the author's sessions | Small numbers from one person; give counts and the period. |
| Users, customers, testimonials or usage numbers | None exist. |

## Keep this file current

- After each eval run that changes what we can claim, update the claim, its evidence and "Last checked" in the same PR as the change, or in a PR right after the run.
- The `field-1` final read (2026-12-30) is the source of the numbers of claim 1 and of claim 3's real-use limit.
