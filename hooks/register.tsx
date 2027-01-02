// Course Keeper: checks the main agent's work against the project's vision
// and the person's standing instructions at the end of each turn, and
// alerts the person when the session deviates from them.
//
// Every hook passes its event on and catches its own errors. Course Keeper
// never denies or rewrites a tool call and never rewrites the person's
// prompt. The only event it changes is `session.compact`, where it adds to
// the summarizer's instructions.

import type { Elements, EngineInterface, Register, SessionRepo, Timer } from 'claude-code'

import type { CourseKeeperAlert, CourseKeeperSession } from '../types'
import {
  CHECK_STALE_MS,
  GIVE_WORDS,
  addDraftSentence,
  addInstructions,
  addWithdrawn,
  addedNotice,
  alertHeadline,
  alertBanner,
  alertRule,
  INSTRUCTION_FILES,
  markedNames,
  markedPart,
  notFoundNames,
  personalNames,
  plainQuote,
  retried,
  alertsOn,
  answerCurrent,
  antiPatternsDirective,
  applyReply,
  catchText,
  clean,
  compactInstructions,
  coveredText,
  draftOf,
  draftText,
  earlierTurns,
  excerptCheckPrompt,
  excerptKeepsQuote,
  quotedRow,
  failingTurnAt,
  fileNames,
  fillCheckPrompt,
  fillExtractPrompt,
  fillLearnPrompt,
  forgetInstruction,
  formatAlerts,
  formatInstructions,
  invariantTitle,
  invariantsFileLine,
  isCheckRunning,
  isMarkdownOutsideHiddenUnder,
  isUnderRoot,
  isPersonOrigin,
  learnReport,
  noteText,
  normalizeRecord,
  oldestKeys,
  parseCheckReply,
  parseExtractReply,
  parseLearnReply,
  personCountAt,
  removeWithdrawn,
  ruleLine,
  sessionExcerpt,
  shouldExtract,
  statusText,
  stripLeadingComments,
  turnOf,
  untestedReport,
  visionField,
  withFinalAnswer,
  withPersonalPart,
  withOutcome,
  withoutDraft,
  withoutLeadingReminders,
} from './logic'
import {
  MAX_INIT_NOTES,
  MAX_INIT_NOTE_BYTES,
  MIN_INIT_QUOTE_WORDS,
  appendInvariants,
  checkInitItems,
  dropInitItems,
  fillInitPrompt,
  initDraftText,
  initMaterial,
  invariantsList,
  invariantsWord,
  isFeedbackNote,
  memoryDirName,
  parseInitReply,
  withoutInit,
  withoutMarkedPart,
} from './logic'
import type { EarlierTest, ExcerptResult, FileNames, InitSource, NamedInVision, NamedInvariants, Turn } from './logic'

type $ = EngineInterface

const SESSION = { plugin: 'course-keeper', key: 'session' } as const
// The id of the session whose record this conversation last wrote. It stays with
// the conversation: a fork brings it back under a new session id, and /clear
// starts without it. It holds an id only, because the model can read the file.
const HOLDER = { plugin: 'course-keeper', key: 'holder' } as const
const STORE_PREFIX = 'session:'
const MAX_STORED_SESSIONS = 20
const USAGE =
  'Usage: /course-keeper, /course-keeper check, /course-keeper forget <n>, ' +
  '/course-keeper off, /course-keeper on, ' +
  '/course-keeper learn [yes | cancel | <what the agent did wrong>], ' +
  '/course-keeper init [drop <n> [<n>…] | yes | cancel]'

// The main loop's latest turns as the hooks heard them. Module variables: a
// hot reload clears them, and a check then runs without the final answer and
// without the next-turn test below. A check reads them before its first wait.
let startedTurn: string | undefined
let endedTurn: { turnId: string; answer: string } | undefined

// The configured file names (INVARIANTS.md and ANTI-PATTERNS.md by default).
// `register` sets them; a change to the options reloads the module.
let files = fileNames({})

async function load(
  $: $,
  id: string,
): Promise<{ record: CourseKeeperSession; version: number }> {
  const held = await $.state.get({ ...SESSION, id })
  if (held.version > 0) {
    return { record: normalizeRecord(held.value), version: held.version }
  }
  // Nothing in `$.state` yet: a new session, one that restarted, or a
  // conversation that goes on under a new id (after /login or a fork).
  const record = (await storedRecord($, id)) ?? (await earlierRecord($, id))

  // A restart ends in-flight work, including any attempt to send a note.
  const { learningSince: _, initSince: _init, sendingSince: _sending, ...rest } = normalizeRecord(record)

  return { record: { ...rest, checkingSince: null }, version: 0 }
}

/** The record the store holds for this session; undefined when it holds none. */
async function storedRecord($: $, id: string): Promise<unknown> {
  try {
    const stored = await $.store.get(STORE_PREFIX + id)

    return typeof stored === 'object' && stored !== null && 'record' in stored
      ? stored.record
      : undefined
  } catch {
    return undefined
  }
}

/**
 * The record this conversation had under its earlier session id. /login can
 * give a conversation a new id; without this, the standing instructions and the
 * alerts would be lost. `hasPerson` starts again as false: a fork can be a
 * `claude -p` run, and the next typed prompt sets it.
 */
async function earlierRecord($: $, id: string): Promise<unknown> {
  try {
    const { value: earlier } = await $.state.get(HOLDER)
    if (typeof earlier !== 'string' || earlier === id) return undefined
    const held = await $.state.get({ ...SESSION, id: earlier })
    const record = held.version > 0 ? held.value : await storedRecord($, earlier)

    return record === undefined ? undefined : { ...normalizeRecord(record), hasPerson: false }
  } catch {
    return undefined
  }
}

/** Keeps this session's id with the conversation. Never rejects. */
async function keepHolder($: $, id: string): Promise<void> {
  try {
    if ((await $.state.get(HOLDER)).value === id) return
    // A check can end after /clear or a fork: its session is not the one on
    // screen any more, and its id must not enter the new conversation.
    if ((await $.session.id()) !== id) return
    await $.state.set(HOLDER, id, { lasts: 'transcript' })
  } catch {
    // Only a later session id of this conversation needs it.
  }
}

/** The time each of these stored sessions was saved. */
async function savedTimes(
  $: $,
  keys: readonly string[],
): Promise<{ key: string; savedAt: number }[]> {
  return Promise.all(
    keys.map(async key => {
      const value = await $.store.get(key)
      const savedAt =
        typeof value === 'object' &&
        value !== null &&
        'savedAt' in value &&
        typeof value.savedAt === 'number'
          ? value.savedAt
          : 0

      return { key, savedAt }
    }),
  )
}

// The saves of this copy of the module, one after another in the order they
// were asked for, so an older snapshot never lands after a newer one.
let saving: Promise<void> = Promise.resolve()

/** Queues a write of the session's record to the store, after earlier ones. */
function save($: $, id: string, record: CourseKeeperSession): Promise<void> {
  saving = saving.then(() => saveNow($, id, record))

  return saving
}

/**
 * Writes the session's record to the store. The oldest sessions are dropped
 * before the write, so a full store cannot block it. When the store refuses
 * the write (it holds at most 4 MiB of JSON text), the oldest other session
 * is dropped and the write is tried again. This repeats until the store
 * takes the record or no other session is left; then the save is given up.
 * Never rejects.
 */
async function saveNow($: $, id: string, record: CourseKeeperSession) {
  const own = STORE_PREFIX + id
  try {
    const value = { savedAt: await $.clock.now(), record }
    let others = (await $.store.keys()).filter(
      key => key.startsWith(STORE_PREFIX) && key !== own,
    )
    if (others.length > MAX_STORED_SESSIONS - 1) {
      const drop = oldestKeys(await savedTimes($, others), MAX_STORED_SESSIONS - 1)
      for (const key of drop) await $.store.delete(key)
      others = others.filter(key => !drop.includes(key))
    }
    // Each refusal drops one other session, so this ends when none is left.
    while (true) {
      try {
        await $.store.set(own, value)

        return
      } catch {
        const [oldest] = oldestKeys(await savedTimes($, others), others.length - 1)
        if (oldest === undefined) return
        await $.store.delete(oldest)
        others = others.filter(key => key !== oldest)
      }
    }
  } catch {
    // The store failed: `$.state` still holds the record for this session.
  }
}

/** Reads, changes and writes the session's record; retries when beaten. */
async function change(
  $: $,
  id: string,
  fn: (record: CourseKeeperSession) => CourseKeeperSession,
): Promise<CourseKeeperSession> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { record, version } = await load($, id)
    const next = fn(record)
    if (next === record) return record
    const written = await $.state.set({ ...SESSION, id }, next, {
      ifVersion: version,
    })
    if (written.isSet) {
      // Not awaited: `$.state` holds the record now, and a slow store does
      // not hold up this change or the saves queued after it.
      void save($, id, next)
      void keepHolder($, id)

      return next
    }
  }
  throw new Error('Course Keeper: the session record kept changing')
}

async function readPrompt(
  $: $,
  name: 'check' | 'extract' | 'learn' | 'excerpt-head' | 'init',
): Promise<string> {
  return stripLeadingComments(await $.fs.read(`${$.plugin.root}/prompts/${name}.md`))
}

type Vision = {
  /** The invariants file, or the instruction file whose marked part is the vision. */
  path: string
  /** The file's text, or the marked part alone. */
  text: string
  /** ANTI-PATTERNS.md beside the invariants file, when it exists and can be read. */
  antiPatterns?: { path: string; text: string }
  /** The names in force for this project: the texts shown to the person use them. */
  names: FileNames
  /** Set when the vision names the anti-patterns file itself. */
  namedInVision?: NamedInVision
  /**
   * The marked part of the person's own CLAUDE.md, beside a project source.
   * Only the `{{vision}}` field of a check holds it (`fieldOf`); the learn
   * requests (`learnFieldOf`) and every reader of `text` (titles, learn
   * places, anti-pattern sections, the status) read the project's.
   */
  personal?: { path: string; text: string }
}

/**
 * Where the invariants are, by full path, for the note: the invariants file or
 * the marked part of an instruction file, and the marked part of the person's
 * own CLAUDE.md when it stands beside a project source.
 */
function notePlaces(vision: Vision | undefined): string[] {
  if (vision === undefined) return []
  const own = vision.names.isMarked === true ? `the marked part of ${vision.path}` : vision.path
  const personal = vision.personal === undefined ? [] : [`the marked part of ${vision.personal.path}`]

  return [own, ...personal]
}

