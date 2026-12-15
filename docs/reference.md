# Reference

Install, where the invariants are, settings, the alert, the command, what is sent to the model, cost and limits. Back to the [README](../README.md).

## Install

At the prompt of a terminal session:

```text
/plugin install course-keeper --marketplace chapati23/course-keeper
```

From a shell:

```sh
claude plugin install course-keeper --marketplace chapati23/course-keeper
```

Answer `y` to add the marketplace, then choose a scope. Update with `claude plugin update course-keeper`, then run `/reload-plugins` or start a new session.

In the Code tab of the Claude desktop app: click **Plugins** (or **Customize**) in the sidebar, then **Add** › **Add marketplace** › **Add from a repository**. Enter `chapati23/course-keeper` and click **Sync**. Then click **+** next to the prompt box and choose **Add plugins**; if the menu shows **Plugins** instead, choose **Plugins** › **Browse plugins**, or **Manage plugins** when **Browse plugins** is missing. Select Course Keeper and choose a scope. The terminal and the desktop app's local sessions read the same settings files: at user scope a plugin installed in one is on in the other for every project, and at project or local scope for that repository only ([plugin install docs](https://code.claude.com/docs/en/plugins/install#choose-an-install-scope)). The desktop app runs its own copy of Claude Code; `/status` in a session shows its version.

## Where the invariants are

Course Keeper looks for invariants in three sources. The root is the main working tree of the repository, or the project root when the session is in no repository.

1. **The invariants file**: `INVARIANTS.md` at the root, or the name in the setting `invariantsFile`. Course Keeper reads all of its text.
2. **The marked part of `AGENTS.md`, else of `CLAUDE.md`**, at the root. Course Keeper looks for it only when no invariants file is found or the invariants file cannot be read, also when the setting names another file. It tries `AGENTS.md` first. It tries `CLAUDE.md` only when `AGENTS.md` is missing, cannot be read or has no marked part.
3. **Your personal part**: the marked part of `CLAUDE.md` in your Claude Code configuration directory. That directory is `CLAUDE_CONFIG_DIR` when the variable is set and not empty, else `$HOME/.claude`. Course Keeper looks for it in every project.

Sources 1 and 2 are the project's invariants; at most one of them is used. Source 3 is used alone or beside them. Without any source, Course Keeper does nothing in that project on its own and sends nothing. The exception is `/course-keeper init`, which you run to draft a first list ([The command](#the-command)). When Claude Code cannot tell whether the session is in a repository, Course Keeper uses no project source, and your personal part alone can still turn the checks on.

### The mark

- The mark is a line that holds only `<!-- course-keeper: invariants -->`, in lower case and with one space after `<!--`, after the colon and before `-->`. Up to three spaces before the comment are allowed, as before an ATX heading; a tab or four spaces before it make the line no mark. Spaces and tabs after the comment are allowed.
- The marked part is the text after the mark line. It ends before the next ATX heading (`#` to `######`, up to three spaces of indent) whose level is the same as or higher than that of the nearest ATX heading above the mark. That heading is not part of it. With no heading above the mark, the part runs to the end of the file. An underlined (setext) heading does not count as a heading.
- A mark or a heading inside a fenced code block does not count. Here a fence line opens or closes a block at any indent, so a code block fenced inside a list item counts too.
- Only the first mark counts. A later mark line is plain text of the part.
- A part that holds only white space counts as no mark.
- Course Keeper does not follow imports such as `@AGENTS.md`. It reads only the text of the file itself. So a `CLAUDE.md` that only imports `AGENTS.md` has no marked part; the mark in `AGENTS.md` is found because `AGENTS.md` is tried first.

### Files that lead outside the root

Course Keeper follows every symbolic link of a project file. A project file whose real path is not under the real path of the root counts as not found, so its text never goes to a model. This rule covers the invariants file, `AGENTS.md`, `CLAUDE.md` and the anti-patterns file.

The one exception is your user `CLAUDE.md`. Course Keeper reads it wherever its links lead, when it is a regular file. The reason: a user `CLAUDE.md` is often a link into a dotfiles repository, and Claude Code loads it into every session, so the check's copy of the session holds it already.

### The anti-patterns file of each source

- **Invariants file**: `ANTI-PATTERNS.md` at the root, or the name in the setting `antiPatternsFile`, or the name in the invariants file's own line ([The invariants](writing-rules.md#where-the-invariants-are)).
- **Marked part of `AGENTS.md` or `CLAUDE.md`**: the same file at the root. The line that names its own anti-patterns file is the first line of the marked part that is not empty. When the anti-patterns name (the line or the setting) leads to the instruction file that holds the marked part, Course Keeper uses no anti-patterns file. When the line names it, `/course-keeper` says that the named file is the instruction file that holds the marked part.
- **Personal part**: none. An anti-patterns file in the project belongs to the project's invariants, and the personal part never names one.