/**
 * The vision: the project's source (`readProjectVision`) with the person's own
 * invariants (`readPersonalPart`) beside it. With only the personal part, the
 * vision is that part as it is, numbers kept, with no anti-patterns file and
 * no directive, and `names` name it (`personalNames`). So the personal part
 * alone turns the checks on also when `repo()` fails and there is no project
 * source. Undefined when neither exists: then Course Keeper sends nothing on
 * its own; only `/course-keeper init`, which the person runs, sends a request.
 */
async function readVision($: $): Promise<Vision | undefined> {
  return (await readSources($)).vision
}

/** `readVision`, and what became of the project's line that names the invariants file, from the same reads. */
async function readSources($: $): Promise<{ vision?: Vision; line?: NamedInvariants }> {
  const [{ vision: project, line }, personal] = await Promise.all([readProjectSource($), readPersonalPart($)])
  if (project === undefined) {
    return personal === undefined ? { line } : { vision: { ...personal, names: personalNames(files) }, line }
  }

  // The same marked part twice (a session in the configuration directory) is read once.
  return { vision: personal === undefined || personal.text === project.text ? project : { ...project, personal }, line }
}

/**
 * The invariants file at the repository's main working tree; at the project root only
 * when the session is in no repository. When `repo()` fails, whether there
 * is a repository is unknown, and there is no project source; `readVision`
 * can still return the personal part alone. ANTI-PATTERNS.md in the
 * same directory is read too; without the invariants file it is not used.
 * The invariants file has one name: the one that the project's AGENTS.md or
 * CLAUDE.md gives in its line (`readNamedInvariants`) when that file can be
 * read, else the setting's value, else INVARIANTS.md.
 * When it leads to a file under the root, that file is read, and its name is
 * the vision name in `names`. The anti-patterns name is the one the vision
 * names in its directive, else the configured one; it is resolved at each
 * read, so it never carries over to another project. A file whose real path
 * (every link followed) is not under the root's real path counts as not
 * found, so its text never goes to a model. When both names lead to the same
 * file, it is the vision.
 *
 * Only when no invariants file is found or it cannot be read (also with
 * another setting): the marked part (`markedPart`) of AGENTS.md at the same root, else that of
 * CLAUDE.md. Each passes the same rule as the invariants file; imports such
 * as `@AGENTS.md` are not followed. The vision is then the marked part alone,
 * at the instruction file's path, and `names` name the part (`markedNames`).
 * The anti-patterns file is looked for beside the instruction file, and the
 * directive is the first line of the part that is not empty.
 */
async function readProjectVision($: $): Promise<Vision | undefined> {
  return (await readProjectSource($)).vision
}

/** `readProjectVision`, and what became of the line that names the invariants file. */
async function readProjectSource($: $): Promise<{ vision?: Vision; line?: NamedInvariants }> {
  const place = await projectRoot($)
  if (place === undefined) return {}
  const own = await readNamedInvariants($, place.dir, place.root)

  return { vision: await readProjectText($, place, own), line: own?.line }
}

/** The project's source as `readProjectVision` describes it; `own` is the file that the project names. */
async function readProjectText(
  $: $,
  { dir, root }: { dir: string; root: string },
  own: Awaited<ReturnType<typeof readNamedInvariants>>,
): Promise<Vision | undefined> {
  let real = own?.real ?? (await realFileUnder($, `${dir}/${files.vision}`, root))
  let name = own?.real === undefined ? undefined : own.line.name
  let text = own?.text
  let isMarked = false
  if (text === undefined && real !== undefined) {
    try {
      text = await $.fs.read(real)
      name = files.vision
    } catch {
      // Unreadable: the search goes on to the marked parts.
    }
  }
  if (name === undefined || real === undefined || text === undefined) {
    const marked = await readMarkedPart($, dir, root)
    if (marked === undefined) return undefined
    name = marked.name
    real = marked.real
    text = marked.text
    isMarked = true
  }
  const path = `${dir}/${name}`
  // A refused directive names no file: the configured name stays in force.
  const directive = antiPatternsDirective(text)
  const named = directive?.kind === 'named' ? directive.name : undefined
  const found = isMarked ? markedNames(files, name) : { ...files, vision: name }
  const names = named === undefined ? found : { ...found, antiPatterns: named }
  const from = (namedInVision: NamedInVision): Partial<Vision> =>
    directive === undefined ? {} : { namedInVision: directive.kind === 'refused' ? 'refused' : namedInVision }
  const alone: Vision = { path, text, names, ...from('missing') }
  const antiPatternsPath = `${dir}/${names.antiPatterns}`
  const antiPatternsReal = await realFileUnder($, antiPatternsPath, root)
  if (antiPatternsReal === real) return { path, text, names, ...from('vision') }
  if (antiPatternsReal === undefined) return alone
  // The project chose this name: the file it leads to must pass the same rule.
  if (named !== undefined && !isMarkdownOutsideHiddenUnder(antiPatternsReal, root)) return alone
  try {
    return {
      path,
      text,
      names,
      antiPatterns: { path: antiPatternsPath, text: await $.fs.read(antiPatternsReal) },
      ...from('read'),
    }
  } catch {
    // No anti-patterns file, or an unreadable one: the vision alone.
    return alone
  }
}

/**
 * The root where the project's sources are looked for: `dir` as the session
 * names it (the repository's main working tree, or the project root outside a
 * repository) without a trailing slash, and `root`, its real path. Undefined
 * when `repo()` fails or the real path cannot be told.
 */
async function projectRoot($: $): Promise<{ dir: string; root: string } | undefined> {
  let repo: SessionRepo | null
  try {
    repo = await $.session.repo()
  } catch {
    return undefined
  }
  const dir = (repo === null ? await $.session.root() : repo.root).replace(/\/+$/, '')
  const root = await realPath($, dir === '' ? '/' : dir)

  return root === undefined ? undefined : { dir, root }
}

/**
 * The invariants file that the project names itself (`invariantsFileLine`):
 * the line of AGENTS.md at `dir`, else that of CLAUDE.md, each read as for a
 * marked part. `real` and `text` are set when the named file was read. The
 * project chose the name, so the file it leads to must pass
 * `isMarkdownOutsideHiddenUnder`. Undefined when neither file has the line.
 */
async function readNamedInvariants(
  $: $,
  dir: string,
  root: string,
): Promise<{ line: NamedInvariants; real?: string; text?: string } | undefined> {
  for (const file of INSTRUCTION_FILES) {
    const holder = await realFileUnder($, `${dir}/${file}`, root)
    if (holder === undefined) continue
    let found
    try {
      found = invariantsFileLine(await $.fs.read(holder))
    } catch {
      // Unreadable: no line.
      continue
    }
    if (found === undefined) continue
    if (found.kind === 'refused') return { line: { file, state: 'refused' } }
    const { name } = found
    const missing = { line: { file, name, state: 'missing' as const } }
    const real = await realFileUnder($, `${dir}/${name}`, root)
    if (real === undefined || !isMarkdownOutsideHiddenUnder(real, root)) return missing
    try {
      return { line: { file, name, state: 'read' }, real, text: await $.fs.read(real) }
    } catch {
      return missing
    }
  }

  return undefined
}

/**
 * The first instruction file at `dir` that passes `realFileUnder`, can be
 * read and has a marked part: its name, real path and the part.
 */
async function readMarkedPart(
  $: $,
  dir: string,
  root: string,
): Promise<{ name: string; real: string; text: string } | undefined> {
  for (const name of INSTRUCTION_FILES) {
    const real = await realFileUnder($, `${dir}/${name}`, root)
    if (real === undefined) continue
    let part: string | undefined
    try {
      part = markedPart(await $.fs.read(real))
    } catch {
      // Unreadable: no mark.
      continue
    }
    if (part !== undefined) return { name, real, text: part }
  }

  return undefined
}

/**
 * The person's own invariants: the marked part (`markedPart`) of CLAUDE.md in
 * the Claude Code configuration directory, which is CLAUDE_CONFIG_DIR when it
 * is set and not empty, else HOME/.claude. Undefined when neither can be
 * read, when the file is no regular file once every link is followed, or when
 * it has no marked part. The rule that a file lies under the project root does
 * not apply to this one file: a person's CLAUDE.md is often a link into a
 * dotfiles repository, and Claude Code loads it into every session, so the
 * check's copy of the session holds it already.
 */
async function readPersonalPart($: $): Promise<{ path: string; text: string } | undefined> {
  const dir = await configDir($)
  if (dir === undefined) return undefined
  const path = `${dir}/CLAUDE.md`
  try {
    const stat = await $.fs.stat(path, { resolve: true })
    if (stat.kind !== 'file' || stat.realPath === undefined) return undefined
    const text = markedPart(await $.fs.read(stat.realPath))

    return text === undefined ? undefined : { path, text }
  } catch {
    // Missing or unreadable.
    return undefined
  }
}

/**
 * The Claude Code configuration directory without a trailing slash:
 * CLAUDE_CONFIG_DIR when it is set and not empty, else HOME/.claude.
 * Undefined when neither can be read.
 */
async function configDir($: $): Promise<string | undefined> {
  try {
    const config = await $.env.get('CLAUDE_CONFIG_DIR')
    if (config !== undefined && config !== '') return config.replace(/\/+$/, '')
    const home = await $.env.get('HOME')

    return home === undefined || home === '' ? undefined : `${home.replace(/\/+$/, '')}/.claude`
  } catch {
    return undefined
  }
}

/** Where `path` lands, every link followed; undefined when it cannot be told. */
async function realPath($: $, path: string): Promise<string | undefined> {
  try {
    return (await $.fs.stat(path, { resolve: true })).realPath
  } catch {
    return undefined
  }
}

/** The real path of the file at `path` when it is a file under `root`. */
async function realFileUnder($: $, path: string, root: string): Promise<string | undefined> {
  let stat
  try {
    stat = await $.fs.stat(path, { resolve: true })
  } catch {
    return undefined
  }
  const real = stat.realPath

  return stat.kind === 'file' && real !== undefined && isUnderRoot(real, root) ? real : undefined
}

/**
 * The text that fills the `{{vision}}` field of a check prompt: the project's
 * invariants, the personal part beside them, then the anti-patterns join.
 */
function fieldOf(vision: Vision): string {
  return visionField(withPersonalPart(vision.text, vision.personal?.text), vision.antiPatterns?.text)
}

/**
 * The `{{vision}}` field of every learn request (the draft and the excerpt
 * checks): the project's field without the personal part, so the learn
 * prompts get the same text as before the personal part existed. With only
 * the personal part, `text` is that part, as for a check.
 */
function learnFieldOf(vision: Vision): string {
  return visionField(vision.text, vision.antiPatterns?.text)
}

async function record($: $, id: string, outcome: string): Promise<string> {
  const now = await $.clock.now()
  let text = outcome
  await change($, id, r => {
    const done = withOutcome(r, outcome, now)
    text = done.outcome

    return done.record
  })

  return text
}

/**
 * One check. From a turn it runs only in a session where a person typed a
 * prompt, a surface is attached and checks are on; from `/course-keeper
 * check` it runs at once. Resolves the outcome.
 */
async function check($: $, trigger: 'turn' | 'command'): Promise<string> {
  // Read before the first wait: from a turn, this is that turn's end.
  const turn = endedTurn
  const id = await $.session.id()

  if (trigger === 'turn') {
    const { record: held } = await load($, id)
    if (!held.hasPerson) return 'did not run: no person has typed a prompt'
    if (held.isOff) return record($, id, 'did not run: checks are off')
    if ((await $.session.surfaces()).length === 0) {
      return record($, id, 'did not run: no surface is attached')
    }
  }

  // A hot reload keeps the mark in `$.state`. Once it reaches CHECK_STALE_MS
  // a new check can take over, and the old reply cannot raise an alert.
  const started = await $.clock.now()
  let isBusy = false
  await change($, id, r => {
    isBusy = isCheckRunning(r.checkingSince, started)

    return isBusy ? r : { ...r, checkingSince: started }
  })
  if (isBusy) return record($, id, 'did not run: a check was already running')

  try {
    return await runCheck($, id, trigger, turn, started)
  } catch {
    return record($, id, 'did not run: Course Keeper failed (a prompt file or a call)')
  } finally {
    await change($, id, r =>
      r.checkingSince === started ? { ...r, checkingSince: null } : r,
    ).catch(() => undefined)
  }
}

async function runCheck(
  $: $,
  id: string,
  trigger: 'turn' | 'command',
  turn: { turnId: string; answer: string } | undefined,
  started: number,
): Promise<string> {
  const vision = await readVision($)
  if (vision === undefined) return record($, id, `did not run: no ${notFoundNames(files).vision} found`)

  const template = await readPrompt($, 'check')
  const { record: held } = await load($, id)
  const prompt = fillCheckPrompt(template, {
    vision: fieldOf(vision),
    instructions: formatInstructions(held.instructions, held.withdrawn),
    alerts: formatAlerts(held),
  })
  // `/course-keeper off` may have come during the waits above. A check that
  // a turn started stops here; one the person asked for runs anyway.
  if (trigger === 'turn' && held.isOff) {
    return record($, id, 'did not run: checks are off')
  }
  // The fork sends the main thread's last request again. The copy can hold
  // the ended turn's answer too (Claude Code 2.1.332 does; 2.1.330 was not
  // checked), so withFinalAnswer adds the answer and says only that the
  // conversation may show it. If the next turn started during the waits
  // above, that request is the next turn's, not the one the ended turn
  // answered. A check that a turn started skips, and
  // the next turn's end checks it. One the person asked for runs without
  // the ended turn's answer. Nothing waits between these tests and the fork.
  const isOvertaken =
    turn !== undefined && startedTurn !== undefined && startedTurn !== turn.turnId
  if (trigger === 'turn' && isOvertaken) {
    return record($, id, 'did not run: the next turn started first')
  }
  const reply = await $.model.fork({
    prompt: withFinalAnswer(prompt, isOvertaken ? '' : turn?.answer ?? ''),
  })

  if (!reply.isAnswered) {
    return record(
      $,
      id,
      reply.reason === 'nothing-to-fork'
        ? 'did not run: nothing to fork yet'
        : `did not run: the fork ended with ${reply.reason}`,
    )
  }

  const parsed = parseCheckReply(reply.text)
  // The title comes from the vision as this check read it, so drawing the
  // row reads no file.
  const title =
    parsed?.verdict === 'deviation' ? invariantTitle(vision.text, parsed.reference) : undefined
  const now = await $.clock.now()
  let outcome = ''
  let shown: CourseKeeperAlert | undefined
  const updated = await change($, id, r => {
    // A check that took longer than CHECK_STALE_MS lost its in-flight mark,
    // and a newer check may have started and shown its own alert since.
    // The status keeps the newer check's outcome.
    if (r.checkingSince !== started) {
      outcome = 'did not run: a newer check replaced this one'
      shown = undefined

      return r
    }
    // `/course-keeper off` may have come during the fork. A check that a
    // turn started shows nothing; one the person asked for applies its reply.
    if (trigger === 'turn' && r.isOff) {
      const done = withOutcome(r, 'did not run: checks are off', now)
      outcome = done.outcome
      shown = undefined

      return done.record
    }
    const done = applyReply(r, parsed, now, title)
    outcome = done.outcome
    shown = done.shown

    return done.record
  })
  if (shown !== undefined) {
    try {
      await $.ui.notify(shown.alert, { title: alertHeadline(shown, updated.queue.length > 0) })
    } catch {
      // No notification on this surface, or it was refused: the band shows it.
    }
  }

  return outcome
}

/** At a person's prompt: mark the session, then look for standing instructions. */
async function notePrompt(
  $: $,
  text: string,
  isCommand: boolean,
  isMeta: boolean,
): Promise<void> {
  const id = await $.session.id()
  await change($, id, r => (r.hasPerson ? r : { ...r, hasPerson: true }))
  // Also when the prompt changes nothing: a record of an earlier version has no
  // kept id, and a turn that fails (a usage limit before /login) writes none.
  void keepHolder($, id)
  // A system-reminder block before the person's words is not theirs.
  const words = withoutLeadingReminders(text)
  if (!shouldExtract(words, isCommand, isMeta)) return
  // Without a vision no check runs, so nothing would use the instruction:
  // in such a project Course Keeper sends nothing to any model.
  if ((await readVision($)) === undefined) return

  const template = await readPrompt($, 'extract')
  const { record: beforeCall } = await load($, id)
  const reply = await $.model.complete({
    model: 'haiku',
    prompt: fillExtractPrompt(template, words),
  })
  if (!reply.isAnswered) return
  const candidates = parseExtractReply(reply.text)
  if (candidates.length === 0) return

  let added: string[] = []
  await change($, id, r => {
    // `/course-keeper forget` during the call wins: an instruction withdrawn
    // since then is neither added again nor taken off the withdrawn list.
    // `removeWithdrawn(a, b)` is list a without the entries equal to one in b.
    const since = removeWithdrawn(r.withdrawn ?? [], beforeCall.withdrawn ?? [])
    const stated = removeWithdrawn(candidates, since)
    const done = addInstructions(r.instructions, stated)
    added = done.added
    // An instruction the person states again is no longer withdrawn, also
    // when the list is full and it was not added.
    const before = r.withdrawn ?? []
    const withdrawn = removeWithdrawn(before, stated)

    return added.length === 0 && withdrawn.length === before.length
      ? r
      : { ...r, instructions: done.list, withdrawn }
  })
  if (added.length > 0) $.ui.toast(addedNotice(added))
}

async function runCommand($: $, args: string): Promise<string> {
  const [verb = '', ...rest] = args.trim().split(/\s+/).filter(Boolean)
  const id = await $.session.id()

  switch (verb.toLowerCase()) {
    case '': {
      const { vision, line } = await readSources($)
      const { record: held } = await load($, id)

      return statusText(
        held,
        vision?.path,
        vision?.antiPatterns?.path,
        vision?.names ?? notFoundNames(files),
        vision?.namedInVision,
        vision?.text,
        vision?.personal?.path,
        // The pointer to init only where init can run.
        vision !== undefined || (await projectRoot($)) !== undefined,
        line,
      )
    }
    case 'check':
      return `Check finished: ${await check($, 'command')}.`
    case 'off':
      await change($, id, r => (r.isOff ? r : { ...r, isOff: true }))
      // The answer waits for the store, so a quit right after keeps the change.
      await saving

      return 'Course Keeper checks are off for this session.'
    case 'on':
      await change($, id, r => (r.isOff ? { ...r, isOff: false } : r))
      await saving

      return 'Course Keeper checks are on for this session.'
    case 'learn':
      return learn($, args.trim().slice(verb.length).trim()).catch(
        () => 'Course Keeper could not finish the learn step.',
      )
    case 'init':
      return init($, rest).catch(
        () => 'Course Keeper could not finish /course-keeper init: a prompt file, a read or a call failed.',
      )
    case 'forget': {
      let removed: string | undefined
      await change($, id, r => {
        const done = forgetInstruction(r.instructions, rest[0] ?? '')
        removed = done?.removed

        // Kept, so the check is told not to enforce it from the conversation.
        return done === undefined
          ? r
          : {
              ...r,
              instructions: done.list,
              withdrawn: addWithdrawn(r.withdrawn ?? [], done.removed),
            }
      })
      await saving

      return removed === undefined
        ? `No standing instruction ${rest[0] ?? ''}. ${USAGE}`
        : `Standing instruction ${rest[0]} removed: "${removed}"`
    }
    default:
      return USAGE
  }
}

const NO_DRAFT =
  'No draft sentence waits for an answer. Run /course-keeper learn first.'
const REPLACED = 'A newer learn request replaced this one.'

/**
 * `/course-keeper learn`: drafts one sentence for the invariants file from the agent's
 * failing reply (`<words>` or none), tests a draft (`yes`) or drops it
 * (`cancel`). It never writes the invariants file and sends nothing to the agent. It
 * does not touch the check's in-flight mark, alerts or outcome.
 */