### Both a project source and the personal part

- When the personal part has the same text as the project's marked part (a session in the configuration directory), Course Keeper reads it once, as the project's.
- Numbers name only the project's invariants. Every numbered item of the personal part, at every level, becomes a bullet in what the check gets, so the check cites a personal invariant by its words: its bold lead, or else its first sentence. The alert then says "Session breaks your rule" and quotes those words.
- Titles, the anti-patterns sections, the learn step's places and the status line about numbers read the project's text only.
- With the personal part alone, its numbers stay, and an alert cites it by number as for a project.

## Settings

Course Keeper has two settings. Claude Code asks for them when you install the plugin. To change them later, use the plugin's rows in the `/config` menu.

A value applies to every project on your machine. Claude Code keeps plugin settings in your user settings and ignores them in a project's settings files ([settings reference](https://code.claude.com/docs/en/settings-reference#pluginconfigs)), so you cannot give one project its own file name this way. To choose the anti-patterns file for one project, put the line `<!-- course-keeper: anti-patterns = <path> -->` first in its invariants (see [Where the invariants are](writing-rules.md#where-the-invariants-are)). No such line exists for the invariants file itself.

| Setting | Default | The file it names |
| --- | --- | --- |
| `invariantsFile` | `INVARIANTS.md` | The file that holds the project's invariants. |
| `antiPatternsFile` | `ANTI-PATTERNS.md` | The optional file that holds the acts to avoid. |

Each value is a path relative to the root: the root of the repository (the main working tree), or the project root outside a repository. Change a name when the project already has a file of that name that is about something else. An empty value, an absolute path, or a path with `..` or a backslash counts as the default. Course Keeper does not read a file that leads outside the project through a symbolic link; such a file counts as not found. When both settings lead to the same file, Course Keeper reads it as the invariants file only. Without an invariants file, Course Keeper still looks for a marked part. The setting does not change the mark or the names `AGENTS.md` and `CLAUDE.md`. The rest of this page uses the default names.

## What you see

When a check finds a deviation, a row above the prompt shows it, as in [the screenshots in the README](../README.md).

The top rule names the invariant by its number, or says that the session breaks your rule or your instruction. The next line quotes the invariant's title, or the words of the standing instruction. The title is the invariant's bold lead in the project's invariants, or else its first sentence, as the check read it; without a title the line is left out. When the invariants have no numbers (bullets, for example), the check cites an invariant by those words instead of a number. The top rule then says "Session breaks your rule", and the next line quotes those words. Course Keeper reads the words as the check gave them, with three changes: an escaped quote mark (`\"`) becomes a plain one, bold or italic marks (`*`, `_`) around the words go, and so does the period that ends them. The dots of an ellipsis stay. Each part below starts with its heading in bold. The parts give what the agent did, what the invariant or the instruction asks for instead, and the evidence: what the agent wrote, in quotation marks. The "instead" part is left out when the check gave no such text. An empty line separates the frame from the transcript above and the prompt below. The frame is at most 100 columns wide. When it would not fit the space above the prompt, it drops its empty lines; when it still does not fit, the buttons move into its first line. Either way the buttons stay in view, and their keys work. The quote drops the agent's Markdown marks (`**`, `_`, backticks), so it reads as the transcript shows it.

In the Claude desktop app, and on any surface that draws its own controls, the alert is a compact card instead of a frame of characters. Its one strong line, after the Course Keeper wheel, names the rule ("Breaks rule: “…”"), with a ✕ at its right end that dismisses the alert. One sentence says what the agent did; a long one is cut after three lines until Details opens. Under it are the buttons "Tell the agent" (the main one), Details and False alarm, with Course Keeper in small type at the row's right end. In a short band the buttons come right under the headline, so they stay in view. Details opens what the agent should do instead, what it wrote and the note under the buttons, and scrolls them into view. The card has no number keys, and no button has the focus first, so a stray Enter sends nothing.

The row has four buttons:

- `1 Tell the agent` sends the note to the agent as a message from the plugin. In the terminal it has the focus first, so Enter presses it.
- `2 Details` shows or hides one more part: the note, the text that "Tell the agent" sends.
- `3 False alarm` asks you to press it again ("Confirm false alarm"). The second press closes the alert and records that this is no deviation, or that you wanted it. Later checks are told so, and do not raise it again.
- `4 Dismiss` closes the alert.