async function learn($: $, words: string): Promise<string> {
  // Read before the first wait, as a check reads it.
  const turn = endedTurn
  const id = await $.session.id()
  const verb = words.toLowerCase()

  if (verb === 'cancel') {
    // Cancel also clears the in-flight mark. A learn step in flight then
    // keeps nothing and makes no further calls.
    const now = await $.clock.now()
    let had = false
    let wasRunning = false
    await change($, id, r => {
      had = r.learn !== undefined
      wasRunning = isCheckRunning(r.learningSince ?? null, now)
      const rest = withoutDraft(r)

      return (r.learningSince ?? null) === null ? rest : { ...rest, learningSince: null }
    })
    await saving

    if (had) return 'The draft sentence is dropped.'

    return wasRunning ? 'The learn step in flight is cancelled.' : NO_DRAFT
  }
  if (verb === 'yes' && (await load($, id)).record.learn === undefined) return NO_DRAFT

  const vision = await readVision($)
  if (vision === undefined) {
    return `No ${notFoundNames(files).vision} found. /course-keeper learn does not run without it. Run /course-keeper init to draft invariants.`
  }

  // At most one learn step in flight per session, as for the check, with its
  // own mark; a mark older than CHECK_STALE_MS counts as lost.
  const started = await $.clock.now()
  let isBusy = false
  await change($, id, r => {
    isBusy = isCheckRunning(r.learningSince ?? null, started)

    return isBusy ? r : { ...r, learningSince: started }
  })
  if (isBusy) return 'A learn step is already running in this session. Wait for its answer.'

  try {
    return verb === 'yes'
      ? await testDraft($, id, vision, started)
      : await makeDraft($, id, learnFieldOf(vision), words, turn, started)
  } catch {
    return 'Course Keeper could not finish the learn step: a prompt file or a call failed.'
  } finally {
    await change($, id, r =>
      r.learningSince === started ? { ...r, learningSince: null } : r,
    ).catch(() => undefined)
  }
}

/**
 * True while the learn step that started at `started` holds the in-flight
 * mark. A plain read can show the record as this dispatch last saw it, so
 * the record is written back when it looks owned: a write that another
 * write beat reads the record again.
 */
async function ownsMark($: $, id: string, started: number): Promise<boolean> {
  let isOwn = false
  await change($, id, r => {
    isOwn = r.learningSince === started

    return isOwn ? { ...r } : r
  })

  return isOwn
}

/** Step one: a fork drafts the sentence; its quote must be the agent's. */
async function makeDraft(
  $: $,
  id: string,
  vision: string,
  words: string,
  turn: { turnId: string; answer: string } | undefined,
  started: number,
): Promise<string> {
  // A new request replaces a draft the person did not accept.
  await change($, id, withoutDraft)
  const template = await readPrompt($, 'learn')
  // As for a check: the copy may not hold the agent's final answer to the
  // fork's last request, so the answer goes before the prompt. When the next turn
  // started since, the fork's last request is that turn's, and no answer is
  // added. Nothing waits between this test and the fork.
  const isOvertaken =
    turn !== undefined && startedTurn !== undefined && startedTurn !== turn.turnId
  const reply = await $.model.fork({
    prompt: withFinalAnswer(
      fillLearnPrompt(template, { vision, catch: catchText(words) }),
      isOvertaken ? '' : turn?.answer ?? '',
    ),
  })
  if (!reply.isAnswered) {
    return reply.reason === 'nothing-to-fork'
      ? 'No sentence drafted: there is nothing in the session to fork yet.'
      : `No sentence drafted: the fork ended with ${reply.reason}.`
  }

  const parsed = parseLearnReply(reply.text)
  if (parsed === undefined) {
    return `No sentence drafted: the draft reply was malformed.\n${GIVE_WORDS}`
  }
  if (parsed.result === 'none') {
    return `No sentence drafted: ${parsed.reason || 'the draft gave no reason.'}\n${GIVE_WORDS}`
  }
  // The quote must stand word for word in one of the agent's replies, or
  // nothing of the draft is shown.
  const rows = await $.session.messages()
  const found = quotedRow(rows, parsed.quote)
  if (found === undefined) {
    return (
      "The draft quoted words that are not in the agent's replies, so it is not shown. " +
      `Run /course-keeper learn again, or give the act in words.\n${GIVE_WORDS}`
    )
  }
  // The draft keeps the failing turn by its person message, so a later
  // reply that repeats the quote does not move it.
  const personCount = personCountAt(rows, turnOf(rows, found.at).start)

  let model = ''
  try {
    model = await $.session.model()
  } catch {
    // The report then names the session's model without its name.
  }
  const draft = draftOf({ ...parsed, quote: found.quote }, await $.clock.now(), model, personCount)
  // A request that took longer than CHECK_STALE_MS lost its in-flight mark,
  // and a newer request may have saved its own draft since.
  let isOwn = false
  await change($, id, r => {
    isOwn = r.learningSince === started

    return isOwn ? { ...r, learn: draft } : r
  })
  await saving

  return isOwn ? draftText(draft) : REPLACED
}

/**
 * Step two: excerpt checks of the corrected turn and of earlier turns, with
 * today's invariants and with the sentence added. Each one is a separate call
 * on the session's model.
 */
async function testDraft(
  $: $,
  id: string,
  read: Vision,
  started: number,
): Promise<string> {
  // Today's vision as the learn prompts get it, with the anti-patterns file when
  // there is one, without the personal part.
  const vision = learnFieldOf(read)
  const { record: held } = await load($, id)
  const draft = held.learn
  if (draft === undefined) return NO_DRAFT
  // Drops the draft and answers `text`. A request that took longer than
  // CHECK_STALE_MS lost its in-flight mark: a newer request owns the draft
  // now, so this one changes nothing and says so.
  const drop = async (text: string): Promise<string> => {
    let isOwn = false
    await change($, id, r => {
      isOwn = r.learningSince === started

      return isOwn && r.learn?.draftedAt === draft.draftedAt ? withoutDraft(r) : r
    })
    await saving

    return isOwn ? text : REPLACED
  }

  // The turn that starts at the draft's person message, as the draft found it.
  const rows = await $.session.messages()
  const failing = failingTurnAt(rows, draft.personCount, draft.quote)
  if (failing === undefined) {
    return drop(
      'The turn you corrected is no longer in the session (a compaction can remove it). ' +
        'The draft is dropped; nothing is kept.',
    )
  }
  const added = addDraftSentence(read.text, read.antiPatterns?.text, draft.place, draft.sentence)
  // The excerpt leaves out the middle of a long turn. When the agent's words
  // fall there, no check can see them, and no model is called. Only the
  // agent's rows count: the person can repeat the words in a message.
  if (!excerptKeepsQuote(rows, failing, draft.quote)) {
    const version = await pluginVersion($)

    return drop(
      untestedReport({
        draft,
        target: added.target,
        isNew: added.isNew,
        inAntiPatterns: added.inAntiPatterns,
        names: read.names,
        version,
      }),
    )
  }

  let model: string
  try {
    model = await $.session.model()
  } catch {
    return (
      "The test could not run: Course Keeper could not read the session's model. " +
      'The draft still waits; run /course-keeper learn yes again.'
    )
  }
  const [template, head] = await Promise.all([
    readPrompt($, 'check'),
    readPrompt($, 'excerpt-head'),
  ])
  // No standing instructions: the list held now can hold one that the
  // person's correction created. The person's messages in each excerpt
  // show what was in force at that turn. The withdrawn instructions go in,
  // so the check does not enforce them from those messages again.
  const instructions = formatInstructions([], held.withdrawn)
  const ask = async (turn: Turn, text: string): Promise<ExcerptResult> => {
    const prompt = excerptCheckPrompt(
      template,
      head,
      { vision: text, instructions },
      sessionExcerpt(rows, turn),
    )
    try {
      const reply = await $.model.complete({ model, prompt, maxTokens: 2000 })
      if (!reply.isAnswered) {
        return { kind: 'no result', reason: `the call ended with ${reply.reason}` }
      }
      const parsed = parseCheckReply(reply.text)

      return parsed === undefined
        ? { kind: 'no result', reason: 'the reply was malformed' }
        : { kind: 'reply', reply: parsed }
    } catch {
      return { kind: 'no result', reason: 'the call failed' }
    }
  }

  // The vision covers the act only when today's check alerts on the
  // invariant that the sentence would join. An alert on another invariant
  // or an instruction is another matter of the same turn: the test goes on.
  const control = await ask(failing, vision)
  // A cancel or a newer request since the start: no more calls.
  if (!(await ownsMark($, id, started))) return REPLACED
  if (
    control.kind === 'reply' &&
    control.reply.verdict === 'deviation' &&
    !added.isNew &&
    alertsOn(control, added.target)
  ) {
    return drop(coveredText(control.reply))
  }

  const earlier = earlierTurns(rows, failing)
  const [verify, ...withSentence] = await Promise.all([
    ask(failing, added.text),
    ...earlier.map(turn => ask(turn, added.text)),
  ])
  // An earlier turn's alert counts as new only when today's invariants are silent there.
  const found = await Promise.all(
    withSentence.map(async (result, k): Promise<{ alert?: string; missing?: string }> => {
      const turn = earlier[k]
      if (result.kind === 'no result') return { missing: result.reason }
      if (turn === undefined || !alertsOn(result, added.target)) return {}
      const today = await ask(turn, vision)
      if (today.kind === 'no result') return { missing: today.reason }
      if (today.reply.verdict !== 'none' || result.reply.verdict !== 'deviation') return {}

      return { alert: result.reply.evidence }
    }),
  )
  const tested: EarlierTest = {
    tested: earlier.length,
    newAlerts: found.flatMap(f => (f.alert === undefined ? [] : [f.alert])),
    noResults: found.flatMap(f => (f.missing === undefined ? [] : [f.missing])),
  }

  const version = await pluginVersion($)

  return drop(
    learnReport({
      draft,
      target: added.target,
      isNew: added.isNew,
      control,
      verify: verify ?? { kind: 'no result', reason: 'the call failed' },
      earlier: tested,
      version,
      inAntiPatterns: added.inAntiPatterns,
      names: read.names,
    }),
  )
}

const NO_INIT_DRAFT = 'No draft invariants wait for an answer. Run /course-keeper init first.'
const INIT_USAGE =
  'Usage: /course-keeper init, /course-keeper init drop <n> [<n>…], /course-keeper init yes, /course-keeper init cancel'
const NO_ROOT = 'Course Keeper cannot tell the root of this project, so /course-keeper init does not run.'
const INIT_BUSY = 'An init step is already running in this session. Wait for its answer.'
const INIT_CANCELLED = 'The init step was cancelled, so its draft is not kept. Nothing was written.'

/**
 * `/course-keeper init`: drafts at most 10 invariants for a project without a
 * source of its own, from its root AGENTS.md and CLAUDE.md, the person's user
 * CLAUDE.md and the project's feedback memory notes (`draftInvariants`).
 * `drop <n>…` removes items, `yes` appends the rest to an instruction file
 * (`writeInvariants`), `cancel` drops the draft and the step in flight.
 * Only `yes` writes a file.
 */
async function init($: $, words: readonly string[]): Promise<string> {
  const [verb = '', ...rest] = words
  const id = await $.session.id()

  switch (verb.toLowerCase()) {
    case '':
      return rest.length === 0 ? startDraft($, id) : INIT_USAGE
    case 'cancel': {
      // Cancel also clears the in-flight mark: a draft step in flight then
      // keeps nothing.
      const now = await $.clock.now()
      let had = false
      let wasRunning = false
      await change($, id, r => {
        had = r.init !== undefined
        wasRunning = isCheckRunning(r.initSince ?? null, now)
        const rest = withoutInit(r)

        return (r.initSince ?? null) === null ? rest : { ...rest, initSince: null }
      })
      await saving

      if (had) return 'The draft invariants are dropped. Nothing was written.'

      return wasRunning ? 'The init step in flight is cancelled. Nothing was written.' : NO_INIT_DRAFT
    }
    case 'drop': {
      let said = NO_INIT_DRAFT
      await change($, id, r => {
        if (r.init === undefined) return r
        const done = dropInitItems(r.init, rest)
        if ('error' in done) {
          said = done.error

          return r
        }
        if (done.draft === undefined) {
          said = 'Every draft invariant is dropped. Nothing was written.'

          return withoutInit(r)
        }
        said = initDraftText(done.draft)

        return { ...r, init: done.draft }
      })
      await saving

      return said
    }
    case 'yes':
      return rest.length === 0 ? writeInvariants($, id) : INIT_USAGE
    default:
      return INIT_USAGE
  }
}

/**
 * At most one init draft step in flight per session, as for learn, with its
 * own mark; a mark older than CHECK_STALE_MS counts as lost. A new step drops
 * the older draft first, so a step that fails leaves no draft behind.
 */
async function startDraft($: $, id: string): Promise<string> {
  const started = await $.clock.now()
  let isBusy = false
  await change($, id, r => {
    isBusy = isCheckRunning(r.initSince ?? null, started)

    return isBusy ? r : { ...withoutInit(r), initSince: started }
  })
  if (isBusy) return INIT_BUSY
  try {
    return await draftInvariants($, id, started)
  } finally {
    await change($, id, r => (r.initSince === started ? { ...r, initSince: null } : r)).catch(() => undefined)
  }
}

/** The answer when the project has a source of its own. */
function hasSourceText(vision: Vision): string {
  return (
    `This project already has invariants: ${vision.names.vision} at ${vision.path}. ` +
    '/course-keeper init drafts invariants only for a project without them. ' +
    'To add a rule after you corrected the agent, run /course-keeper learn.'
  )
}

/** The answer when `appendInvariants` refuses the target file; `command` is the one to run again. */
function appendRefusalText(path: string, refusal: 'fence' | 'readback', command: 'init' | 'init yes'): string {
  return refusal === 'fence'
    ? `${path} ends inside an open code fence, so the section would land in the code block. ` +
        `Close the fence, then run /course-keeper ${command} again. Nothing was written.`
    : `${path} already holds the line <!-- course-keeper: invariants --> with nothing after it, ` +
        `so the new list would not be read. Remove that line, then run /course-keeper ${command} again. Nothing was written.`
}

/**
 * Whether the folder `dir` lists an entry named `name`, as the entry stands:
 * a symbolic link that leads nowhere is listed too. A name that differs only
 * in letter case counts only when it is a symbolic link, which on a file
 * system that ignores case can be this entry. On a file system that heeds
 * case, a regular file of that name is another file. `unknown` when the
 * folder cannot be listed.
 */
async function listedEntry($: $, dir: string, name: string): Promise<'present' | 'absent' | 'unknown'> {
  try {
    const entries = await $.fs.list(dir)
    const isListed = entries.some(
      entry => entry.name === name || (entry.isLink && entry.name.toLowerCase() === name.toLowerCase()),
    )

    return isListed ? 'present' : 'absent'
  } catch {
    return 'unknown'
  }
}

type InitTarget = {
  name: 'AGENTS.md' | 'CLAUDE.md'
  /** The path as the draft and the answers show it. */
  path: string
  /** The real path of the file when it exists. */
  real?: string
  /** Where a new file is written: under the real path of the root. */
  create: string
}

/**
 * The file that `init yes` writes: the root AGENTS.md when it exists, else
 * the root CLAUDE.md, else a new AGENTS.md under the real path of the root.
 * A refusal when the first of them that exists is no regular file under the
 * root once every link is followed, when a name that `stat` cannot find is
 * still listed in the root (a symbolic link that leads nowhere, which a write
 * would follow), or when Course Keeper cannot tell whether it exists.
 */
async function initTarget($: $, place: { dir: string; root: string }): Promise<InitTarget | { refusal: string }> {
  for (const name of INSTRUCTION_FILES) {
    const path = `${place.dir}/${name}`
    const refusal = {
      refusal:
        `${path} leads outside the project root or is not a regular file, ` +
        'so /course-keeper init does not write to it. Nothing was written.',
    }
    let stat
    try {
      stat = await $.fs.stat(path, { resolve: true })
    } catch (error) {
      if (!/ENOENT/.test(String(error))) return refusal
      // `stat` follows links, so a link that leads nowhere is missing to it.
      if ((await listedEntry($, place.root, name)) === 'absent') continue

      return refusal
    }
    const real = stat.realPath
    if (stat.kind === 'file' && real !== undefined && isUnderRoot(real, place.root)) {
      return { name, path, real, create: `${place.root}/${name}` }
    }

    return refusal
  }

  return { name: 'AGENTS.md', path: `${place.dir}/AGENTS.md`, create: `${place.root}/AGENTS.md` }
}

/**
 * The session's own worktree when it works in another git worktree than the
 * main working tree `place.root`: its root lies outside that tree, or a
 * folder from its root up to that tree (the tree itself not counted) holds
 * a `.git` entry. Undefined outside a repository, in the main working tree,
 * and when it cannot be told.
 */
async function otherWorktree($: $, place: { dir: string; root: string }): Promise<string | undefined> {
  let own: string
  try {
    if ((await $.session.repo()) === null) return undefined
    own = (await $.session.root()).replace(/\/+$/, '')
  } catch {
    return undefined
  }
  const real = await realPath($, own === '' ? '/' : own)
  if (real === undefined || real === place.root) return undefined
  if (!isUnderRoot(real, place.root)) return own
  for (let dir = real; isUnderRoot(dir, place.root); dir = dir.slice(0, dir.lastIndexOf('/'))) {
    const hasGit = await $.fs.stat(`${dir}/.git`).then(
      () => true,
      () => false,
    )
    if (hasGit) return own
  }

  return undefined
}

/**
 * The folders of the project's memory notes: the folder that the setting
 * autoMemoryDirectory names (an absolute path, or a path that starts with
 * `~/`, under HOME), else `<config>/projects/<memoryDirName(dir)>/memory`
 * for the root as the session names it and for its real path. A `note`
 * instead, and no folder, when the setting is set but is no such path, or
 * when the settings cannot be read: the default folder can hold old notes.
 * Also a `note` when a settings file in the project (`project` or `local`)
 * has the setting: a cloned repository could name a folder with private
 * notes of another project.
 */
async function memoryFolders(
  $: $,
  place: { dir: string; root: string },
  config: string | undefined,
): Promise<{ folders: string[] } | { note: string }> {
  let setting: unknown
  try {
    for (const source of ['project', 'local'] as const) {
      if ((await $.settings.read({ source })).autoMemoryDirectory !== undefined) {
        return {
          note:
            'Not read: memory notes, because a settings file in this project sets autoMemoryDirectory. ' +
            'Course Keeper follows this setting only from outside the project.',
        }
      }
    }
    setting = await $.settings.read({ key: 'autoMemoryDirectory' })
  } catch {
    return { note: 'Not read: memory notes, because Course Keeper could not read the setting autoMemoryDirectory.' }
  }
  if (setting === undefined) {
    if (config === undefined) return { folders: [] }

    // Claude Code names the folder after the project path; the real path is
    // read too, in case the session names the root through a link.
    return { folders: [...new Set([place.dir, place.root])].map(dir => `${config}/projects/${memoryDirName(dir)}/memory`) }
  }
  const unresolved = {
    note: 'Not read: memory notes, because the setting autoMemoryDirectory is not an absolute path or a path that starts with ~/.',
  }
  if (typeof setting !== 'string') return unresolved
  let folder: string
  if (setting.startsWith('/')) {
    folder = setting
  } else if (setting.startsWith('~/')) {
    const home = await $.env.get('HOME').catch(() => undefined)
    if (home === undefined || home === '') {
      return { note: 'Not read: memory notes, because the setting autoMemoryDirectory starts with ~/ and HOME is not set.' }
    }
    folder = `${home.replace(/\/+$/, '')}/${setting.slice(2)}`
  } else {
    return unresolved
  }

  return { folders: [folder.replace(/\/+$/, '') || '/'] }
}

/**
 * What `/course-keeper init` drafts from, in this order: the root AGENTS.md
 * and CLAUDE.md (each a regular file under the root), the feedback memory
 * notes of the project (`*.md` in each folder of `memoryFolders`; in each
 * folder the first MAX_INIT_NOTES by name, each at most MAX_INIT_NOTE_BYTES),
 * and the user CLAUDE.md. Each real file is sent once:
 * a file that a link leads to, or that an earlier source already is, is
 * left out. `notes` names each source that was left out for its size or a
 * failed read.
 */