In the terminal, press ctrl+x tab (or click the row) to give the row the keyboard, then press a number. In the desktop app, click a button. Course Keeper also raises a desktop notification where Claude Code offers one. In the desktop app, it arrives only when the app has turned on notifications for the session; otherwise only the card shows the alert. Its title is "Course Keeper: this session breaks invariant 1 (One module computes every amount)" (for invariants without numbers: `Course Keeper: this session breaks your rule "One module computes every amount"`), and its text is the sentence about the deviation.

Course Keeper also notes standing instructions: goals or instructions you state in a prompt that stay in force beyond one task. It shows a short notice when it adds one.

## The command

- `/course-keeper` shows where the invariants and an ANTI-PATTERNS.md were found, the standing instructions with their numbers, the alerts of this session with your answers, and the result of the last check. Its first line names the source and its path: `INVARIANTS.md: <path>`, `The marked part of AGENTS.md: <path>` (or of CLAUDE.md), or `The marked part of your user CLAUDE.md: <path>` when the personal part is the only source. With a project source and the personal part, a second line names the personal part. With no source, the first line is `No INVARIANTS.md or marked part of AGENTS.md, CLAUDE.md or your user CLAUDE.md found, so no checks run.`; a setting with another file name puts that name in place of INVARIANTS.md. The second line is then `Run /course-keeper init to draft invariants from your instruction files and memory notes.` When the project's invariants have no numbered list and a ANTI-PATTERNS.md is in use, a line under the ANTI-PATTERNS.md line says that its sections and the learn step find an invariant only by its number. After a `/course-keeper forget`, it also shows the withdrawn instructions in a list "Withdrawn standing instructions:".
- `/course-keeper forget <n>` removes standing instruction n. Later checks are told not to enforce it.
- `/course-keeper check` runs a check now.
- `/course-keeper off` and `/course-keeper on` switch the checks for this session. Standing instructions are still noted while checks are off.
- `/course-keeper learn` drafts one sentence for the invariants after you corrected the agent on something that no alert flagged. The draft is for the project's invariants (the invariants file or the marked part), or for your personal part when it is the only source. When the project has a ANTI-PATTERNS.md, a sentence for an existing invariant is for that invariant's section of ANTI-PATTERNS.md; a sentence for a new invariant is always for the invariants. The draft names its place as `invariant <n>` or `new`, so a place under an invariant needs a numbered list. With bullets only, a sentence for `invariant <n>` goes at the end of the invariants as a new numbered invariant, also when the project has a ANTI-PATTERNS.md. A numbered line inside a fenced code block of the invariants counts as an invariant for this step, although the status line ignores it. When the project has a source, the learn step reads the project's invariants only: neither the draft nor any test holds your personal part. A copy of the session finds the agent's reply that you corrected and drafts a sentence that starts with "Never". Course Keeper first shows the act and the agent's words, not the sentence. When the agent's words are not found word for word in its replies, it shows nothing of the draft. `/course-keeper learn <what the agent did wrong>` names the act in your words.
- `/course-keeper learn yes` accepts the act. Course Keeper tests the sentence on excerpts of this session and shows it with the results: whether the check alerts on the turn you corrected with the sentence added, and whether it raises new alerts on up to 3 earlier turns. When the check already alerts on that turn with today's invariants, on the invariant that the sentence would join, no sentence is offered. An alert of today's invariants on another matter of that turn does not stop the test; the results name it. `/course-keeper learn cancel` drops the draft. A learn step in flight then keeps nothing.
- `/course-keeper learn` without a source answers `No … found. /course-keeper learn does not run without it. Run /course-keeper init to draft invariants.` The learn step writes no file and sends nothing to the agent. Its draft is for the owners of the invariants.
- `/course-keeper init` drafts at most 10 invariants for a project that has no source of its own (no invariants file and no marked part of the root `AGENTS.md` or `CLAUDE.md`). A marked part in your user `CLAUDE.md` is no project source. When the project has a source, init names it (`This project already has invariants: … at <path>.`), points to `/course-keeper learn` and sends nothing. The rules of the draft step:
  - **Sources**, in this order: the root `AGENTS.md` and `CLAUDE.md` (each a regular file under the root, as for the marked part); the feedback memory notes of the project; your user `CLAUDE.md`, all of it. A memory note is a `*.md` file in `<configuration directory>/projects/<project path>/memory/`, where every character of the root's path that is not an ASCII letter or digit becomes `-`. Course Keeper tries the root as the session names it, then its real path. It reads the first 40 notes by name, skips a note over 64 KB, and keeps a note whose frontmatter holds the line `type: feedback`, at the top or indented under a key such as `metadata:`.
  - **Bounds**: each source is cut to 20,000 characters, and all sources together to 60,000, in the order above. The draft names each source that was cut (`Cut to fit the size limit: <path>`), left out (`Not sent, because the size limit was reached: <paths>`) or not read (`Not read: …`).
  - **Check**: each item names its source file and quotes it. Course Keeper keeps an item only when the quote stands word for word in the whole file that the item names (runs of white space count as one space), and says how many it dropped. A reply that is not in the prompt's format gives `No invariants drafted: the reply was malformed. Nothing was written.` and keeps no draft. Items after the tenth are left out.
  - **The draft** shows each item as `<n>. **<lead>** <sentence>`, its source and its quote, and marks an item from a memory note or your user `CLAUDE.md` as private: the file it goes to is usually committed. The draft waits in the session's record.
- `/course-keeper init drop <n> [<n>…]` removes those items and shows the rest, numbered again. `/course-keeper init cancel` drops the draft. Neither writes a file.
- `/course-keeper init yes` writes the draft. Nothing is written before it. It writes to the root `AGENTS.md` when that exists, else to the root `CLAUDE.md`, else it creates `AGENTS.md`. It appends a blank line, `## Invariants`, a blank line, the mark line, a blank line and the numbered list; a file whose last line has no line end gets one first, and a new file holds the section alone. It keeps the file's line ends (CRLF when the file has one) and changes or removes no existing text. Before the write it checks again that the project has no source and reads the file again. It refuses, and writes nothing, when:
  - the project has a source now (the draft is then dropped);
  - the file is no regular file under the root once every link is followed;
  - the file ends inside an open code fence;
  - the file already holds a mark line with nothing after it, so the new list would not be the marked part.
- After the write, `/course-keeper init yes` reads the marked part back as a check does, and names the file. It commits nothing, and the rules that the invariants came from still stand where they were, also in that file.
- Course Keeper never writes INVARIANTS.md or ANTI-PATTERNS.md. It writes AGENTS.md or CLAUDE.md only after `/course-keeper init yes`, and then only appends that one section.

## What is sent to the model, and when

- **A check**, at the end of each main-agent turn that ends with an answer. Course Keeper asks one question over a copy of the session: the session's own model gets the conversation as the main thread last sent it, plus the agent's final answer of the turn (Claude Code 2.1.332 holds it in the copy as well; 2.1.330 was not checked) and the check prompt (`prompts/check.md`) with the invariants ([The invariants in a request](#the-invariants-in-a-request)), the standing instructions and this session's alerts. The copy has no tools and gives one reply. At most one check runs at a time in a session.
- **A standing-instruction check**, at each prompt you type that has at least 12 characters without the spaces at its start and end, and that does not start with `/` after those spaces. A prompt that starts with a path, such as "/tmp/out is where exports go", gets no such check. The `haiku` model gets `prompts/extract.md` and your prompt as it entered the session (after any other plugin changed or dropped it), without the `<system-reminder>` blocks at its start, and nothing else. The desktop app can put such blocks before the words you type. Course Keeper removes each block that opens with the exact tag `<system-reminder>` and ends at the first `</system-reminder>` after it. It keeps an opening tag with attributes or without a closing tag, and the text after the first closing tag when a block quotes that tag. The 12 characters count after the removal, so a prompt that holds only such blocks gets no check. One prompt adds at most three standing instructions. An instruction that is equal to one in force, apart from case, spacing and Unicode form (an accent written as its own mark or as part of the letter), is not added again. This happens only when Course Keeper finds invariants for the session: a project source, or a marked part in your user CLAUDE.md, which counts in every project. It also happens while checks are off for the session.
- **Tell the agent** sends the note to the agent only when you press the button.
- **An init step**, only when you run `/course-keeper init` in a project without a source. One call (`$.model.complete`, no tools and no conversation) on the session's own model gets the init prompt (`prompts/init.md`) and the sources that [The command](#the-command) lists, each in a `<source>` element with its path and kind, within the bounds given there. The init prompt is not measured yet: no eval run has tested it. `init drop`, `init cancel` and `init yes` send nothing.
- **A learn step**, only when you run `/course-keeper learn`. The session's own model gets a copy of the session (a fork, as for a check, with the agent's final answer of the last turn) with the learn prompt (`prompts/learn.md`), the invariants ([The invariants in a request](#the-invariants-in-a-request), without your personal part when the project has a source) and your words, if you gave any. After `/course-keeper learn yes`, separate calls send excerpts of the session to the session's model: the summary that replaced the earlier conversation, if there is one, all your messages up to that turn in order, and the rows of one turn. Your messages there leave out the `<system-reminder>` blocks at their start, which the standing-instruction check also removes; a message that holds only such blocks is not one of your messages. The rows of the turn keep those blocks, as the agent received them. Each call also holds the check prompt (`prompts/check.md`, with `prompts/excerpt-head.md` in place of its head), and the invariants, with or without the draft sentence. It holds no list of standing instructions: the list held now can hold one that your correction created. Your messages in the excerpt show what was in force at that turn. It holds the instructions you withdrew with `/course-keeper forget`, and the check is told not to enforce them.

### The invariants in a request

Each prompt that holds the invariants gets this text, in this order:

1. The project's invariants: all of the invariants file, or the marked part alone, without the mark line.
2. When the personal part is used beside a project source, in a check only: the heading `## The person's own invariants`, four sentences that say these are the person's own, hold in every project beside the project's invariants, have no numbers, and are cited by their words, and the personal part, without its leading empty lines and with the number of every numbered item turned into a bullet.
3. When a non-empty anti-patterns file is in use: the heading `# Anti-patterns: acts that break the invariants above`, one sentence that says that each section number is an invariant's number, and the anti-patterns file.

The learn step reads the project's invariants only when the project has a source: its requests (the draft and the excerpt checks) get parts 1 and 3, without the personal part. With the personal part as the only source, the text is the personal part as it is, numbers kept, and nothing else, in every request. Without any source, Course Keeper does nothing and sends nothing on its own; only `/course-keeper init` sends its one request.

Course Keeper keeps the standing instructions and alerts of the last 20 sessions in its store, a file under your Claude Code configuration directory. It sends them nowhere else. When you run `/compact` in a session that has invariants, Course Keeper asks the summarizer to keep the standing instructions word for word.

## What it costs

Every call is billed to the session's credentials and count in `/usage`. A check asks the API to serve the conversation from the session's prompt cache; when that cache entry has lapsed, or after `/model`, it pays for the whole conversation again. The standing-instruction check is one `haiku` call per prompt; it holds all of your prompt after those leading blocks, so a long paste costs more. A learn step is one fork, then up to 8 excerpt calls on the session's model. No prompt cache serves an excerpt call, so each one pays for its whole excerpt. An init step is one call on the session's model with at most 60,000 characters of sources and a reply of at most 4,000 tokens. Cost figures in Claude Code are estimates.

## Limits

- The plugin API of Claude Code is early access and can change between releases. The plugin needs Claude Code 2.1.323 or later.
- VS Code has no row above the prompt. There, and on any surface without the row, an alert still exists: `/course-keeper` shows it.
- In the desktop app, a plugin you install on your computer for yourself (user or local scope) does not reach cloud sessions, and no plugin runs in WSL sessions.
- Sessions without a person are skipped: `claude -p`, sessions that a program drives through the Agent SDK, sessions that another session drives, and subagents. A session counts as having a person once a prompt arrives from the terminal prompt, from the Code tab of the Claude desktop app, from Remote Control, or from its owner in Slack. The desktop app also runs Claude Code through the Agent SDK, but a prompt that you type there counts.
- A check reads only the conversation and the invariants. It cannot read files or run commands, and it can be wrong. You decide.
- The learn step tests a sentence only on excerpts of this session: the turn you corrected and up to 3 earlier turns. An alert in the test does not prove that the sentence names the right act. Whether an agent that reads the sentence avoids the act is not measured.
- The learn step finds the turn you corrected by the agent's words: the last reply that holds them before your last message, or your last turn when no earlier reply holds them. The draft keeps that turn by the number of your messages up to its start, and `/course-keeper learn yes` tests that turn. When that turn no longer holds the agent's words (a compaction can remove it), `/course-keeper learn yes` keeps nothing.
- An excerpt holds at most 60000 characters of a turn and leaves out the middle of a longer one. When the agent's words fall in that middle, the sentence is shown as not tested and the draft is dropped.
- `/course-keeper init` finds memory notes by the folder name that Claude Code gave them on this machine (checked against Claude Code's folder names in December 2026). An older form of the name, or a name that Claude Code shortens for a long path, is not found. The init prompt is not measured: how well its drafts catch deviations is unknown.
- The learn test tells each excerpt check not to enforce the instructions withdrawn with `/course-keeper forget` up to now. This also applies to an instruction withdrawn after the tested turn.