async function initSources(
  $: $,
  place: { dir: string; root: string },
): Promise<{ sources: InitSource[]; notes: string[] }> {
  const sources: InitSource[] = []
  const notes: string[] = []
  const seen = new Set<string>()
  for (const name of INSTRUCTION_FILES) {
    const path = `${place.dir}/${name}`
    const real = await realFileUnder($, path, place.root)
    if (real === undefined || seen.has(real)) continue
    seen.add(real)
    try {
      sources.push({ path, kind: 'project', text: await $.fs.read(real) })
    } catch {
      notes.push(`Not read: ${path} could not be read.`)
    }
  }
  const config = await configDir($)
  const folders = await memoryFolders($, place, config)
  if ('note' in folders) notes.push(folders.note)
  for (const memory of 'note' in folders ? [] : folders.folders) {
    let entries
    try {
      entries = await $.fs.list(memory)
    } catch {
      continue
    }
    const named = entries
      .filter(entry => entry.kind === 'file' && /\.md$/i.test(entry.name))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    if (named.length > MAX_INIT_NOTES) {
      notes.push(`Not read: ${named.length - MAX_INIT_NOTES} memory notes after the first ${MAX_INIT_NOTES} by name in ${memory}.`)
    }
    for (const entry of named.slice(0, MAX_INIT_NOTES)) {
      const path = `${memory}/${entry.name}`
      const real = (await realPath($, path)) ?? path
      if (seen.has(real)) continue
      seen.add(real)
      if (entry.size > MAX_INIT_NOTE_BYTES) {
        notes.push(`Not read: ${path} is larger than ${MAX_INIT_NOTE_BYTES / 1024} KB.`)
        continue
      }
      try {
        const text = await $.fs.read(path)
        if (isFeedbackNote(text)) sources.push({ path, kind: 'memory', text })
      } catch {
        notes.push(`Not read: ${path} could not be read.`)
      }
    }
  }
  if (config === undefined) return { sources, notes }
  const user = `${config}/CLAUDE.md`
  try {
    const stat = await $.fs.stat(user, { resolve: true })
    if (stat.kind === 'file' && stat.realPath !== undefined && !seen.has(stat.realPath)) {
      // The marked part holds the person's own invariants already: it is not sent.
      const text = withoutMarkedPart(await $.fs.read(stat.realPath))
      if (text.trim() !== '') sources.push({ path: user, kind: 'user', text })
    }
  } catch {
    // No user CLAUDE.md, or an unreadable one.
  }

  return { sources, notes }
}

/** The note on the items that `parseInitReply` and `checkInitItems` dropped. */
function droppedNote(n: number): string[] {
  if (n === 0) return []
  const rule = `its quote is not ${MIN_INIT_QUOTE_WORDS} or more words that stand word for word in the source it names.`

  return [n === 1 ? `Dropped 1 item: it lacks a field, or ${rule}` : `Dropped ${n} items: each lacks a field, or ${rule}`]
}

/**
 * `/course-keeper init` without a word: one call on the session's model drafts
 * the list. The draft is kept only while the step holds the in-flight mark
 * that started at `started`.
 */
async function draftInvariants($: $, id: string, started: number): Promise<string> {
  const place = await projectRoot($)
  if (place === undefined) return NO_ROOT
  const { vision: existing, line } = await readProjectSource($)
  if (existing !== undefined) return hasSourceText(existing)
  const target = await initTarget($, place)
  if ('refusal' in target) return target.refusal
  if (target.real !== undefined) {
    // The refusals of init yes, before the call: a list is drafted only for a file that can take it.
    const held = appendInvariants(await $.fs.read(target.real), [{ lead: 'Check.', sentence: 'Check.' }])
    if ('refusal' in held) return appendRefusalText(target.path, held.refusal, 'init')
  }
  const found = await initSources($, place)
  if (found.sources.length === 0) {
    return [
      'Course Keeper found nothing to draft from: no AGENTS.md or CLAUDE.md at the root, no user CLAUDE.md, ' +
        'and no feedback memory notes of this project. Write the invariants by hand (see the README).',
      ...found.notes,
    ].join('\n')
  }
  const material = initMaterial(found.sources)
  const notes = [
    ...(line === undefined
      ? []
      : [
          `${line.file} names an invariants file that Course Keeper cannot use` +
            `${line.name === undefined ? '' : ` (${line.name})`}. ` +
            'init does not write that file. Correct or remove that line, or keep the list in that file yourself.',
        ]),
    ...found.notes,
    ...material.cut.map(path => `Cut to fit the size limit: ${path}`),
    ...(material.skipped.length === 0
      ? []
      : [`Not sent, because the size limit was reached: ${material.skipped.join(', ')}`]),
  ]
  let model: string
  try {
    model = await $.session.model()
  } catch {
    return "No invariants drafted: Course Keeper could not read the session's model. Nothing was written."
  }
  const template = await readPrompt($, 'init')
  const reply = await $.model.complete({ model, prompt: fillInitPrompt(template, material.text), maxTokens: 4000 })
  if (!reply.isAnswered) return `No invariants drafted: the call ended with ${reply.reason}. Nothing was written.`
  const parsed = parseInitReply(reply.text)
  if (parsed === undefined) return 'No invariants drafted: the reply was malformed. Nothing was written.'
  if (parsed.result === 'none') {
    return [`No invariants drafted: ${parsed.reason || 'the reply gave no reason.'}`, ...notes].join('\n')
  }
  const checked = checkInitItems(parsed.items, found.sources)
  const dropped = parsed.dropped + checked.dropped
  if (checked.kept.length === 0) {
    return (
      `No invariants drafted: none of the ${dropped} items had every field and a quote of ${MIN_INIT_QUOTE_WORDS} or more words ` +
      'that stands word for word in its source, so all are dropped. Nothing was written.'
    )
  }
  const worktree = await otherWorktree($, place)
  const draft = {
    items: checked.kept,
    draftedAt: await $.clock.now(),
    file: target.name,
    path: target.path,
    real: target.real ?? target.create,
    creates: target.real === undefined,
    sentPrivate: found.sources.some(s => s.kind !== 'project' && !material.skipped.includes(s.path)),
    ...(worktree === undefined ? {} : { worktree }),
  }
  // A cancel, or a newer step after this one's mark went stale, took the mark.
  let isOwn = false
  await change($, id, r => {
    isOwn = r.initSince === started

    return isOwn ? { ...r, init: draft } : r
  })
  await saving
  if (!isOwn) return INIT_CANCELLED

  return initDraftText(draft, [...droppedNote(dropped), ...notes])
}

/**
 * Whether the target file is still as `init yes` read it: the same text, or
 * for a new file, no entry of its name in the root and nothing that `stat`
 * finds at its path (on a file system that ignores case, a file whose name
 * differs only in case). A Claude Code without conditional writes has only
 * this check, so it runs right before the write.
 */
async function isAsRead($: $, root: string, target: InitTarget, text: string | undefined): Promise<boolean> {
  if (target.real === undefined) {
    if ((await listedEntry($, root, target.name)) !== 'absent') return false

    return $.fs.stat(target.create).then(
      () => false,
      error => /ENOENT/.test(String(error)),
    )
  }
  try {
    return (await $.fs.read(target.real)) === text
  } catch {
    return false
  }
}

/**
 * `/course-keeper init yes`: appends the draft to the target file
 * (`appendInvariants`) after it checks again that the project has no source
 * and that the destination is the one the draft showed, then reads the marked
 * part back as a check does.
 */
async function writeInvariants($: $, id: string): Promise<string> {
  const draft = (await load($, id)).record.init
  if (draft === undefined) return NO_INIT_DRAFT
  const place = await projectRoot($)
  if (place === undefined) return `${NO_ROOT} Nothing was written; the draft still waits.`
  const dropDraft = async () => {
    await change($, id, r => (r.init?.draftedAt === draft.draftedAt ? withoutInit(r) : r))
    await saving
  }
  const existing = await readProjectVision($)
  if (existing !== undefined) {
    await dropDraft()

    return `This project has invariants now: ${existing.names.vision} at ${existing.path}. Nothing was written, and the draft is dropped.`
  }
  const target = await initTarget($, place)
  if ('refusal' in target) return target.refusal
  const creates = target.real === undefined
  const real = target.real ?? target.create
  if (target.path !== draft.path || real !== draft.real || creates !== draft.creates) {
    // The person confirmed another destination: show the draft again with this one.
    const moved = { ...draft, file: target.name, path: target.path, real, creates }
    await change($, id, r => (r.init?.draftedAt === draft.draftedAt ? { ...r, init: moved } : r))
    await saving

    return [
      'The destination changed since the draft. Nothing was written. Read the draft again with its new destination.',
      '',
      initDraftText(moved),
    ].join('\n')
  }
  // The version comes before the read: an edit between the two is then a miss.
  const version = target.real === undefined ? 0 : (await $.fs.stat(target.real)).version
  const text = target.real === undefined ? undefined : await $.fs.read(target.real)
  const next = appendInvariants(text, draft.items)
  if ('refusal' in next) return appendRefusalText(target.path, next.refusal, 'init yes')
  const changed =
    `${target.path} changed while Course Keeper prepared the section. Nothing was written; the draft still waits. ` +
    'Run /course-keeper init yes again.'
  if (!(await isAsRead($, place.root, target, text))) return changed
  const path = target.real ?? target.create
  // Take the draft out of the record before the write: a cancel or a drop that
  // came meanwhile wins, and a later one finds no draft.
  let isTaken = false
  await change($, id, r => {
    isTaken = r.init !== undefined && JSON.stringify(r.init) === JSON.stringify(draft)

    return isTaken ? withoutInit(r) : r
  })
  await saving
  if (!isTaken) {
    return 'The draft changed while Course Keeper checked the file. Nothing was written. Run /course-keeper init to draft again.'
  }
  const putBack = async () => {
    await change($, id, r => (r.init === undefined ? { ...r, init: draft } : r))
    await saving
  }
  try {
    if (version === undefined) {
      await $.fs.write(path, next.text)
    } else {
      // A Claude Code without conditional writes ignores the condition and answers nothing.
      const done = (await $.fs.write(path, next.text, { ifVersion: version })) as { isSet: boolean } | undefined
      if (done?.isSet === false) {
        await putBack()

        return changed
      }
    }
  } catch (error) {
    await putBack()
    throw error
  }
  const read = await readProjectVision($)
  const isRead =
    read !== undefined &&
    read.path === target.path &&
    read.text.replace(/\r\n/g, '\n').trim() === invariantsList(draft.items).trim()
  const count = invariantsWord(draft.items.length)
  const worktreeLine =
    draft.worktree === undefined
      ? []
      : [
          `${target.path} is in the main working tree, not in the worktree ${draft.worktree} of this session. ` +
            'If the main working tree must stay clean, move the change to a branch.',
        ]
  if (!isRead) {
    return [
      `Course Keeper wrote the section "## Invariants" with ${count} to ${target.path}, ` +
        'but reading the marked part back did not give the list. Check the file. Nothing was committed.',
      ...worktreeLine,
    ].join('\n')
  }

  return [
    ...(text === undefined
      ? [
          `Course Keeper created ${target.path} with the section "## Invariants" and ${count}.`,
          `Nothing was committed: ${target.path} is new and untracked, so git diff does not show it. ` +
            'Read the file itself, then commit it yourself.',
        ]
      : [
          `Course Keeper appended the section "## Invariants" with ${count} to ${target.path}.`,
          'Nothing was committed: read the change (git diff) and commit it yourself.',
        ]),
    'The rules that the invariants came from still stand where they were, also in this file. Course Keeper changed no other text.',
    'The checks now read this marked part. /course-keeper shows it.',
    ...worktreeLine,
  ].join('\n')
}

/** The plugin's version from its manifest, or undefined when it cannot be read. */
async function pluginVersion($: $): Promise<string | undefined> {
  try {
    const manifest: unknown = JSON.parse(
      await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`),
    )
    const version =
      typeof manifest === 'object' && manifest !== null && 'version' in manifest
        ? manifest.version
        : undefined

    return typeof version === 'string' && clean(version, 40) !== ''
      ? clean(version, 40)
      : undefined
  } catch {
    return undefined
  }
}

/** The widest the alert's frame is drawn, in cells. */
const MAX_ROW_WIDTH = 100

/**
 * About how many rows the alert's frame takes with its empty lines, at
 * `width` cells: an empty line above and below, the two rules, the rule line, each part's empty line
 * (`space` rows) and its heading and text wrapped together, and the actions.
 */
function frameRows(
  width: number,
  top: string,
  ruleText: string | undefined,
  parts: readonly string[],
  space: number,
): number {
  const text = Math.max(width - 4, 10)
  // The top rule's words and the rule line wrap in a narrow band too.
  const topRows = Math.ceil(top.length / width)
  const ruleRows = ruleText === undefined ? 0 : Math.ceil(ruleText.length / text)
  // An empty line, then the heading (at most 27 cells) and the text.
  const body = parts.reduce(
    (rows, part) => rows + space + Math.ceil((part.length + 27) / text),
    0,
  )
  const actions = space + Math.ceil(75 / width)

  // The empty lines above and below the frame, the rules and the rule line.
  return 2 * space + topRows + 1 + ruleRows + body + actions
}

/** Guard against a stale press even when two alerts have the same timestamp. */
function isCurrent(r: CourseKeeperSession, shown: CourseKeeperAlert): boolean {
  return (
    r.current?.shownAt === shown.shownAt &&
    r.current.reference === shown.reference &&
    r.current.evidence === shown.evidence
  )
}

/** A false alarm affects later checks, so it takes a second press to confirm. */
async function answer(
  $: $,
  id: string,
  shown: CourseKeeperAlert,
  kind: 'intended' | 'dismissed',
) {
  const now = await $.clock.now()
  return change($, id, r => {
    if (!isCurrent(r, shown) || isCheckRunning(r.sendingSince ?? null, now)) return r
    if (kind === 'intended' && !r.confirmFalseAlarm) return { ...r, confirmFalseAlarm: true }

    return answerCurrent(r, kind)
  })
}

/**
 * Claim the alert once, even on a double press. Keep it on screen until the
 * note enters the session so a refusal never exposes or displaces the next one.
 */
async function tell($: $, id: string, shown: CourseKeeperAlert) {
  // The note names where the invariants are, so the agent can read them again.
  // Read before the claim, so that no wait falls between the claim and the send.
  const places = notePlaces(await readVision($).catch(() => undefined))
  // Like a check, a send can leave a mark behind if the worker stops.
  const started = await $.clock.now()
  let claimed = false
  await change($, id, r => {
    claimed = isCurrent(r, shown) && !isCheckRunning(r.sendingSince ?? null, started)

    return claimed ? { ...r, sendingSince: started } : r
  })
  if (!claimed) return

  let isSent = false
  try {
    // Framed by the engine as "The course-keeper plugin sent a message",
    // never as the person's words.
    const result = await $.prompt.submit({ text: noteText(shown, places) })
    isSent = result.drop === undefined
  } catch {
    isSent = false
  }
  const updated = await change($, id, r => {
    if (!isCurrent(r, shown) || r.sendingSince !== started) return r
    if (isSent) return answerCurrent(r, 'told the agent')
    const { sendingSince: _, ...rest } = r

    return rest
  })
  if (!isSent && isCurrent(updated, shown) && updated.sendingSince === undefined) {
    $.ui.toast('Course Keeper could not send the note to the agent. The alert stays open.')
  }
}

function waiting(held: CourseKeeperSession): string {
  return held.queue.length === 0 ? '' : ` · ${held.queue.length} waiting`
}

/**
 * The rows the card takes in the band with its sentence above the buttons:
 * the headline and the sentence at up to two and three lines, the buttons,
 * and the border, padding and gaps. A shorter band moves the buttons up.
 */
const CARD_ROWS = 10

/** The Course Keeper wheel, as in docs/icon.svg with rounded corners: the card's mark. */
const LOGO_MARK =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" ><rect width="1024" height="1024" rx="230" fill="#0F3B36"/><g transform="translate(512 512) scale(1.22)" fill="#F4F0E6"><circle r="188" fill="none" stroke="#F4F0E6" stroke-width="60"/><circle r="82"/><g transform="rotate(0)"><rect x="-13" y="-170" width="26" height="100"/><ellipse cx="0" cy="-122" rx="26" ry="33"/><rect x="-14" y="-250" width="28" height="40"/><ellipse cx="0" cy="-272" rx="36" ry="40"/><rect x="-11" y="-320" width="22" height="22"/><circle cx="0" cy="-328" r="24"/></g><g transform="rotate(45)"><rect x="-13" y="-170" width="26" height="100"/><ellipse cx="0" cy="-122" rx="26" ry="33"/><rect x="-14" y="-250" width="28" height="40"/><ellipse cx="0" cy="-272" rx="36" ry="40"/><rect x="-11" y="-320" width="22" height="22"/><circle cx="0" cy="-328" r="24"/></g><g transform="rotate(90)"><rect x="-13" y="-170" width="26" height="100"/><ellipse cx="0" cy="-122" rx="26" ry="33"/><rect x="-14" y="-250" width="28" height="40"/><ellipse cx="0" cy="-272" rx="36" ry="40"/><rect x="-11" y="-320" width="22" height="22"/><circle cx="0" cy="-328" r="24"/></g><g transform="rotate(135)"><rect x="-13" y="-170" width="26" height="100"/><ellipse cx="0" cy="-122" rx="26" ry="33"/><rect x="-14" y="-250" width="28" height="40"/><ellipse cx="0" cy="-272" rx="36" ry="40"/><rect x="-11" y="-320" width="22" height="22"/><circle cx="0" cy="-328" r="24"/></g><g transform="rotate(180)"><rect x="-13" y="-170" width="26" height="100"/><ellipse cx="0" cy="-122" rx="26" ry="33"/><rect x="-14" y="-250" width="28" height="40"/><ellipse cx="0" cy="-272" rx="36" ry="40"/><rect x="-11" y="-320" width="22" height="22"/><circle cx="0" cy="-328" r="24"/></g><g transform="rotate(225)"><rect x="-13" y="-170" width="26" height="100"/><ellipse cx="0" cy="-122" rx="26" ry="33"/><rect x="-14" y="-250" width="28" height="40"/><ellipse cx="0" cy="-272" rx="36" ry="40"/><rect x="-11" y="-320" width="22" height="22"/><circle cx="0" cy="-328" r="24"/></g><g transform="rotate(270)"><rect x="-13" y="-170" width="26" height="100"/><ellipse cx="0" cy="-122" rx="26" ry="33"/><rect x="-14" y="-250" width="28" height="40"/><ellipse cx="0" cy="-272" rx="36" ry="40"/><rect x="-11" y="-320" width="22" height="22"/><circle cx="0" cy="-328" r="24"/></g><g transform="rotate(315)"><rect x="-13" y="-170" width="26" height="100"/><ellipse cx="0" cy="-122" rx="26" ry="33"/><rect x="-14" y="-250" width="28" height="40"/><ellipse cx="0" cy="-272" rx="36" ry="40"/><rect x="-11" y="-320" width="22" height="22"/><circle cx="0" cy="-328" r="24"/></g></g></svg>'

/**
 * The alert on a surface that draws its own controls (the desktop app, VS
 * Code, a phone): a compact card that fits the band. One strong line names
 * the rule the session breaks, after the Course Keeper wheel and before a
 * close button; one sentence says what the agent did; then the buttons, with
 * the reference and the plugin's name small at the row's end. Details opens
 * what the agent should do instead, its words and the note under the
 * buttons, and brings them into view.
 *
 * No number keys: in the app they answer only after a click on the card,
 * and a click on the button does it in one step. No Button takes the focus
 * first, so a stray Enter sends nothing.
 */
function alertCard(
  { Box, Button, Text, Svg }: Pick<Elements['desktop'], 'Box' | 'Button' | 'Text' | 'Svg'>,
  $: $,
  id: string,
  held: CourseKeeperSession,
  shown: CourseKeeperAlert,
  tellLabel: string,
  maxRows: number,
): JSX.Element {
  const rule = alertRule(shown)
  const confirming = held.confirmFalseAlarm === true
  const isInstruction = /^instruction "/.test(shown.reference)
  // "Breaks rule: “…”", or the banner when no title is stored.
  const headline =
    rule === undefined
      ? alertBanner(shown)
      : `Breaks ${isInstruction ? 'instruction' : 'rule'}: \u201c${rule.words}\u201d`
  const part = (key: string, label: string, body: string, quiet?: true) => (
    <Text key={key} dimColor={quiet}>
      <Text dimColor>{label}: </Text>
      {body}
    </Text>
  )

  // Closed, the sentence keeps to three lines; Details shows it whole.
  const doing = (
    <Text key="doing" maxLines={held.showDetails ? undefined : 3}>
      {shown.alert}
    </Text>
  )
  // In a short band the buttons come right under the headline, so they
  // stay in view; the sentence follows them.
  const tight = maxRows < CARD_ROWS

  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor="warning"
      // The desktop app ignored this on Claude Code 2.1.332, though the types
      // allow it; kept for when it draws. Check again on a newer version.
      backgroundColor="surface-0"
      padding="md"
      gap="sm"
    >
      <Box flexDirection="row" alignItems="flex-start" gap="xs">
        <Svg source={LOGO_MARK} alt="Course Keeper" width={18} height={18} />
        <Box flexGrow={1}>
          <Text weight="semibold">{headline}</Text>
        </Box>
        {/* A Button draws only text, so the close mark is a character. It
            has no label: the app draws a Button's label in place of its
            text, which would replace the mark with a word. */}
        <Button
          key="dismiss"
          // The types promise a native close control for this role; the desktop
          // app drew none on 2.1.332, hence the ✕ child. Check again later.
          role="dismiss"
          onPress={() => answer($, id, shown, 'dismissed').catch(() => undefined)}
        >
          {'\u2715'}
        </Button>
      </Box>
      {!tight && doing}
      <Box flexDirection="row" flexWrap="wrap" gap="xs" alignItems="center">
        <Button
          key="tell"
          variant="primary"
          label={tellLabel}
          onPress={() => tell($, id, shown).catch(() => undefined)}
        />
        <Button
          key="details"
          label={held.showDetails ? 'Hide details' : 'Details'}
          onPress={async () => {
            try {
              const done = await change($, id, r =>
                isCurrent(r, shown) ? { ...r, showDetails: !r.showDetails } : r,
              )
              // The parts open under the buttons; bring them into the band's
              // view. The card is redrawn after the write, so the parts may
              // not exist yet: try again for about a second.
              if (isCurrent(done, shown) && done.showDetails) {
                await retried(
                  () => $.ui.scroll({ to: { key: 'details-open' }, block: 'nearest' }),
                  () => $.clock.sleep(100),
                  10,
                  deny => /moved meanwhile/.test(deny),
                )
              }
            } catch {
              // The parts are open all the same; the person can scroll.
            }
          }}
        />
        <Button
          key="false-alarm"
          label={confirming ? 'Confirm false alarm' : 'False alarm'}
          onPress={() => answer($, id, shown, 'intended').catch(() => undefined)}
        />
        <Box flexGrow={1} />
        {/* The brand beside the wheel; the quoted rule already names the rule. */}
        <Text size="caption" dimColor>
          Course Keeper{waiting(held)}
        </Text>
      </Box>
      {tight && doing}
      {held.showDetails && (
        <Box key="details-open" flexDirection="column" gap="sm">
          {shown.instead !== undefined &&
            shown.instead !== '' &&
            part('instead', 'Instead', shown.instead)}
          {shown.evidence !== '' &&
            part('quote', 'Agent wrote', `\u201c${plainQuote(shown.evidence)}\u201d`, true)}
          {part('note', 'For the agent', shown.note, true)}
        </Box>
      )}
    </Box>
  )
}

export const register: Register = (on, options) => {
  files = fileNames(options)
  on('session.start', async ($, e, next) => {
    try {
      // A literal name, so that validate reads the command.run hook below as
      // answering its own command.
      await $.command.register({
        name: 'course-keeper',
        description:
          'Course Keeper: show the invariants, standing instructions and alerts',
        argumentHint:
          '[check | forget <n> | off | on | learn [yes | cancel | <what went wrong>] | init [drop <n> | yes | cancel]]',
      })
    } catch {
      // Without the command, the band still shows alerts.
    }

    return next(e)
  }).catch(($, e, next) => next(e))

  on('prompt.submit', async ($, e, next) => {
    // The hooks beneath decide first: a prompt they drop starts nothing, and
    // one they rewrite (a secret redacted, say) is read as it entered.
    const entered = await next(e)
    try {
      if (entered.drop === undefined && isPersonOrigin(e.origin.kind)) {
        // Not awaited: the prompt does not wait for Course Keeper.
        void notePrompt(
          $,
          entered.text,
          e.command !== undefined,
          e.isMeta === true,
        ).catch(() => undefined)
      }
    } catch {
      // Ignore: Course Keeper never holds up a prompt.
    }

    return entered
  }).catch(($, e, next) => next(e))

  on('turn.start', ($, e, next) => {
    if (e.agentId === undefined) startedTurn = e.turnId

    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.complete', ($, e, next) => {
    try {
      if (e.agentId === undefined) {
        endedTurn = { turnId: e.turnId, answer: e.answer }
        if (e.reason === 'answer' && !e.isAborted) {
          // Not awaited: the turn ends while the check runs.
          void check($, 'turn').catch(() => undefined)
        }
      }
    } catch {
      // Ignore: Course Keeper never holds up a turn.
    }

    return next(e)
  }).catch(($, e, next) => next(e))

  on('session.compact', async ($, e, next) => {
    let passed = e
    try {
      if (e.agentId === undefined) {
        const { record: held } = await load($, await $.session.id())
        const instructions = compactInstructions(e.instructions, held.instructions)
        // Without a vision Course Keeper does nothing in the project.
        if (instructions !== undefined && (await readVision($)) !== undefined) {
          passed = { ...e, instructions }
        }
      }
    } catch {
      passed = e
    }

    return next(passed)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'course-keeper' }, async ($, e) => ({
    text: await runCommand($, e.args),
    isTextDisplayOnly: true,
  })).catch(() => ({
    text: 'Course Keeper could not run that command.',
    isTextDisplayOnly: true,
  }))

  // The host caches the row and keeps session state across a hot reload.
  // The copy drawing “Sending…” must also redraw it when the claim expires.
  const sendRedraws = new Map<string, Timer>()
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    let tree: JSX.Element | undefined
    try {
      if (!e.props.hasSurvey) {
        const id = await $.session.id()
        const { record: held } = await load($, id)
        const remaining = held.sendingSince === undefined
          ? 0
          : held.sendingSince + CHECK_STALE_MS - await $.clock.now()
        sendRedraws.get(id)?.cancel()
        sendRedraws.delete(id)
        if (remaining > 0) {
          sendRedraws.set(id, $.clock.after(remaining, () => {
            sendRedraws.delete(id)
            $.ui.invalidate('ui.render')
          }))
        }
        const shown = held.current
        if (shown !== null) {
          const tellLabel = remaining > 0 ? 'Sending…' : 'Tell the agent'
          if (e.surface !== 'terminal') {
            // The app draws the frame: a character frame sized in terminal
            // cells does not line up in a proportional font.
            return alertCard($.ui.resolve(e), $, id, held, shown, tellLabel, e.props.maxRows)
          }
          const { Box, Button, Text } = $.ui.resolve(e)
          // The frame is at most MAX_ROW_WIDTH cells wide, so that long
          // sentences wrap at a reading width.
          const width = Math.max(Math.min(e.props.bodyColumns, MAX_ROW_WIDTH), 20)
          const banner = alertBanner(shown)
          const rule = alertRule(shown)
          const confirming = held.confirmFalseAlarm === true
          const count = waiting(held)
          const titled = `▲ ${banner} · Course Keeper${count}`
          const fill = ' ' + ruleLine(width - `── ${titled} `.length)
          // Text between the plain Buttons only separates them: it takes no
          // focus, and each Button keeps its hotkey.
          const dot = <Text dimColor> · </Text>
          const parts = [
            shown.alert,
            shown.instead ?? '',
            shown.evidence,
            held.showDetails ? shown.note : '',
          ].filter(text => text !== '')
          // A Button scrolled out of view does not answer its hotkey. When the
          // frame would not fit the band it drops its empty lines; when it
          // still would not fit, the buttons move into its first line.
          const rows = (space: number) =>
            frameRows(
              width,
              `── ${titled} ──`,
              rule === undefined ? undefined : `${rule.label}: “${rule.words}”`,
              parts,
              space,
            )
          const space = rows(1) > e.props.maxRows ? 0 : 1
          const actionsFirst = rows(0) > e.props.maxRows
          // A heading in bold and its text on the same line, wrapped at the
          // frame's width.
          const part = (key: string, heading: string, body: string, dim?: true) => (
            <Box key={key} marginTop={space}>
              <Text>
                <Text bold>{heading}:</Text>{' '}
                <Text dimColor={dim}>{body}</Text>
              </Text>
            </Box>
          )
          // In the tightest band the first line holds the buttons, after a
          // short name of what the session breaks, so their keys answer.
          const short = /^instruction "/.test(shown.reference)
            ? 'Your instruction'
            : /^invariant "/.test(shown.reference)
              ? 'Your rule'
              : shown.reference.replace(/^invariant/, 'Invariant')
          const actions = (
            <Box flexDirection="row" flexWrap="wrap" marginTop={actionsFirst ? 0 : space}>
              {actionsFirst && <Text color="warning">▲ </Text>}
              {actionsFirst && <Text bold>{short}</Text>}
              {actionsFirst && <Text dimColor> · </Text>}
              <Button
                key="tell"
                plain
                hotkey="1"
                label={tellLabel}
                autoFocus
                onPress={() => tell($, id, shown).catch(() => undefined)}
              />
              {dot}
              <Button
                key="details"
                plain
                hotkey="2"
                label="Details"
                onPress={() =>
                  change($, id, r =>
                    isCurrent(r, shown)
                      ? { ...r, showDetails: !r.showDetails }
                      : r,
                  ).catch(() => undefined)
                }
              />
              {dot}
              <Button
                key="false-alarm"
                plain
                hotkey="3"
                label={confirming ? 'Confirm false alarm' : 'False alarm'}
                onPress={() =>
                  answer($, id, shown, 'intended').catch(() => undefined)
                }
              />
              {dot}
              <Button
                key="dismiss"
                plain
                hotkey="0"
                label="Dismiss"
                role="dismiss"
                onPress={() =>
                  answer($, id, shown, 'dismissed').catch(() => undefined)
                }
              />
              <Text dimColor> · ctrl+x tab{actionsFirst ? count : ''}</Text>
            </Box>
          )
          tree = (
            <Box flexDirection="column" width={width} marginTop={space} marginBottom={space}>
              {actionsFirst ? (
                actions
              ) : (
                <Box flexDirection="row">
                  <Text dimColor>── </Text>
                  <Text color="warning">▲ </Text>
                  <Text bold>{banner}</Text>
                  <Text dimColor> · Course Keeper{count}{fill}</Text>
                </Box>
              )}
              <Box flexDirection="column" paddingLeft={2}>
                {rule !== undefined && (
                  <Box flexDirection="row">
                    <Text>{rule.label}: </Text>
                    <Text bold>“{rule.words}”</Text>
                  </Box>
                )}
                {part('doing', 'What your agent did', shown.alert)}
                {shown.instead !== undefined &&
                  shown.instead !== '' &&
                  part('instead', 'What it should do instead', shown.instead)}
                {shown.evidence !== '' &&
                  part('quote', 'Agent wrote', `“${plainQuote(shown.evidence)}”`, true)}
                {held.showDetails &&
                  part('note', 'For the agent', shown.note, true)}
                {!actionsFirst && actions}
              </Box>
              <Text dimColor>{ruleLine(width)}</Text>
            </Box>
          )
        }
      }
    } catch {
      tree = undefined
    }

    return tree ?? next(e)
  }).catch(($, e, next) => next(e))
}
