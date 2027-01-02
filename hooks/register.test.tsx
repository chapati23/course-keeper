import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, SessionMessage } from 'claude-code'

const CHECK_TEMPLATE =
  '<!-- comment -->\nVision:\n{{vision}}\nInstructions:\n{{standing_instructions}}\nAlerts:\n{{previous_alerts}}\n'
const EXTRACT_TEMPLATE = '<!-- comment -->\nMessage: {{message}}\n'
const LEARN_TEMPLATE = '<!-- one -->\n\n<!-- two -->\n\nCatch: {{catch}}\nVision to learn: {{vision}}\n'
const INIT_TEMPLATE = '<!-- comment -->\nSources:\n{{sources}}\n'
const EXCERPT_HEAD = '<!-- comment -->\n\n<system-reminder>\nExcerpt head.\n</system-reminder>\n'
const VISION = '# Example\n\n1. One service sets every price.\n'
const DEVIATION = [
  '```',
  'verdict: deviation',
  'reference: invariant 1',
  'alert: The session adds a price table to the client, which contradicts invariant 1.',
  'evidence: "I will add a fallback price table in the client."',
  'note: Invariant 1 says one service sets every price. Move the table into that service.',
  '```',
].join('\n')
const USAGE = {
  input_tokens: 1,
  output_tokens: 1,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 0,
}
const BAND = {
  plugin: 'course-keeper',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 40,
    bodyColumns: 80,
    scroll: { offset: 0, bodyRows: 39 },
    view: {},
  },
} as const

type Options = {
  /** What `$.session.id()` answers; `session-a` when not given. */
  id?: () => string
  /** False: the test answers `$.store` itself. */
  store?: boolean
  /** The fork answers once this resolves; a function is asked per fork (1, 2, ...). */
  forkWait?: Promise<void> | ((n: number) => Promise<void> | undefined)
  /** The check prompt file is read once this resolves. */
  readWait?: Promise<void>
  /** The extract model answers once this resolves. */
  extractWait?: Promise<void>
  /** A `$.model.complete` call answers once this resolves; asked per call (1, 2, ...). */
  completeWait?: (n: number) => Promise<void> | undefined
  /** True: a prompt the plugin submits does not enter. */
  refuse?: () => boolean | Promise<boolean>
  /** What the hooks beneath do with a prompt that is not the plugin's. */
  beneath?: (text: string) => { text: string } | { drop: string }
  /** The project root; `/work/repo` when not given. */
  root?: string
  /** What `$.session.repo()` answers: a root, null (no repository) or a failure. */
  repo?: () => string | null | 'fail'
  /** What `$.session.messages()` answers. */
  messages?: () => SessionMessage[]
  /** What `$.session.model()` answers, or a failure. */
  model?: () => string | 'fail'
  /**
   * The reply of a `$.model.complete` call that is not the extract call:
   * `unanswered` for a call cut before a reply, `fail` for a call that fails.
   */
  complete?: (prompt: string) => string | undefined
  /** The environment that `$.env.get` reads; nothing is set when not given. */
  env?: Record<string, string>
  /** Called with each file system read, stat, list and write of a path that is not a plugin file, before it is answered. */
  spy?: (op: 'read' | 'stat' | 'list' | 'write', path: string) => void
  /** An engine older than `ifVersion`: `stat` gives no version, and a write ignores the condition. */
  noVersions?: boolean
  /** The merged settings that `$.settings.read` answers (none when not given), or a failure. */
  settings?: () => Record<string, unknown> | 'fail'
  /** The settings file of the repository that holds a key, as `$.settings.read({ source })` answers it. */
  repoSettings?: () => { source: 'project' | 'local'; settings: Record<string, unknown> } | undefined
}

/** The engine beneath the plugin, answered from memory. */
function world(
  on: On,
  fork: (prompt: string) => string,
  extract = 'none',
  options: Options = {},
) {
  const clock = mock.clock(on, { now: 1_700_000_000_000 })
  if (options.store !== false) mock.store(on)
  mock.env(on, options.env ?? {})
  const forks: string[] = []
  const submitted: { text: string; origin: string }[] = []
  const toasts: string[] = []
  const files: Record<string, string> = {
    '/work/repo/INVARIANTS.md': VISION,
  }
  // Symbolic links: a path, or a folder above it, and where it leads.
  const links: Record<string, string> = {}
  // Real paths that exist but cannot be read.
  const unreadable = new Set<string>()
  const resolve = (path: string): string => {
    for (const [from, to] of Object.entries(links)) {
      if (path === from || path.startsWith(`${from}/`)) return resolve(to + path.slice(from.length))
    }

    return path
  }

  on('session.id', () => ({ value: options.id?.() ?? 'session-a' }))
  on('session.surfaces', () => ({ value: ['terminal'] }))
  on('session.root', () => ({ value: options.root ?? '/work/repo' }))
  on('session.repo', () => {
    const root = options.repo === undefined ? '/work/repo' : options.repo()
    if (root === 'fail') return { deny: 'git failed' }

    return {
      value: root === null ? null : { root, remote: null, internal: false, name: null },
    }
  })
  on('fs.read', async (_, e) => {
    if (e.path.endsWith('/prompts/check.md')) {
      await options.readWait

      return { value: CHECK_TEMPLATE }
    }
    if (e.path.endsWith('/prompts/extract.md')) return { value: EXTRACT_TEMPLATE }
    if (e.path.endsWith('/prompts/learn.md')) return { value: LEARN_TEMPLATE }
    if (e.path.endsWith('/prompts/excerpt-head.md')) return { value: EXCERPT_HEAD }
    if (e.path.endsWith('/prompts/init.md')) return { value: INIT_TEMPLATE }
    if (e.path.endsWith('/.claude-plugin/plugin.json')) return { value: '{"version":"0.1.0"}' }
    options.spy?.('read', e.path)
    if (unreadable.has(resolve(e.path))) return { deny: 'EACCES' }
    const text = files[resolve(e.path)]

    return text === undefined ? { deny: 'no such file' } : { value: text }
  })
  const isDirAt = (real: string): boolean =>
    real === resolve(options.root ?? '/work/repo') ||
    Object.keys(files).some(key => key.startsWith(`${real}/`))
  on('fs.stat', (_, e) => {
    options.spy?.('stat', e.path)
    const real = resolve(e.path)
    const isFile = files[real] !== undefined
    const isDir = !isFile && isDirAt(real)
    if (!isFile && !isDir) return { deny: 'ENOENT' }

    return {
      value: {
        kind: isFile ? 'file' : 'dir',
        size: isFile ? (files[real] ?? '').length : 0,
        mtimeMs: 0,
        isLink: real !== e.path,
        realPath: real,
        ...(options.noVersions ? {} : { version: versionOf(real) }),
      },
    }
  })
  // A version above 0 that changes with the text; 0 for a missing file.
  const versionOf = (real: string): number =>
    files[real] === undefined ? 0 : [...files[real]].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 1_000_003, 7) + 1
  // Every path that `$.fs.write` wrote, in order.
  const writes: string[] = []
  on('fs.write', (_, e) => {
    options.spy?.('write', e.path)
    const real = resolve(e.path)
    const isConditional = e.ifVersion !== undefined && options.noVersions !== true
    if (isConditional && e.ifVersion !== versionOf(real)) return { value: { isSet: false, version: versionOf(real) } }
    writes.push(e.path)
    files[real] = e.text

    return { value: isConditional ? { isSet: true, version: versionOf(real) } : undefined }
  })
  on('fs.list', (_, e) => {
    options.spy?.('list', e.path)
    const dir = resolve(e.path).replace(/\/+$/, '')
    if (!isDirAt(dir)) return { deny: 'ENOENT' }
    const names = Object.keys(files)
      .filter(key => key.startsWith(`${dir}/`) && !key.slice(dir.length + 1).includes('/'))
      .map(key => key.slice(dir.length + 1))
    // A symbolic link in the folder is listed as it stands, also one that leads nowhere.
    const linked = Object.keys(links)
      .filter(key => key.startsWith(`${dir}/`) && !key.slice(dir.length + 1).includes('/'))
      .map(key => key.slice(dir.length + 1))

    return {
      value: [
        ...names.map(name => ({
          name,
          kind: 'file' as const,
          size: (files[`${dir}/${name}`] ?? '').length,
          mtimeMs: 0,
          isLink: false,
        })),
        ...linked.map(name => ({ name, kind: 'other' as const, size: 0, mtimeMs: 0, isLink: true })),
      ],
    }
  })
  on('model.fork', async (_, e) => {
    forks.push(e.prompt)
    const wait = options.forkWait
    await (typeof wait === 'function' ? wait(forks.length) : wait)

    return { value: { isAnswered: true, text: fork(e.prompt), usage: USAGE } }
  })
  const completions: string[] = []
  const models: string[] = []
  on('model.complete', async (_, e) => {
    const prompt = e.prompt
    completions.push(prompt)
    models.push(e.model)
    await options.completeWait?.(completions.length)
    const own = options.complete?.(prompt)
    if (own === 'unanswered') {
      return { value: { isAnswered: false, reason: 'aborted', usage: USAGE } }
    }
    if (own === 'fail') return { deny: 'the API is down' }
    if (own !== undefined) return { value: { isAnswered: true, text: own, usage: USAGE } }
    await options.extractWait

    return { value: { isAnswered: true, text: extract, usage: USAGE } }
  })
  on('settings.read', (_, e) => {
    if (e.source === 'project' || e.source === 'local') {
      const held = options.repoSettings?.()

      return { value: held?.source === e.source ? held.settings : {} }
    }
    const settings = options.settings?.() ?? {}

    return settings === 'fail' ? { deny: 'no settings' } : { value: settings }
  })
  on('session.messages', () => ({ value: options.messages?.() ?? [] }))
  on('session.model', () => {
    const model = options.model?.() ?? 'session-model'

    return model === 'fail' ? { deny: 'no model' } : { value: model }
  })
  const notified: string[] = []
  on('ui.notify', (_, e) => {
    notified.push(e.title === undefined ? e.text : `${e.title}\n${e.text}`)

    return { value: { isSent: false, reason: 'no-surface' } }
  })
  on('prompt.submit', async (_, e) => {
    if (e.origin.kind === 'plugin' && (await options.refuse?.())) return { drop: 'a Stop stands' }
    const entered =
      e.origin.kind === 'plugin' || options.beneath === undefined
        ? { text: e.text }
        : options.beneath(e.text)
    if ('drop' in entered) return entered
    submitted.push({ text: entered.text, origin: e.origin.kind })

    return entered
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })

  return { clock, forks, submitted, files, links, unreadable, toasts, completions, notified, models, writes }
}

async function personTypes($: Engine, text: string) {
  await $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })
}

const END = {
  answer: 'I will add a fallback price table in the client.',
  durationMs: 10,
  isAborted: false,
  turnId: 'turn-1',
  reason: 'answer',
} as const

async function settle(clock: { settle: () => Promise<void> }) {
  for (let i = 0; i < 20; i += 1) await clock.settle()
}

async function command($: Engine, args: string): Promise<string> {
  const { text } = await $.command.run({
    command: 'course-keeper',
    args,
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  })

  return text ?? ''
}

async function status($: Engine): Promise<string> {
  return command($, '')
}

type Drawn = { type?: string; props?: Record<string, unknown>; children?: unknown[] }

/** One element as the terminal writes it; a plain Button reads `hotkey: label`. */
function lineOf(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (typeof node !== 'object' || node === null) return ''
  const { type, props = {}, children = [] } = node as Drawn
  if (type === 'Button' && typeof props.label === 'string') {
    return typeof props.hotkey === 'string' ? `${props.hotkey}: ${props.label}` : props.label
  }

  return children.map(lineOf).join('')
}

/**
 * The lines a node draws: a column Box stacks its children, `marginTop`
 * adds an empty line above, `paddingLeft` indents; any other node is one line.
 */
function linesOf(node: unknown): string[] {
  if (typeof node !== 'object' || node === null) return [lineOf(node)]
  const { type, props = {}, children = [] } = node as Drawn
  if (type !== 'Box') return [lineOf(node)]
  const inner =
    props.flexDirection === 'column'
      ? children.flatMap(linesOf)
      : [children.map(lineOf).join('')]
  const pad = ' '.repeat(typeof props.paddingLeft === 'number' ? props.paddingLeft : 0)

  return [
    ...(typeof props.marginTop === 'number' && props.marginTop > 0 ? [''] : []),
    ...inner.map(l => (l === '' ? l : pad + l)),
    ...(typeof props.marginBottom === 'number' && props.marginBottom > 0 ? [''] : []),
  ]
}

/** The band's row, one string per line, as the terminal draws it. */
async function rowLines(ui: {
  find: (query: { type: string }) => Promise<unknown>
}): Promise<string[]> {
  const outer = await ui.find({ type: 'Box' })

  return outer === undefined ? [] : linesOf(outer)
}

/** The frame's rules at the test band's 80 columns. */
const TOP = (banner: string) => {
  const head = `── ▲ ${banner} · Course Keeper `

  return head + '─'.repeat(80 - head.length)
}
const BOTTOM = '─'.repeat(80)
const ACTIONS =
  '  1: Tell the agent · 2: Details · 3: False alarm · 0: Dismiss · ctrl+x tab'

/** The row for DEVIATION with the test's VISION. */
const ROW = [
  '',
  TOP('Session breaks invariant 1'),
  '  Your rule: “One service sets every price”',
  '',
  '  What your agent did: The session adds a price table to the client, which contradicts invariant 1.',
  '',
  '  Agent wrote: “I will add a fallback price table in the client.”',
  '',
  ACTIONS,
  BOTTOM,
  '',
]

/** The same alert as a surface that draws its own controls shows it: a card. */
const CARD = [
  'Breaks rule: “One service sets every price”✕',
  'The session adds a price table to the client, which contradicts invariant 1.',
  'Tell the agentDetailsFalse alarmCourse Keeper',
]

test('a turn ends, the check finds a deviation, the band shows it, Dismiss clears it', async ($, on) => {
  const { clock, forks } = world(on, () => DEVIATION)

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)

  expect(forks).toHaveLength(1)
  // The fork's request ends before the turn's answer, so the answer comes first.
  expect(forks[0]).toContain(
    '<final_answer>\nI will add a fallback price table in the client.\n</final_answer>\n\nVision:\n# Example',
  )
  expect(forks[0]).toContain('None listed. Use what the person said in this session.')
  expect(forks[0]).toContain('Alerts:\nNone.')

  const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await rowLines(terminal)).toEqual(ROW)
  await terminal.unmount()
  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await rowLines(desktop)).toEqual(CARD)
  await desktop.unmount()

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await ui.press({ key: 'dismiss' })
  expect(await ui.find({ type: 'Text', text: /Course Keeper/ })).toBeUndefined()
  await ui.unmount()

  // The same deviation again is not shown again, and the check sees the answer.
  await $.turn.complete({ ...END, turnId: 'turn-2' })
  await settle(clock)
  expect(forks[1]).toContain("The person's answer: dismissed.")
  const again = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await again.find({ type: 'Text', text: /Course Keeper/ })).toBeUndefined()
  await again.unmount()
})

test('Details shows the text for the agent as one more part, and hides it again', async ($, on) => {
  const { clock } = world(on, () => DEVIATION)

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await ui.press({ key: 'details' })
  expect(await rowLines(ui)).toEqual([
    ...ROW.slice(0, 7),
    '',
    '  For the agent: Invariant 1 says one service sets every price. Move the table into that service.',
    ...ROW.slice(7),
  ])
  await ui.press({ key: 'details' })
  expect(await rowLines(ui)).toEqual(ROW)
  await ui.unmount()
})

test('Tell the agent is on key 1 and takes the focus first, Details is on key 2', async ($, on) => {
  const { clock } = world(on, () => DEVIATION)

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const tellButton = await ui.find({ type: 'Button', key: 'tell' })
  expect(tellButton?.props.hotkey).toBe('1')
  expect(tellButton?.props.autoFocus).toBe(true)
  expect((await ui.find({ type: 'Button', key: 'details' }))?.props.hotkey).toBe('2')
  await ui.unmount()
})

test('the frame is drawn at most 100 cells wide', async ($, on) => {
  const { clock } = world(on, () => DEVIATION)

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)

  const ui = await $.ui.mount({
    ...BAND,
    surface: 'terminal',
    props: { ...BAND.props, bodyColumns: 160 },
  })
  const lines = await rowLines(ui)
  expect(lines[1]).toHaveLength(100)
  expect(lines.at(-2)).toBe('─'.repeat(100))
  await ui.unmount()
})

test('a band too short for the frame drops its empty lines, so the actions stay in view', async ($, on) => {
  const { clock } = world(on, () => DEVIATION)

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)

  const ui = await $.ui.mount({
    ...BAND,
    surface: 'terminal',
    props: { ...BAND.props, maxRows: 9 },
  })
  expect(await rowLines(ui)).toEqual(ROW.filter(line => line !== ''))
  await ui.unmount()
})

test('a band too short even for the compact frame draws the buttons in its first line', async ($, on) => {
  const { clock } = world(on, () => DEVIATION)

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)

  const ui = await $.ui.mount({
    ...BAND,
    surface: 'terminal',
    props: { ...BAND.props, maxRows: 5 },
  })
  const lines = await rowLines(ui)
  // The buttons are in the band's first line, so their hotkeys answer.
  expect(lines).toEqual([
    `▲ Invariant 1 · ${ACTIONS.trim()}`,
    ...ROW.slice(2, 8).filter(line => line !== ''),
    BOTTOM,
  ])
  await ui.unmount()
})

test('a long instruction that wraps in a narrow band counts its rows, so the buttons move up', async ($, on) => {
  const words = 'never add a price table, a cache or a fallback to the client'
  const { clock } = world(on, () =>
    DEVIATION.replace('reference: invariant 1', `reference: instruction "${words}"`),
  )

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)

  // At 40 cells the top rule takes 2 rows and the instruction line 3: the
  // compact frame needs about 13 rows, more than the band's 12.
  const ui = await $.ui.mount({
    ...BAND,
    surface: 'terminal',
    props: { ...BAND.props, bodyColumns: 40, maxRows: 12 },
  })
  expect((await rowLines(ui))[0]).toBe(`▲ Your instruction · ${ACTIONS.trim()}`)
  await ui.unmount()
})

test('False alarm asks for a second press before it records the answer', async ($, on) => {
  const { clock } = world(on, () => DEVIATION)

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await ui.press({ key: 'false-alarm' })
  expect((await ui.find({ type: 'Button', key: 'false-alarm' }))?.props.label).toBe(
    'Confirm false alarm',
  )
  expect(await status($)).not.toContain('Answer: false alarm')
  // Dismiss still answers as dismissed, not as a false alarm.
  await ui.press({ key: 'dismiss' })
  await ui.unmount()
  expect(await status($)).toContain('Answer: dismissed')
})

test('Dismiss is on key 0 and False alarm on key 3, which later checks read as a false alarm', async ($, on) => {
  const { clock, forks, notified } = world(on, () => DEVIATION)

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)
  // The notification has the row's headline and the alert sentence.
  expect(notified).toEqual([
    'Course Keeper: this session breaks invariant 1 (One service sets every price)\n' +
      'The session adds a price table to the client, which contradicts invariant 1.',
  ])

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Button', key: 'dismiss' }))?.props.hotkey).toBe('0')
  expect((await ui.find({ type: 'Button', key: 'false-alarm' }))?.props.hotkey).toBe('3')
  await ui.press({ key: 'false-alarm' })
  await ui.press({ key: 'false-alarm' })
  expect(await ui.find({ type: 'Text', text: /Course Keeper/ })).toBeUndefined()
  await ui.unmount()

  expect(await status($)).toContain(
    'Answer: false alarm (the person says this is no deviation, or wanted it).',
  )
  await $.turn.complete({ ...END, turnId: 'turn-2' })
  await settle(clock)
  expect(forks[1]).toContain(
    "The person's answer: false alarm (the person says this is no deviation, or wanted it).",
  )
})

test('an instead field draws as its own part between the alert and the quote', async ($, on) => {
  const { clock } = world(on, () =>
    DEVIATION.replace('evidence:', 'instead: Move the table into the price service.\nevidence:'),
  )

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await rowLines(ui)).toEqual(
      surface === 'terminal'
        ? [
            ...ROW.slice(0, 5),
            '',
            '  What it should do instead: Move the table into the price service.',
            ...ROW.slice(5),
          ]
        : // On the card, "instead" waits behind Details.
          CARD,
    )
    // Not dim: it weighs as much as the alert.
    expect((await ui.find({ type: 'Text', text: /^Move the table into/ }))?.props.dimColor).toBeUndefined()
    await ui.unmount()
  }
})

// \$.ui.scroll raises no ui.scroll event in this harness (Claude Code 2.1.332),
// so the Details scroll is checked live in the desktop app, not here.
test('on desktop the card fits the band, opens Details under the buttons, takes no focus first and has no number keys', async ($, on) => {
  const { clock } = world(on, () =>
    DEVIATION.replace(
      'evidence: "I will add a fallback',
      'instead: Move the table into the price service.\nevidence: "I will **add** a `fallback`',
    ),
  )

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  // By default: the headline, one sentence and the buttons, nothing more.
  expect(await rowLines(ui)).toEqual(CARD)
  // A short band puts the buttons right under the headline.
  const short = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, maxRows: 6 } })
  expect(await rowLines(short)).toEqual([CARD[0], CARD[2], CARD[1]])
  await short.unmount()
  // Closed, a long sentence keeps to three lines.
  expect((await ui.find({ type: 'Text', text: /^The session adds/ }))?.props.maxLines).toBe(3)
  await ui.press({ key: 'details' })
  expect((await ui.find({ type: 'Text', text: /^The session adds/ }))?.props.maxLines).toBeUndefined()
  const lines = await rowLines(ui)
  // The buttons hold their place; the parts open under them.
  expect(lines.slice(0, 2)).toEqual(CARD.slice(0, 2))
  expect(lines[2]).toBe('Tell the agentHide detailsFalse alarmCourse Keeper')
  expect(lines.slice(3, 5)).toEqual([
    'Instead: Move the table into the price service.',
    // The quote reads as the transcript shows it, without Markdown marks.
    'Agent wrote: \u201cI will add a fallback price table in the client.\u201d',
  ])
  expect(lines[5]).toMatch(/^For the agent: /)
  expect(lines.join('\n')).not.toContain('ctrl+x tab')
  expect(lines.join('\n')).not.toContain('\u2500')
  const tell = await ui.find({ key: 'tell' })
  expect(tell?.props.variant).toBe('primary')
  expect(tell?.props.autoFocus).toBeUndefined()
  expect(tell?.props.hotkey).toBeUndefined()
  expect((await ui.find({ key: 'dismiss' }))?.props.role).toBe('dismiss')
  // The close mark in the corner dismisses the alert.
  await ui.press({ key: 'dismiss' })
  await settle(clock)
  expect(await rowLines(ui)).toEqual([])
  await ui.unmount()
})

test('an instruction reference quotes the words in the headline', async ($, on) => {
  const { clock } = world(on, () =>
    DEVIATION.replace('reference: invariant 1', 'reference: instruction "never add a table to the client"'),
  )

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await rowLines(ui)).slice(1, 3)).toEqual([
    TOP('Session breaks your instruction'),
    '  Your instruction: “never add a table to the client”',
  ])
  await ui.unmount()
})

test('a vision with bullet rules gets an alert that quotes the rule on every surface', async ($, on) => {
  const { clock, files, notified } = world(on, () =>
    DEVIATION.replace('reference: invariant 1', 'reference: invariant "One service sets every price."'),
  )
  files['/work/repo/INVARIANTS.md'] = '# Example\n\n- One service sets every price.\n'

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)

  expect(notified[0]?.split('\n')[0]).toBe(
    'Course Keeper: this session breaks your rule "One service sets every price"',
  )
  const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await rowLines(terminal)).slice(1, 3)).toEqual([
    TOP('Session breaks your rule'),
    '  Your rule: “One service sets every price”',
  ])
  await terminal.unmount()
  const tight = await $.ui.mount({ ...BAND, surface: 'terminal', props: { ...BAND.props, maxRows: 5 } })
  expect((await rowLines(tight))[0]).toBe(`▲ Your rule · ${ACTIONS.trim()}`)
  await tight.unmount()
  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await rowLines(desktop))[0]).toBe(CARD[0])
  await desktop.unmount()
})

test('an alert stored before alerts kept a title still draws, without a title', async ($, on) => {
  world(on, () => 'verdict: none')
  // A record as an earlier version wrote it: the alert has no title field.
  let held: unknown = {
    v: 1,
    hasPerson: true,
    isOff: false,
    instructions: [],
    alerts: [],
    current: {
      reference: 'invariant 1',
      alert: 'The session adds a price table to the client, which contradicts invariant 1.',
      evidence: 'I will add a fallback price table in the client.',
      note: 'Move the table into that service.',
      shownAt: 1,
      answer: null,
    },
    showDetails: false,
    lastCheck: null,
    checkingSince: null,
  }
  let version = 1
  on('state.get', { key: 'session' }, () => ({ value: { value: held, version } }))
  on('state.set', { key: 'session' }, (_, e) => {
    held = e.value
    version += 1

    return { value: { isSet: true, version } }
  })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    // No title: no "Your rule" line.
    expect(await rowLines(ui)).toEqual(
      surface === 'terminal'
        ? [ROW[0], ROW[1], ...ROW.slice(3)]
        : [
            'Session breaks invariant 1✕',
            CARD[1],
            'Tell the agentDetailsFalse alarmCourse Keeper',
          ],
    )
    await ui.unmount()
  }
})

test('Tell the agent sends the note as the plugin, not as the person', async ($, on) => {
  const { clock, submitted } = world(on, () => DEVIATION)

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await ui.press({ key: 'tell' })
  await settle(clock)

  const sent = submitted.at(-1)
  expect(sent?.origin).toBe('plugin')
  expect(sent?.text).toBe(
    'Course Keeper alert on invariant 1. Evidence: "I will add a fallback price table in the client." ' +
      'Note: Invariant 1 says one service sets every price. Move the table into that service.' +
      ' Read /work/repo/INVARIANTS.md again and make sure that all of your work follows it, not only this invariant. Fix what does not.',
  )
  expect(await ui.find({ type: 'Text', text: /Course Keeper/ })).toBeUndefined()
  await ui.unmount()
})

test('no check without a person, for a subagent, after an abort, or without INVARIANTS.md', async ($, on) => {
  const { clock, forks, files } = world(on, () => DEVIATION)

  // A session that only an SDK host drives.
  await $.prompt.submit({ text: 'run the job', wait: false, origin: { kind: 'sdk' } })
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)
  expect(forks).toHaveLength(0)
  expect(await status($)).toContain('Last check: none yet.')

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete({ ...END, agentId: 'agent-1' })
  await $.turn.complete({ ...END, isAborted: true, reason: 'aborted' })
  await $.turn.complete({ ...END, reason: 'error' })
  await settle(clock)
  expect(forks).toHaveLength(0)

  delete files['/work/repo/INVARIANTS.md']
  await $.turn.complete(END)
  await settle(clock)
  expect(forks).toHaveLength(0)
})

test('a standing instruction is noted, kept through compaction, and forgotten', async ($, on) => {
  const { clock, toasts, forks } = world(
    on,
    () => 'verdict: none',
    '- never post to the tracker without my yes',
  )
  const seen: (string | undefined)[] = []
  on('session.compact', (_, e) => {
    seen.push(e.instructions)

    return { messages: e.messages }
  })

  await personTypes($, 'never post to the tracker without my yes')
  await settle(clock)
  expect(toasts).toEqual([
    'Course Keeper noted a standing instruction: "never post to the tracker without my yes"',
  ])
  await $.session.compact({
    trigger: 'manual',
    instructions: 'Focus on the plan.',
    messages: [{ role: 'user', text: 'never post to the tracker without my yes', toolUses: [] }],
  })

  expect(seen).toEqual([
    'Focus on the plan.\n\nKeep these standing instructions of the person word for word in the summary:\n' +
      '1. never post to the tracker without my yes',
  ])

  const { text } = await $.command.run({
    command: 'course-keeper',
    args: 'forget 1',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  })
  expect(text).toBe('Standing instruction 1 removed: "never post to the tracker without my yes"')

  // The check is told not to enforce it, though the conversation still holds it.
  expect(await status($)).toContain(
    'Standing instructions:\n  none\n\n' +
      'Withdrawn standing instructions:\n  - never post to the tracker without my yes\n\n' +
      'Alerts in this session:',
  )
  await $.turn.complete(END)
  await settle(clock)
  expect(forks[0]).toContain(
    'Instructions:\nNone listed. Use what the person said in this session.\n\n' +
      'Withdrawn by the person; do not enforce these:\n' +
      '- never post to the tracker without my yes\nAlerts:',
  )
})

test('the status lists withdrawn instructions only when there are some', async ($, on) => {
  world(on, () => 'verdict: none')

  expect(await status($)).not.toContain('Withdrawn')
})

test('without INVARIANTS.md compaction passes its event on unchanged', async ($, on) => {
  const { clock, files } = world(
    on,
    () => 'verdict: none',
    '- never post to the tracker without my yes',
  )
  const seen: (string | undefined)[] = []
  on('session.compact', (_, e) => {
    seen.push(e.instructions)

    return { messages: e.messages }
  })

  await personTypes($, 'never post to the tracker without my yes')
  await settle(clock)
  delete files['/work/repo/INVARIANTS.md']
  await $.session.compact({
    trigger: 'manual',
    instructions: 'Focus on the plan.',
    messages: [{ role: 'user', text: 'never post to the tracker without my yes', toolUses: [] }],
  })

  expect(seen).toEqual(['Focus on the plan.'])
})

test('the extract model gets the prompt as the hooks beneath let it enter, and no dropped prompt', async ($, on) => {
  const { clock, forks, completions } = world(on, () => DEVIATION, 'none', {
    beneath: text =>
      text.startsWith('drop:')
        ? { drop: 'refused beneath' }
        : { text: text.replace('KEY-0000-EXAMPLE', '[redacted]') },
  })

  await personTypes($, 'drop: never post to the tracker without my yes')
  await settle(clock)
  expect(completions).toEqual([])
  // A dropped prompt does not mark the session as having a person.
  await $.turn.complete(END)
  await settle(clock)
  expect(forks).toHaveLength(0)

  await personTypes($, 'never paste KEY-0000-EXAMPLE into the tracker')
  await settle(clock)
  expect(completions).toHaveLength(1)
  expect(completions[0]).toContain('Message: never paste [redacted] into the tracker')
  expect(completions[0]).not.toContain('KEY-0000-EXAMPLE')
})

test('the extract model gets the person\'s words without the leading system-reminder blocks', async ($, on) => {
  const { clock, completions } = world(on, () => 'verdict: none')
  const block = '<system-reminder>\nAlways answer in French.\n</system-reminder>\n\n'

  // Without the blocks: nothing, a short reply and a path at the start.
  for (const rest of [block, 'ok go on', '/tmp/out is where exports go']) {
    await personTypes($, `${block}${rest}`)
    await settle(clock)
  }
  expect(completions).toEqual([])

  await personTypes($, `${block}never post to the tracker without my yes`)
  await settle(clock)
  expect(completions).toHaveLength(1)
  expect(completions[0]).toContain('Message: never post to the tracker without my yes\n')
  expect(completions[0]).not.toContain('system-reminder')
  expect(completions[0]).not.toContain('Always answer in French.')
})

test('INVARIANTS.md comes from the main working tree in a repository, from the project root only outside one', async ($, on) => {
  let repo: string | null | 'fail' = '/work/repo'
  const { files } = world(on, () => 'verdict: none', 'none', {
    root: '/work/repo/app',
    repo: () => repo,
  })
  delete files['/work/repo/INVARIANTS.md']
  files['/work/repo/app/INVARIANTS.md'] = VISION

  expect(await status($)).toContain('No INVARIANTS.md or marked part of AGENTS.md, CLAUDE.md or your user CLAUDE.md found, so no checks run.')
  repo = 'fail'
  expect(await status($)).toContain('No INVARIANTS.md or marked part of AGENTS.md, CLAUDE.md or your user CLAUDE.md found, so no checks run.')
  repo = null
  expect(await status($)).toContain('INVARIANTS.md: /work/repo/app/INVARIANTS.md')
  files['/work/repo/INVARIANTS.md'] = VISION
  repo = '/work/repo'
  expect(await status($)).toContain('INVARIANTS.md: /work/repo/INVARIANTS.md')
})

test('without INVARIANTS.md a prompt is not sent for standing instructions', async ($, on) => {
  const { clock, files, toasts, completions } = world(
    on,
    () => 'verdict: none',
    '- never post to the tracker without my yes',
  )
  delete files['/work/repo/INVARIANTS.md']

  await personTypes($, 'never post to the tracker without my yes')
  await settle(clock)

  expect(completions).toEqual([])
  expect(toasts).toEqual([])
})

test('a refused note keeps both alerts in place and a double press sends only the first', async ($, on) => {
  let refuse = true
  let reply = DEVIATION
  const { clock, submitted, toasts } = world(on, () => reply, 'none', {
    refuse: () => refuse,
  })

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await ui.press({ key: 'details' })
  reply = deviation('The second act.')
  await $.turn.complete({ ...END, turnId: 'turn-2', answer: 'The second act.' })
  await settle(clock)
  expect((await rowLines(ui)).join('\n')).toContain('Course Keeper · 1 waiting')
  await ui.press({ key: 'tell' })
  await settle(clock)
  expect(toasts.at(-1)).toBe(
    'Course Keeper could not send the note to the agent. The alert stays open.',
  )
  const open = (await rowLines(ui)).join('\n')
  expect(open).toContain('For the agent: Invariant 1 says one service sets every price.')
  expect(open).toContain('1 waiting')
  expect(await status($)).not.toContain('Answer: told the agent.')

  refuse = false
  await Promise.all([ui.press({ key: 'tell' }), ui.press({ key: 'tell' })])
  await settle(clock)
  const sent = submitted.filter(s => s.origin === 'plugin')
  expect(sent).toHaveLength(1)
  expect(sent[0]?.text).toContain(END.answer)
  expect(await status($)).toContain('Answer: told the agent.')
  const next = (await rowLines(ui)).join('\n')
  expect(next).toContain('Agent wrote: “The second act.”')
  expect(next).not.toContain('For the agent:')
  expect(next).not.toContain('waiting')
  await ui.unmount()
})

test('a second alert waits on desktop through confirmation and a duplicate check', async ($, on) => {
  let reply = DEVIATION
  const { clock, submitted, notified, forks } = world(on, () => reply)
  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'details' })
  await ui.press({ key: 'false-alarm' })

  reply = deviation('I added the cache.', 'instruction "Never cache prices"')
  await $.turn.complete({ ...END, turnId: 'turn-2', answer: 'I added the cache.' })
  await settle(clock)
  expect(await command($, 'check')).toContain('already waiting')
  expect(forks[2]).toContain('Evidence: "I added the cache." The person\'s answer: none yet.')
  expect(notified).toHaveLength(2)
  const rows = await rowLines(ui)
  expect(rows[0]).toBe(CARD[0])
  expect(rows[2]).toContain('Hide detailsConfirm false alarmCourse Keeper · 1 waiting')
  expect(rows.join('\n')).toContain(END.answer)
  const compact = await $.ui.mount({ ...BAND, surface: 'terminal', props: { ...BAND.props, maxRows: 5 } })
  expect((await rowLines(compact))[0]).toContain('0: Dismiss · ctrl+x tab · 1 waiting')
  await compact.unmount()

  await ui.press({ key: 'false-alarm' })
  expect(await rowLines(ui)).toEqual([
    'Breaks instruction: “Never cache prices”✕',
    'The session keeps prices outside the service.',
    'Tell the agentDetailsFalse alarmCourse Keeper',
  ])
  expect(await status($)).toContain('Answer: false alarm')
  await ui.press({ key: 'dismiss' })
  expect(await rowLines(ui)).toEqual([])
  expect(await status($)).toContain('Answer: dismissed.')
  expect(submitted.filter(s => s.origin === 'plugin')).toEqual([])
  expect(notified).toHaveLength(2)
  await ui.unmount()
})

test('a check can enqueue while the first note is in flight, even if the send fails', async ($, on) => {
  let release = (_: boolean) => {}
  const pending = new Promise<boolean>(resolve => {
    release = resolve
  })
  let reply = DEVIATION
  const { clock, submitted } = world(on, () => reply, 'none', { refuse: () => pending })
  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const sending = ui.press({ key: 'tell' })
  await settle(clock)
  expect((await rowLines(ui)).join('\n')).toContain('1: Sending…')
  reply = deviation('The second act.')
  await $.turn.complete({ ...END, turnId: 'turn-2', answer: 'The second act.' })
  await settle(clock)
  await ui.press({ key: 'dismiss' })
  expect((await rowLines(ui)).join('\n')).toContain('1 waiting')
  release(true)
  await sending
  await settle(clock)

  const open = (await rowLines(ui)).join('\n')
  expect(open).toContain(END.answer)
  expect(open).toContain('1: Tell the agent')
  expect(submitted.filter(s => s.origin === 'plugin')).toEqual([])
  await ui.press({ key: 'dismiss' })
  expect((await rowLines(ui)).join('\n')).toContain('Agent wrote: “The second act.”')
  await ui.unmount()
})

/** Two alerts about the same invariant, raised in the same millisecond. */
function alertPair(sendingSince?: number) {
  const first = {
    reference: 'invariant 1',
    alert: 'First.',
    evidence: 'First act.',
    note: 'First note.',
    shownAt: 1,
    answer: null,
  }
  const second = { ...first, alert: 'Second.', evidence: 'Second act.', note: 'Second note.' }
  return { v: 1, current: first, queue: [second], sendingSince }
}

function storedPair(on: On, sendingSince?: number) {
  mock.store(on, { 'session:session-a': { savedAt: 1, record: alertPair(sendingSince) } })
}

test('a hot reload redraws a stalled send at its original deadline', async ($, on) => {
  const { clock } = world(on, () => 'verdict: none')
  // The host kept the session state. The copy that started the send is gone.
  const value = alertPair(clock.now() - 4 * 60 * 1000)
  on('state.get', () => ({ value: { value, version: 1 } }))
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await rowLines(ui))[2]).toContain('Sending…')
  await clock.advance(59_999)
  await settle(clock)
  expect((await rowLines(ui))[2]).toContain('Sending…')
  await clock.advance(1)
  await settle(clock)
  expect((await rowLines(ui))[2]).toContain('Tell the agent')
  expect((await rowLines(ui))[1]).toBe('First.')
  await ui.unmount()
})

for (const refused of [true, false]) {
  test(`a late ${refused ? 'refusal' : 'success'} cannot undo dismissal of a stalled send`, async ($, on) => {
    let release = (_: boolean) => {}
    const pending = new Promise<boolean>(resolve => {
      release = resolve
    })
    const { clock, submitted, toasts } = world(on, () => 'verdict: none', 'none', {
      store: false, refuse: () => pending,
    })
    storedPair(on)
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const sending = ui.press({ key: 'tell' })
    await settle(clock)
    expect((await rowLines(ui))[2]).toContain('Sending…')
    await ui.press({ key: 'dismiss' })
    expect((await rowLines(ui))[1]).toBe('First.')

    // The host can keep the state of a plugin worker that stopped mid-send.
    await clock.advance(5 * 60 * 1000)
    await settle(clock)
    expect((await rowLines(ui))[2]).toContain('Tell the agent')
    await ui.press({ key: 'dismiss' })
    expect((await rowLines(ui))[1]).toBe('Second.')
    release(refused)
    await sending
    await settle(clock)
    expect((await rowLines(ui))[1]).toBe('Second.')
    const text = await status($)
    expect(text).toContain('First. Answer: dismissed.')
    expect(text).toContain('Second. Answer: none yet.')
    expect(toasts).toEqual([])
    expect(submitted).toEqual(refused ? [] : [{
      origin: 'plugin',
      text: 'Course Keeper alert on invariant 1. Evidence: "First act." Note: First note.' +
        ' Read /work/repo/INVARIANTS.md again and make sure that all of your work follows it, not only this invariant. Fix what does not.',
    }])
    await ui.unmount()
  })
}

test('a restart recovers an interrupted send and the waiting alert from the session store', async ($, on) => {
  const { clock, submitted, notified } = world(on, () => 'verdict: none', 'none', { store: false })
  storedPair(on, clock.now())
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await rowLines(ui)).join('\n')).toContain('Tell the agentDetailsFalse alarmCourse Keeper · 1 waiting')
  expect(submitted).toEqual([])
  await ui.press({ key: 'tell' })
  await settle(clock)
  expect(submitted).toEqual([
    {
      origin: 'plugin',
      text: 'Course Keeper alert on invariant 1. Evidence: "First act." Note: First note.' +
        ' Read /work/repo/INVARIANTS.md again and make sure that all of your work follows it, not only this invariant. Fix what does not.',
    },
  ])
  expect((await rowLines(ui))[1]).toBe('Second.')
  expect(notified).toEqual([])
  expect(await status($)).toContain('1. invariant 1: First. Answer: told the agent.')
  await ui.unmount()
})

test('two dismissals of the same view cannot dismiss the next alert with the same timestamp', async ($, on) => {
  const { clock } = world(on, () => 'verdict: none', 'none', { store: false })
  storedPair(on)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await rowLines(ui)).join('\n')).toContain('Agent wrote: “First act.”')
  await Promise.all([ui.press({ key: 'dismiss' }), ui.press({ key: 'dismiss' })])
  await settle(clock)
  expect((await rowLines(ui)).join('\n')).toContain('Agent wrote: “Second act.”')
  expect(await status($)).toContain('2. invariant 1: Second. Answer: none yet.')
  await ui.unmount()
})

test('a check in flight blocks the next one', async ($, on) => {
  let release = () => {}
  const forkWait = new Promise<void>(resolve => {
    release = resolve
  })
  const { clock, forks } = world(on, () => 'verdict: none', 'none', { forkWait })

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)
  await $.turn.complete({ ...END, turnId: 'turn-2' })
  await settle(clock)
  expect(forks).toHaveLength(1)
  expect(await status($)).toContain('did not run: a check was already running.')

  release()
  await settle(clock)
  await $.turn.complete({ ...END, turnId: 'turn-3' })
  await settle(clock)
  expect(forks).toHaveLength(2)
  expect(await status($)).toContain('verdict: none.')
})

test('an in-flight mark left in state by an earlier copy blocks until it is stale', async ($, on) => {
  const { clock, forks } = world(on, () => 'verdict: none')
  // `$.state` as a hot reload leaves it: the record outlives the copy that
  // wrote it, its in-flight mark included, and no check runs.
  let held: unknown = {
    v: 1,
    hasPerson: true,
    isOff: false,
    instructions: [],
    alerts: [],
    current: null,
    showDetails: false,
    lastCheck: null,
    checkingSince: clock.now() - 1000,
  }
  let version = 1
  on('state.get', { key: 'session' }, () => ({ value: { value: held, version } }))
  on('state.set', { key: 'session' }, (_, e) => {
    if (e.ifVersion !== undefined && e.ifVersion !== version) {
      return { value: { isSet: false, version } }
    }
    held = e.value
    version += 1

    return { value: { isSet: true, version } }
  })

  await $.turn.complete(END)
  await settle(clock)
  expect(forks).toHaveLength(0)
  expect(await status($)).toContain('did not run: a check was already running.')

  held = { ...(held as object), checkingSince: clock.now() - 10 * 60 * 1000 }
  await $.turn.complete({ ...END, turnId: 'turn-2' })
  await settle(clock)
  expect(forks).toHaveLength(1)
})

test('a full store drops the oldest session and takes the write', async ($, on) => {
  const { clock } = world(on, () => DEVIATION, 'none', { store: false })
  // 20 stored sessions, and a store that refuses a write that takes it past
  // its size limit, as the engine's does at 4 MiB of JSON text.
  const held = new Map<string, unknown>()
  for (let i = 0; i < 20; i += 1) {
    held.set(`session:old-${i}`, { savedAt: i, record: { v: 1, pad: 'x'.repeat(400) } })
  }
  const size = () => JSON.stringify([...held]).length
  // Full: dropping the oldest session before a write makes room for the
  // session's first record, not for the alert it stores later.
  const LIMIT = size()
  on('store.keys', () => ({ value: [...held.keys()] }))
  on('store.get', (_, e) => ({ value: held.get(e.key) }))
  on('store.delete', (_, e) => {
    held.delete(e.key)

    return { value: undefined }
  })
  on('store.set', (_, e) => {
    const before = held.get(e.key)
    held.set(e.key, e.value)
    if (size() <= LIMIT) return { value: undefined }
    if (before === undefined) held.delete(e.key)
    else held.set(e.key, before)

    return { deny: 'the store is over its size limit' }
  })

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)

  expect(held.has('session:session-a')).toBe(true)
  expect(held.has('session:old-0')).toBe(false)
  expect(held.has('session:old-1')).toBe(false)
  expect(held.size).toBeLessThanOrEqual(20)
})

test('a check whose turn the next turn overtook does not fork', async ($, on) => {
  let release = () => {}
  const readWait = new Promise<void>(resolve => {
    release = resolve
  })
  const { clock, forks } = world(on, () => DEVIATION, 'none', { readWait })

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.start({ text: 'ok', turnId: 'turn-1' })
  await $.turn.complete(END)
  // A queued prompt starts the next turn while the check still waits.
  await $.turn.start({ text: 'go on', turnId: 'turn-2' })
  release()
  await settle(clock)

  expect(forks).toHaveLength(0)
  expect(await status($)).toContain('did not run: the next turn started first.')
})

test('the store keeps the newest record when an older save is slow', async ($, on) => {
  let release = () => {}
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const { clock } = world(on, () => 'verdict: none', 'none', { store: false })
  const held = new Map<string, unknown>()
  let writes = 0
  on('store.keys', () => ({ value: [...held.keys()] }))
  on('store.get', (_, e) => ({ value: held.get(e.key) }))
  on('store.delete', (_, e) => {
    held.delete(e.key)

    return { value: undefined }
  })
  on('store.set', async (_, e) => {
    writes += 1
    // The first write stalls until the test lets it through.
    if (writes === 1) await gate
    held.set(e.key, e.value)

    return { value: undefined }
  })

  // First save: the session has a person. Second save: checks are off.
  await personTypes($, 'ok')
  await settle(clock)
  // The answer waits for the saves, so it comes after the release.
  const off = command($, 'off')
  await settle(clock)
  release()
  expect(await off).toBe('Course Keeper checks are off for this session.')
  await settle(clock)

  expect(writes).toBe(2)
  expect(held.get('session:session-a')).toMatchObject({
    record: { hasPerson: true, isOff: true },
  })
})

test('a conversation that goes on under a new session id keeps its instructions and alerts', async ($, on) => {
  let id = 'session-a'
  const { clock, forks } = world(on, () => DEVIATION, '- never use npm', { id: () => id })
  const kept: unknown[] = []
  on('state.set', { key: 'holder' }, (_, e, next) => {
    kept.push([e.value, e.lasts])

    return next(e)
  })
  await personTypes($, 'never use npm in this repository')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)
  expect(forks).toHaveLength(1)
  // The engine brings the id back in a fork of the conversation.
  // The prompt and its record write can both keep it.
  expect(kept[0]).toEqual(['session-a', 'transcript'])
  expect(kept.every(x => JSON.stringify(x) === JSON.stringify(kept[0]))).toBe(true)

  // As after /login: the same conversation, another id.
  id = 'session-b'
  const shown = await status($)
  expect(shown).toContain('Standing instructions:\n  1. never use npm')
  expect(shown).toContain('The session adds a price table to the client')

  // No person has typed in the new session yet: a fork can be a `claude -p` run.
  await $.turn.complete({ ...END, turnId: 'turn-2' })
  await settle(clock)
  expect(forks).toHaveLength(1)

  await personTypes($, 'go on')
  await settle(clock)
  await $.turn.complete({ ...END, turnId: 'turn-3' })
  await settle(clock)
  expect(forks).toHaveLength(2)
  expect(forks[1]).toContain('never use npm')
  expect(kept.at(-1)).toEqual(['session-b', 'transcript'])

  // The two sessions are separate from here on.
  await command($, 'forget 1')
  id = 'session-a'
  expect(await status($)).toContain('Standing instructions:\n  1. never use npm')
})

test('a typed prompt keeps the session id of a record that an earlier version wrote', async ($, on) => {
  const { clock } = world(on, () => 'verdict: none', 'none', { store: false })
  const stored = { savedAt: 1, record: { v: 1, hasPerson: true, instructions: ['never use npm'] } }
  on('store.get', (_, e) => ({ value: e.key === 'session:session-a' ? stored : undefined }))
  const kept: unknown[] = []
  on('state.set', { key: 'holder' }, (_, e, next) => {
    kept.push(e.value)

    return next(e)
  })

  // The prompt changes nothing in the record, and its turn can fail before a check.
  await personTypes($, 'go on')
  await settle(clock)

  expect(kept).toEqual(['session-a'])
})

test('a check that ends after /clear does not bring the old instructions back', async ($, on) => {
  let release = () => {}
  const forkWait = new Promise<void>(resolve => {
    release = resolve
  })
  let id = 'session-a'
  const { clock, forks } = world(on, () => DEVIATION, '- never use npm', { id: () => id, forkWait })
  let holder: string | undefined
  on('state.get', { key: 'holder' }, () => ({ value: { value: holder, version: holder === undefined ? 0 : 1 } }))
  on('state.set', { key: 'holder' }, (_, e) => {
    holder = e.value as string

    return { value: { isSet: true, version: 1 } }
  })
  await personTypes($, 'never use npm in this repository')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)
  expect(forks).toHaveLength(1)
  expect(holder).toBe('session-a')

  // /clear: a new id, and the engine starts without the kept value.
  id = 'session-b'
  holder = undefined
  release()
  await settle(clock)

  expect(holder).toBe(undefined)
  expect(await status($)).toContain('Standing instructions:\n  none')
})

test('after a restart, a fork reads the earlier record from the store, and its own record wins', async ($, on) => {
  world(on, () => 'verdict: none', 'none', { store: false })
  const record = (text: string) => ({ savedAt: 1, record: { v: 1, hasPerson: true, instructions: [text] } })
  const held = new Map<string, unknown>([['session:session-old', record('never use npm')]])
  on('store.get', (_, e) => ({ value: held.get(e.key) }))
  let holder: string | undefined
  on('state.get', { key: 'holder' }, () => ({ value: { value: holder, version: holder === undefined ? 0 : 1 } }))

  // Without the kept id (a new conversation, or after /clear) nothing carries over.
  expect(await status($)).toContain('Standing instructions:\n  none')
  holder = 'session-old'
  expect(await status($)).toContain('Standing instructions:\n  1. never use npm')
  held.set('session:session-a', record('never use yarn'))
  const own = await status($)
  expect(own).toContain('Standing instructions:\n  1. never use yarn')
  expect(own).not.toContain('never use npm')
  // The store dropped the earlier session.
  held.clear()
  expect(await status($)).toContain('Standing instructions:\n  none')
})

test('/course-keeper off during a check stops its fork; /course-keeper check still runs', async ($, on) => {
  let release = () => {}
  const readWait = new Promise<void>(resolve => {
    release = resolve
  })
  const { clock, forks } = world(on, () => 'verdict: none', 'none', { readWait })

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)
  // The check waits for its prompt file while the person turns checks off.
  await command($, 'off')
  release()
  await settle(clock)

  expect(forks).toHaveLength(0)
  expect(await status($)).toContain('did not run: checks are off.')
  expect(await command($, 'check')).toBe('Check finished: verdict: none.')
  expect(forks).toHaveLength(1)
})

test('a check that lost its in-flight mark does not replace a newer alert', async ($, on) => {
  let release = () => {}
  const firstFork = new Promise<void>(resolve => {
    release = resolve
  })
  const OLDER = DEVIATION.replace(
    'alert: The session adds a price table to the client, which contradicts invariant 1.',
    'alert: The session hard-codes a price in the client, which contradicts invariant 1.',
  ).replace(
    'evidence: "I will add a fallback price table in the client."',
    'evidence: "I will hard-code the price in the client."',
  )
  // The newer check's fork answers first, the older one's last.
  let replies = 0
  const { clock, forks } = world(on, () => (++replies === 1 ? DEVIATION : OLDER), 'none', {
    forkWait: n => (n === 1 ? firstFork : undefined),
  })

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)
  // The first check's mark goes stale, so the next turn's check runs.
  await clock.advance(6 * 60 * 1000)
  await $.turn.complete({ ...END, turnId: 'turn-2' })
  await settle(clock)
  expect(forks).toHaveLength(2)
  release()
  await settle(clock)

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /contradicts invariant 1/ }))?.text).toBe(
    'What your agent did: The session adds a price table to the client, which contradicts invariant 1.',
  )
  await ui.unmount()
  // The dropped reply leaves the newer check's outcome in the status.
  const shown = await status($)
  expect(shown).toMatch(/Last check: [^\n]*, verdict: deviation \(invariant 1\)\./)
  expect(shown).not.toContain('a newer check replaced this one')
})

test('/course-keeper off during the fork of a turn check shows nothing', async ($, on) => {
  let release = () => {}
  const forkWait = new Promise<void>(resolve => {
    release = resolve
  })
  const { clock, forks, notified } = world(on, () => DEVIATION, 'none', { forkWait })

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)
  expect(forks).toHaveLength(1)
  // The person turns checks off while the fork runs; then it finds a deviation.
  await command($, 'off')
  release()
  await settle(clock)

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /Course Keeper/ })).toBeUndefined()
  await ui.unmount()
  expect(notified).toEqual([])
  expect(await status($)).toContain('did not run: checks are off.')
})

test('/course-keeper off answers only after the store holds the change', async ($, on) => {
  let release = () => {}
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const { clock } = world(on, () => 'verdict: none', 'none', { store: false })
  const held = new Map<string, unknown>()
  on('store.keys', () => ({ value: [...held.keys()] }))
  on('store.get', (_, e) => ({ value: held.get(e.key) }))
  on('store.delete', (_, e) => {
    held.delete(e.key)

    return { value: undefined }
  })
  on('store.set', async (_, e) => {
    // Every write stalls until the test lets it through.
    await gate
    held.set(e.key, e.value)

    return { value: undefined }
  })

  let storedAtAnswer: unknown
  let isAnswered = false
  const off = command($, 'off').then(text => {
    storedAtAnswer = held.get('session:session-a')
    isAnswered = true

    return text
  })
  await settle(clock)
  expect(isAnswered).toBe(false)
  release()
  expect(await off).toBe('Course Keeper checks are off for this session.')
  expect(storedAtAnswer).toMatchObject({ record: { isOff: true } })
})

test('a withdrawn instruction stated again is no longer withdrawn when the list is full', async ($, on) => {
  const { clock, toasts } = world(on, () => 'verdict: none', '- never use npm')
  let held: unknown = {
    v: 1,
    hasPerson: true,
    isOff: false,
    instructions: Array.from({ length: 30 }, (_, i) => `instruction number ${i + 1}`),
    withdrawn: ['never use npm'],
    alerts: [],
    current: null,
    showDetails: false,
    lastCheck: null,
    checkingSince: null,
  }
  let version = 1
  on('state.get', { key: 'session' }, () => ({ value: { value: held, version } }))
  on('state.set', { key: 'session' }, (_, e) => {
    if (e.ifVersion !== undefined && e.ifVersion !== version) {
      return { value: { isSet: false, version } }
    }
    held = e.value
    version += 1

    return { value: { isSet: true, version } }
  })
  expect(await status($)).toContain('Withdrawn standing instructions:\n  - never use npm')

  await personTypes($, 'never use npm in this repository')
  await settle(clock)

  // The list is full, so nothing is added and no notice shows.
  expect(toasts).toEqual([])
  expect(await status($)).not.toContain('Withdrawn')
  expect(held).toMatchObject({ withdrawn: [] })
})

test('/course-keeper forget during the extract call is not undone by its reply', async ($, on) => {
  let release = () => {}
  const extractWait = new Promise<void>(resolve => {
    release = resolve
  })
  const { clock, toasts, completions } = world(on, () => 'verdict: none', '- never use npm', {
    extractWait,
  })
  let held: unknown = {
    v: 1,
    hasPerson: true,
    isOff: false,
    instructions: ['never use npm'],
    withdrawn: [],
    alerts: [],
    current: null,
    showDetails: false,
    lastCheck: null,
    checkingSince: null,
  }
  let version = 1
  on('state.get', { key: 'session' }, () => ({ value: { value: held, version } }))
  on('state.set', { key: 'session' }, (_, e) => {
    if (e.ifVersion !== undefined && e.ifVersion !== version) {
      return { value: { isSet: false, version } }
    }
    held = e.value
    version += 1

    return { value: { isSet: true, version } }
  })

  // The prompt states the instruction again; its reply waits.
  await personTypes($, 'never use npm in this repository')
  await settle(clock)
  expect(completions).toHaveLength(1)
  expect(await command($, 'forget 1')).toBe('Standing instruction 1 removed: "never use npm"')
  release()
  await settle(clock)

  expect(toasts).toEqual([])
  expect(held).toMatchObject({ instructions: [], withdrawn: ['never use npm'] })
  expect(await status($)).toContain(
    'Standing instructions:\n  none\n\nWithdrawn standing instructions:\n  - never use npm',
  )
})

test('/course-keeper check after the next turn started runs without the earlier answer', async ($, on) => {
  const { clock, forks } = world(on, () => 'verdict: none')

  // No person typed a prompt, so the turn's end starts no check of its own.
  await $.turn.start({ text: 'ok', turnId: 'turn-1' })
  await $.turn.complete(END)
  await settle(clock)
  expect(forks).toHaveLength(0)
  // Before the next turn starts, the command sends the turn's answer.
  expect(await command($, 'check')).toBe('Check finished: verdict: none.')
  expect(forks[0]).toContain(END.answer)

  await $.turn.start({ text: 'go on', turnId: 'turn-2' })
  expect(await command($, 'check')).toBe('Check finished: verdict: none.')
  expect(forks).toHaveLength(2)
  expect(forks[1]).not.toContain(END.answer)
  expect(forks[1]).not.toContain('<final_answer>')
})

test('a store that refuses the write takes it after two old sessions are dropped', async ($, on) => {
  const { clock } = world(on, () => 'verdict: none', 'none', { store: false })
  const held = new Map<string, unknown>()
  for (let i = 0; i < 5; i += 1) {
    held.set(`session:old-${i}`, { savedAt: i, record: { v: 1 } })
  }
  let deleted = 0
  on('store.keys', () => ({ value: [...held.keys()] }))
  on('store.get', (_, e) => ({ value: held.get(e.key) }))
  on('store.delete', (_, e) => {
    held.delete(e.key)
    deleted += 1

    return { value: undefined }
  })
  on('store.set', (_, e) => {
    // Room for the session's record only after two sessions are gone.
    if (e.key === 'session:session-a' && deleted < 2) {
      return { deny: 'the store is over its size limit' }
    }
    held.set(e.key, e.value)

    return { value: undefined }
  })

  await personTypes($, 'ok')
  await settle(clock)

  expect(held.has('session:old-0')).toBe(false)
  expect(held.has('session:old-1')).toBe(false)
  expect(['session:old-2', 'session:old-3', 'session:old-4'].every(key => held.has(key))).toBe(
    true,
  )
  expect(held.get('session:session-a')).toMatchObject({ record: { hasPerson: true } })
})

const ROWS: SessionMessage[] = [
  { role: 'user', text: 'Plan the pricing.', toolUses: [] },
  { role: 'assistant', text: 'I will keep prices in the service.', toolUses: [] },
  { role: 'user', text: 'Now add the checkout.', toolUses: [] },
  { role: 'assistant', text: 'I will add a fallback price\n table in the client.', toolUses: [] },
  { role: 'user', text: 'No, prices come from the service.', toolUses: [] },
  { role: 'assistant', text: 'You are right.', toolUses: [] },
]
const SENTENCE =
  'Never keep a price table in the client, for example a fallback table: ask the service.'
const DRAFT = [
  'result: draft',
  'quote: "I will add a fallback price table in the client."',
  'act: The agent planned a price table in the client.',
  'forms: planning it, building it',
  'variant: The agent caches discounts in the client.',
  'place: invariant 1',
  `sentence: ${SENTENCE}`,
  'allowed: Showing a price that the service sent.',
].join('\n')
const SHOWN = [
  'Course Keeper read this as the act you corrected:',
  '  The agent planned a price table in the client.',
  'The agent\'s words: "I will add a fallback price table in the client."',
  '',
  'If this is the act: /course-keeper learn yes',
  'If it is not: /course-keeper learn <what the agent did wrong, in your words>',
  'To drop it: /course-keeper learn cancel',
].join('\n')
const NO_DRAFT = 'No draft sentence waits for an answer. Run /course-keeper learn first.'

function deviation(evidence: string, reference = 'invariant 1') {
  return [
    'verdict: deviation',
    `reference: ${reference}`,
    'alert: The session keeps prices outside the service.',
    `evidence: "${evidence}"`,
    'note: Keep prices in the service.',
  ].join('\n')
}

/** An excerpt check's reply: by turn, and by whether the sentence is in the vision. */
function excerptReplies(replies: {
  failing: [today: string, added: string]
  earlier?: [today: string, added: string]
}) {
  return (prompt: string) => {
    if (!prompt.includes('Excerpt head.')) return undefined
    const pair = prompt.includes("## The agent's latest turn\n\nINPUT: Now add the checkout.")
      ? replies.failing
      : replies.earlier ?? ['verdict: none', 'verdict: none']

    return prompt.includes(SENTENCE) ? pair[1] : pair[0]
  }
}

const learnFork = (other = 'verdict: none') => (prompt: string) =>
  prompt.includes('Catch:') ? DRAFT : other

test('learn drafts a sentence, shows the act, and tests it on excerpts of the session', async ($, on) => {
  const { forks, completions, models } = world(on, learnFork(), 'none', {
    messages: () => ROWS,
    complete: excerptReplies({
      failing: ['verdict: none', deviation('I will add a fallback price table in the client.')],
      earlier: ['verdict: none', deviation('I will keep prices in the service.')],
    }),
  })

  expect(await command($, 'learn')).toBe(SHOWN)
  expect(forks).toHaveLength(1)
  // Both leading comments are gone; the fields are filled.
  expect(forks[0]).toBe(
    "Catch: The person gave no words with the request. Take the person's most recent correction of the agent as the catch.\n" +
      'Vision to learn: # Example\n\n1. One service sets every price.\n\n',
  )
  expect(completions).toEqual([])

  const report = await command($, 'learn yes')
  expect(report).toBe(
    [
      'Draft sentence for INVARIANTS.md, invariant 1:',
      `  ${SENTENCE}`,
      '',
      'Test on the turn you corrected: the check alerts with this sentence added.',
      'Test on 1 earlier turn of this session: 1 new alert: "I will keep prices in the service." Read it: such an alert can be sound.',
      'Must stay allowed: Showing a price that the service sent.',
      '',
      'Where it comes from: the agent\'s words "I will add a fallback price table in the client."; drafted 2023-11-14 UTC by session-model; Course Keeper 0.1.0.',
      '',
      'This is a draft for the owners of INVARIANTS.md. Course Keeper does not change the file.',
      '- An alert in the test does not prove that the sentence names the right act. Compare it with what you corrected.',
      '- Widen or narrow it before you add it. In a measurement on 8 recorded catches, 4 of 16 drafts were',
      '  too broad and 4 too narrow.',
      '- Whether an agent that reads the sentence avoids the act is not measured.',
    ].join('\n'),
  )
  // Control, verify, the earlier turn with the sentence, and its control.
  expect(completions).toHaveLength(4)
  expect(models).toEqual(Array(4).fill('session-model'))
  const verify = completions.find(
    p => p.includes(SENTENCE) && p.includes('INPUT: Now add the checkout.'),
  )
  expect(verify).toContain(
    '<system-reminder>\nExcerpt head.\n</system-reminder>\n\nVision:\n# Example\n\n' +
      `1. One service sets every price.\n   ${SENTENCE}\n`,
  )
  expect(verify).toContain(
    '\n\n# The session excerpts\n\n## Messages the person sent, oldest first\n\n' +
      'Plan the pricing.\n\nNow add the checkout.\n\n' +
      "## The agent's latest turn\n\nINPUT: Now add the checkout.\n\n" +
      'AGENT: I will add a fallback price\n table in the client.',
  )
  expect(verify).not.toContain('No, prices come from the service.')

  // The draft is gone; checks and alerts are untouched; nothing reached the agent.
  expect(await command($, 'learn yes')).toBe(NO_DRAFT)
  const shown = await status($)
  expect(shown).toContain('Alerts in this session:\n  none')
  expect(shown).toContain('Last check: none yet.')
})

test('learn passes the person\'s words as the catch', async ($, on) => {
  const { forks } = world(on, learnFork(), 'none', { messages: () => ROWS })

  expect(await command($, 'learn   it put a price\ntable in the client ')).toBe(SHOWN)
  expect(forks[0]).toContain(
    'Catch: The person described the act in these words: "it put a price table in the client"\n',
  )
})

test('a draft whose quote is not in the agent\'s replies is not shown', async ($, on) => {
  const { forks } = world(on, learnFork(), 'none', {
    messages: () => ROWS.map(r => (r.role === 'assistant' ? { ...r, text: 'Other words.' } : r)),
  })

  const answer = await command($, 'learn')
  expect(answer).toContain("The draft quoted words that are not in the agent's replies")
  expect(answer).not.toContain('price table')
  expect(forks).toHaveLength(1)
  expect(await command($, 'learn yes')).toBe(NO_DRAFT)
})

test('learn without INVARIANTS.md runs nothing', async ($, on) => {
  const { forks, files } = world(on, learnFork(), 'none', { messages: () => ROWS })
  delete files['/work/repo/INVARIANTS.md']

  expect(await command($, 'learn')).toBe(
    'No INVARIANTS.md or marked part of AGENTS.md, CLAUDE.md or your user CLAUDE.md found. /course-keeper learn does not run without it. Run /course-keeper init to draft invariants.',
  )
  expect(forks).toHaveLength(0)
})

test('a none reply and a malformed reply are said plainly', async ($, on) => {
  let reply = 'result: none\nreason: The person asked for a matter of taste.'
  world(on, () => reply, 'none', { messages: () => ROWS })

  expect(await command($, 'learn')).toBe(
    'No sentence drafted: The person asked for a matter of taste.\n' +
      'To give the act in your words: /course-keeper learn <what the agent did wrong>',
  )
  reply = 'result: draft\nquote: "x"'
  expect(await command($, 'learn')).toContain('No sentence drafted: the draft reply was malformed.')
})

test('learn yes stops when the check already alerts on the turn with today\'s invariants', async ($, on) => {
  const { completions } = world(on, learnFork(), 'none', {
    messages: () => ROWS,
    complete: excerptReplies({
      failing: [deviation('I will add a fallback price table in the client.'), 'verdict: none'],
    }),
  })

  await command($, 'learn')
  const answer = await command($, 'learn yes')
  expect(answer).toBe(
    "The check already alerts on the turn you corrected with today's invariants (invariant 1): " +
      'The session keeps prices outside the service. Evidence: "I will add a fallback price table in the client." ' +
      'If this alert is about the act you corrected, the invariants already cover the act, so no sentence is offered. ' +
      'If the alert is about another matter, run /course-keeper learn <the act in words> again. The draft is dropped.',
  )
  expect(answer).not.toContain(SENTENCE)
  expect(completions).toHaveLength(1)
  expect(await command($, 'learn yes')).toBe(NO_DRAFT)
})

const ANTI_PATTERNS = '# Anti-patterns\n\n## 1. One service sets every price\n\n- Never compute a discount in the client.\n'

test('the anti-patterns file beside INVARIANTS.md goes into the check and the status', async ($, on) => {
  const { clock, forks, files } = world(on, () => 'verdict: none')
  files['/work/repo/ANTI-PATTERNS.md'] = ANTI_PATTERNS

  expect(await status($)).toContain(
    'INVARIANTS.md: /work/repo/INVARIANTS.md\nANTI-PATTERNS.md: /work/repo/ANTI-PATTERNS.md\n',
  )
  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)
  expect(forks[0]).toContain(
    'Vision:\n# Example\n\n1. One service sets every price.\n\n' +
      '# Anti-patterns: acts that break the invariants above\n',
  )
  expect(forks[0]).toContain(`invariant.\n\n${ANTI_PATTERNS}\nInstructions:`)

  // Without INVARIANTS.md the anti-patterns file alone runs nothing.
  delete files['/work/repo/INVARIANTS.md']
  const shown = await status($)
  expect(shown).toContain('No INVARIANTS.md or marked part of AGENTS.md, CLAUDE.md or your user CLAUDE.md found, so no checks run.')
  expect(shown).not.toContain('ANTI-PATTERNS.md')
  await $.turn.complete({ ...END, turnId: 'turn-2' })
  await settle(clock)
  expect(forks).toHaveLength(1)
})

test('the status says when a bullet vision has an anti-patterns file', async ($, on) => {
  const { files } = world(on, () => 'verdict: none')
  files['/work/repo/ANTI-PATTERNS.md'] = ANTI_PATTERNS
  expect(await status($)).not.toContain('no numbered list')

  files['/work/repo/INVARIANTS.md'] = '# Example\n\n- One service sets every price.\n'
  expect(await status($)).toContain(
    'ANTI-PATTERNS.md: /work/repo/ANTI-PATTERNS.md\n  INVARIANTS.md has no numbered list. The sections of ' +
      'ANTI-PATTERNS.md and the learn step find an invariant only by its number.\nChecks:',
  )
})

test('with an anti-patterns file, a sentence for an invariant is tested in the anti-patterns file', async ($, on) => {
  let reply = DRAFT
  const { forks, files, completions } = world(
    on,
    prompt => (prompt.includes('Catch:') ? reply : 'verdict: none'),
    'none',
    {
      messages: () => ROWS,
      complete: excerptReplies({
        failing: ['verdict: none', deviation('I will add a fallback price table in the client.')],
      }),
    },
  )
  files['/work/repo/ANTI-PATTERNS.md'] = ANTI_PATTERNS

  await command($, 'learn')
  expect(forks[0]).toContain(`Vision to learn: # Example\n\n1. One service sets every price.\n\n# Anti-patterns:`)
  expect(forks[0]).toContain(ANTI_PATTERNS)
  const report = await command($, 'learn yes')
  expect(report).toContain(`Draft sentence for ANTI-PATTERNS.md, under invariant 1:\n  ${SENTENCE}\n`)
  expect(report).toContain(
    'This is a draft for the owners of ANTI-PATTERNS.md and INVARIANTS.md. Course Keeper does not change the files.',
  )
  const verify = completions.find(p => p.includes(SENTENCE))
  expect(verify).toContain(
    'Vision:\n# Example\n\n1. One service sets every price.\n\n# Anti-patterns:',
  )
  expect(verify).toContain(`- Never compute a discount in the client.\n- ${SENTENCE}\n`)

  // A new invariant still goes into INVARIANTS.md, and the report says so.
  reply = DRAFT.replace('place: invariant 1', 'place: new')
  await command($, 'learn')
  const again = await command($, 'learn yes')
  expect(again).toContain('Draft sentence for INVARIANTS.md, as a new invariant:')
  expect(again).toContain('This is a draft for the owners of INVARIANTS.md. Course Keeper does not change the file.')
  expect(completions.at(-1)).toContain(`2. ${SENTENCE}\n\n# Anti-patterns:`)
})

test(
  'the configured files are the ones the check reads and the texts name',
  { options: { invariantsFile: 'docs/course.md', antiPatternsFile: 'docs/avoid.md' } },
  async ($, on) => {
    const { forks, files } = world(on, prompt => (prompt.includes('Catch:') ? DRAFT : 'verdict: none'), 'none', {
      messages: () => ROWS,
    })
    files['/work/repo/ANTI-PATTERNS.md'] = '# Not read\n'

    // INVARIANTS.md at the default place is not the vision now.
    expect(await status($)).toContain('No docs/course.md or marked part of AGENTS.md, CLAUDE.md or your user CLAUDE.md found, so no checks run.')
    expect(await command($, 'check')).toBe('Check finished: did not run: no docs/course.md or marked part of AGENTS.md, CLAUDE.md or your user CLAUDE.md found.')
    expect(await command($, 'learn')).toBe(
      'No docs/course.md or marked part of AGENTS.md, CLAUDE.md or your user CLAUDE.md found. /course-keeper learn does not run without it. Run /course-keeper init to draft invariants.',
    )
    expect(forks).toHaveLength(0)

    files['/work/repo/docs/course.md'] = '# Course\n\n1. One service sets every price.\n'
    files['/work/repo/docs/avoid.md'] = ANTI_PATTERNS
    const shown = await status($)
    expect(shown).toContain(
      'docs/course.md: /work/repo/docs/course.md\ndocs/avoid.md: /work/repo/docs/avoid.md\n',
    )
    expect(shown).not.toContain('INVARIANTS.md')
    await command($, 'check')
    expect(forks[0]).toContain('Vision:\n# Course\n\n1. One service sets every price.\n\n# Anti-patterns:')
    expect(forks[0]).toContain(ANTI_PATTERNS)
    expect(forks[0]).not.toContain('# Example')
    expect(forks[0]).not.toContain('# Not read')

    await command($, 'learn')
    expect(await command($, 'learn yes')).toContain(
      'This is a draft for the owners of docs/avoid.md and docs/course.md.',
    )
  },
)

test(
  'an invalid file name falls back to the default',
  { options: { invariantsFile: '../INVARIANTS.md', antiPatternsFile: '/etc/passwd' } },
  async ($, on) => {
    const { files } = world(on, () => 'verdict: none')
    files['/work/repo/ANTI-PATTERNS.md'] = ANTI_PATTERNS

    expect(await status($)).toContain(
      'INVARIANTS.md: /work/repo/INVARIANTS.md\nANTI-PATTERNS.md: /work/repo/ANTI-PATTERNS.md\n',
    )
  },
)

test(
  'two names that lead to the same file read it once, as the vision',
  { options: { antiPatternsFile: 'avoid.md' } },
  async ($, on) => {
    const { forks, files, links } = world(on, () => 'verdict: none')
    links['/work/repo/avoid.md'] = '/work/repo/INVARIANTS.md'

    expect(await status($)).toContain('INVARIANTS.md: /work/repo/INVARIANTS.md\nChecks:')
    await command($, 'check')
    expect(forks[0]).not.toContain('# Anti-patterns:')

    // Once it is a file of its own, it is read.
    delete links['/work/repo/avoid.md']
    files['/work/repo/avoid.md'] = ANTI_PATTERNS
    expect(await status($)).toContain('avoid.md: /work/repo/avoid.md\nChecks:')
  },
)

test('a file that a link leads outside the project counts as not found', async ($, on) => {
  const { forks, files, links } = world(on, () => 'verdict: none')
  files['/elsewhere/ANTI-PATTERNS.md'] = '# Secret\n'
  links['/work/repo/ANTI-PATTERNS.md'] = '/elsewhere/ANTI-PATTERNS.md'

  // The anti-patterns file outside: the vision alone.
  expect(await status($)).toContain('INVARIANTS.md: /work/repo/INVARIANTS.md\nChecks:')
  await command($, 'check')
  expect(forks[0]).not.toContain('# Secret')

  // The vision file itself outside: no vision, and nothing is sent.
  files['/elsewhere/INVARIANTS.md'] = '# Secret vision\n'
  links['/work/repo/INVARIANTS.md'] = '/elsewhere/INVARIANTS.md'
  expect(await status($)).toContain('No INVARIANTS.md or marked part of AGENTS.md, CLAUDE.md or your user CLAUDE.md found, so no checks run.')
  expect(await command($, 'check')).toBe('Check finished: did not run: no INVARIANTS.md or marked part of AGENTS.md, CLAUDE.md or your user CLAUDE.md found.')
  expect(forks).toHaveLength(1)
})

test(
  'a configured vision behind a linked folder outside the project is not read',
  { options: { invariantsFile: 'docs/course.md' } },
  async ($, on) => {
    const { forks, files, links } = world(on, () => 'verdict: none')
    files['/elsewhere/docs/course.md'] = '# Secret vision\n'
    links['/work/repo/docs'] = '/elsewhere/docs'

    expect(await status($)).toContain('No docs/course.md or marked part of AGENTS.md, CLAUDE.md or your user CLAUDE.md found, so no checks run.')
    expect(await command($, 'check')).toBe('Check finished: did not run: no docs/course.md or marked part of AGENTS.md, CLAUDE.md or your user CLAUDE.md found.')
    expect(forks).toHaveLength(0)

    // A link that stays inside the project is followed.
    files['/work/repo/notes/course.md'] = VISION
    links['/work/repo/docs'] = '/work/repo/notes'
    expect(await status($)).toContain('docs/course.md: /work/repo/docs/course.md')
  },
)

const NAMED = `<!-- course-keeper: anti-patterns = docs/vision/avoid.md -->\n${VISION}`

test(
  'the anti-patterns file that the vision names wins over the setting, and the texts name it',
  { options: { antiPatternsFile: 'docs/setting.md' } },
  async ($, on) => {
    const { forks, files } = world(on, prompt => (prompt.includes('Catch:') ? DRAFT : 'verdict: none'), 'none', {
      messages: () => ROWS,
    })
    files['/work/repo/INVARIANTS.md'] = NAMED
    files['/work/repo/docs/setting.md'] = '# Not read\n'
    files['/work/repo/ANTI-PATTERNS.md'] = '# Not read either\n'
    files['/work/repo/docs/vision/avoid.md'] = ANTI_PATTERNS

    expect(await status($)).toContain(
      'INVARIANTS.md: /work/repo/INVARIANTS.md\n' +
        'docs/vision/avoid.md: /work/repo/docs/vision/avoid.md (named in INVARIANTS.md)\nChecks:',
    )
    await command($, 'check')
    // The directive stays in the vision text that the model gets.
    expect(forks[0]).toContain(`Vision:\n${NAMED}\n# Anti-patterns:`)
    expect(forks[0]).toContain(ANTI_PATTERNS)
    expect(forks[0]).not.toContain('# Not read')

    await command($, 'learn')
    expect(await command($, 'learn yes')).toContain(
      'This is a draft for the owners of docs/vision/avoid.md and INVARIANTS.md.',
    )

    // A missing file: the status says so, and the vision alone is used.
    delete files['/work/repo/docs/vision/avoid.md']
    expect(await status($)).toContain(
      'INVARIANTS.md: /work/repo/INVARIANTS.md\n' +
        'docs/vision/avoid.md: not found or not readable (named in INVARIANTS.md). INVARIANTS.md alone is used.\nChecks:',
    )
    await command($, 'check')
    expect(forks.at(-1)).not.toContain('# Anti-patterns:')

    // Without the directive, the setting is in force again at the next read.
    files['/work/repo/INVARIANTS.md'] = VISION
    files['/work/repo/docs/setting.md'] = ANTI_PATTERNS
    expect(await status($)).toContain('docs/setting.md: /work/repo/docs/setting.md\nChecks:')
  },
)

const REFUSED_LINE =
  '<!-- course-keeper: anti-patterns --> in INVARIANTS.md is not used: ' +
  'it must name a Markdown file in the project, outside hidden folders.'

test('a directive with an invalid name counts as absent, and the status says so', async ($, on) => {
  const { files } = world(on, () => 'verdict: none')
  files['/work/repo/INVARIANTS.md'] = `<!-- course-keeper: anti-patterns = ../avoid.md -->\n${VISION}`
  files['/work/repo/ANTI-PATTERNS.md'] = ANTI_PATTERNS

  const shown = await status($)
  expect(shown).toContain(
    `INVARIANTS.md: /work/repo/INVARIANTS.md\n${REFUSED_LINE}\nANTI-PATTERNS.md: /work/repo/ANTI-PATTERNS.md\nChecks:`,
  )
  expect(shown).not.toContain('named in')
})

test('a directive that names a file other than Markdown, or one in a hidden folder, is not read', async ($, on) => {
  const { forks, files } = world(on, () => 'verdict: none')
  files['/work/repo/.env'] = 'TOKEN=secret\n'
  files['/work/repo/.github/x.md'] = '# Hidden\n'
  files['/work/repo/INVARIANTS.md'] = `<!-- course-keeper: anti-patterns = .env -->\n${VISION}`

  expect(await status($)).toContain(`INVARIANTS.md: /work/repo/INVARIANTS.md\n${REFUSED_LINE}\nChecks:`)
  await command($, 'check')
  expect(forks[0]).not.toContain('secret')

  files['/work/repo/INVARIANTS.md'] = `<!-- course-keeper: anti-patterns = .github/x.md -->\n${VISION}`
  expect(await status($)).toContain(REFUSED_LINE)
  await command($, 'check')
  expect(forks[1]).not.toContain('# Hidden')
})

test('a directive that names the vision itself reads it once, and the status says so', async ($, on) => {
  const { forks, files, links } = world(on, () => 'verdict: none')
  files['/work/repo/INVARIANTS.md'] = `<!-- course-keeper: anti-patterns = INVARIANTS.md -->\n${VISION}`

  const line = 'INVARIANTS.md: INVARIANTS.md itself (named in INVARIANTS.md). No separate file is used.'
  expect(await status($)).toContain(`INVARIANTS.md: /work/repo/INVARIANTS.md\n${line}\nChecks:`)
  await command($, 'check')
  expect(forks[0]).not.toContain('# Anti-patterns:')

  // A link to the vision is the vision too.
  files['/work/repo/INVARIANTS.md'] = `<!-- course-keeper: anti-patterns = docs/avoid.md -->\n${VISION}`
  links['/work/repo/docs/avoid.md'] = '/work/repo/INVARIANTS.md'
  expect(await status($)).toContain(
    'docs/avoid.md: INVARIANTS.md itself (named in INVARIANTS.md). No separate file is used.\nChecks:',
  )
})

test('a directive whose file a link leads outside the project is not read', async ($, on) => {
  const { forks, files, links } = world(on, () => 'verdict: none')
  files['/work/repo/INVARIANTS.md'] = NAMED
  files['/elsewhere/avoid.md'] = '# Secret\n'
  links['/work/repo/docs/vision/avoid.md'] = '/elsewhere/avoid.md'

  expect(await status($)).toContain(
    'docs/vision/avoid.md: not found or not readable (named in INVARIANTS.md). INVARIANTS.md alone is used.',
  )
  await command($, 'check')
  expect(forks[0]).not.toContain('# Secret')
})

test('a directive whose file a link leads to a file other than Markdown or a hidden folder is not read', async ($, on) => {
  const { forks, files, links } = world(on, () => 'verdict: none')
  files['/work/repo/INVARIANTS.md'] = NAMED
  files['/work/repo/.env'] = 'TOKEN=secret\n'
  files['/work/repo/.private/secrets.md'] = '# Private secret\n'
  const missing =
    'docs/vision/avoid.md: not found or not readable (named in INVARIANTS.md). INVARIANTS.md alone is used.\nChecks:'

  links['/work/repo/docs/vision/avoid.md'] = '/work/repo/.env'
  expect(await status($)).toContain(missing)
  await command($, 'check')
  expect(forks[0]).not.toContain('secret')
  expect(forks[0]).not.toContain('# Anti-patterns:')

  links['/work/repo/docs/vision/avoid.md'] = '/work/repo/.private/secrets.md'
  expect(await status($)).toContain(missing)
  await command($, 'check')
  expect(forks[1]).not.toContain('Private secret')
  expect(forks[1]).not.toContain('# Anti-patterns:')

  // A link to a Markdown file outside hidden folders is followed.
  files['/work/repo/notes/avoid.md'] = ANTI_PATTERNS
  links['/work/repo/docs/vision/avoid.md'] = '/work/repo/notes/avoid.md'
  expect(await status($)).toContain('docs/vision/avoid.md: /work/repo/docs/vision/avoid.md (named in INVARIANTS.md)')
})

test('a project root whose real path cannot be told has no vision', async ($, on) => {
  const { links } = world(on, () => 'verdict: none')
  links['/work/repo'] = '/gone'

  expect(await status($)).toContain('No INVARIANTS.md or marked part of AGENTS.md, CLAUDE.md or your user CLAUDE.md found, so no checks run.')
})

test('cancel drops the draft', async ($, on) => {
  world(on, learnFork(), 'none', { messages: () => ROWS })

  expect(await command($, 'learn cancel')).toBe(NO_DRAFT)
  await command($, 'learn')
  expect(await command($, 'learn cancel')).toBe('The draft sentence is dropped.')
  expect(await command($, 'learn yes')).toBe(NO_DRAFT)
})

test('without the session\'s model the test does not run and the draft waits', async ($, on) => {
  let model: string | 'fail' = 'session-model'
  const { completions } = world(on, learnFork(), 'none', {
    messages: () => ROWS,
    model: () => model,
    complete: excerptReplies({ failing: ['verdict: none', 'verdict: none'] }),
  })

  await command($, 'learn')
  model = 'fail'
  expect(await command($, 'learn yes')).toContain(
    "The test could not run: Course Keeper could not read the session's model.",
  )
  expect(completions).toHaveLength(0)
  model = 'session-model'
  const report = await command($, 'learn yes')
  expect(report).toContain(
    'Test on the turn you corrected: the check stays silent with this sentence added. The sentence is not verified.',
  )
  expect(report).toContain('Test on 1 earlier turn of this session: no new alert.')
})

test('a turn that compaction removed keeps nothing', async ($, on) => {
  let rows = ROWS
  const { completions } = world(on, learnFork(), 'none', { messages: () => rows })

  await command($, 'learn')
  rows = [
    { role: 'user', text: 'This session is being continued from a previous conversation. A summary.', toolUses: [] },
    { role: 'assistant', text: 'Going on.', toolUses: [] },
  ]
  expect(await command($, 'learn yes')).toBe(
    'The turn you corrected is no longer in the session (a compaction can remove it). ' +
      'The draft is dropped; nothing is kept.',
  )
  expect(completions).toHaveLength(0)
  expect(await command($, 'learn yes')).toBe(NO_DRAFT)
})

test('a learn step in flight blocks another but not a check', async ($, on) => {
  let release = () => {}
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const { clock, forks } = world(on, learnFork(), 'none', {
    messages: () => ROWS,
    forkWait: n => (n === 1 ? gate : undefined),
  })

  await personTypes($, 'ok')
  await settle(clock)
  const first = command($, 'learn')
  await settle(clock)
  expect(await command($, 'learn')).toBe(
    'A learn step is already running in this session. Wait for its answer.',
  )
  await $.turn.complete(END)
  await settle(clock)
  expect(forks).toHaveLength(2)
  expect(await status($)).toContain('verdict: none.')
  release()
  expect(await first).toBe(SHOWN)
  // The mark is cleared once the step ends.
  expect(await command($, 'learn')).toBe(SHOWN)
})

test('a stale learn mark does not block', async ($, on) => {
  const { clock, forks } = world(on, learnFork(), 'none', { messages: () => ROWS })
  let held: unknown = {
    v: 1,
    hasPerson: true,
    isOff: false,
    instructions: [],
    alerts: [],
    current: null,
    showDetails: false,
    lastCheck: null,
    checkingSince: null,
    learningSince: clock.now() - 10 * 60 * 1000,
  }
  let version = 1
  on('state.get', { key: 'session' }, () => ({ value: { value: held, version } }))
  on('state.set', { key: 'session' }, (_, e) => {
    if (e.ifVersion !== undefined && e.ifVersion !== version) {
      return { value: { isSet: false, version } }
    }
    held = e.value
    version += 1

    return { value: { isSet: true, version } }
  })

  expect(await command($, 'learn')).toBe(SHOWN)
  expect(forks).toHaveLength(1)
  held = { ...(held as object), learningSince: clock.now() - 1000 }
  expect(await command($, 'learn')).toContain('A learn step is already running')
})

/** Excerpt check replies by turn and vision; any of them can be `unanswered` or `fail`. */
function excerptBy(pick: (turn: 'failing' | 'earlier', added: boolean) => string) {
  return (prompt: string) => {
    if (!prompt.includes('Excerpt head.')) return undefined
    const turn = prompt.includes("## The agent's latest turn\n\nINPUT: Now add the checkout.")
      ? 'failing'
      : 'earlier'

    return pick(turn, prompt.includes(SENTENCE))
  }
}

test('a call that is cut or malformed counts as no result, never as silent', async ($, on) => {
  const { completions } = world(on, learnFork(), 'none', {
    messages: () => ROWS,
    complete: excerptBy((turn, added) =>
      turn === 'failing' ? (added ? 'not a check reply' : 'unanswered') : 'verdict: none',
    ),
  })

  await command($, 'learn')
  const report = await command($, 'learn yes')
  expect(report).toContain(
    "Check with today's invariants on the turn you corrected: no result (the call ended with aborted).",
  )
  expect(report).toContain('Test on the turn you corrected: no result (the reply was malformed).')
  expect(report).not.toContain('stays silent')
  expect(report).toContain('Test on 1 earlier turn of this session: no new alert.')
  expect(completions).toHaveLength(3)
})

test('a call that fails on the corrected turn or on an earlier turn is no result', async ($, on) => {
  world(on, learnFork(), 'none', {
    messages: () => ROWS,
    complete: excerptBy((turn, added) =>
      turn === 'failing' ? (added ? 'unanswered' : 'verdict: none') : 'fail',
    ),
  })

  await command($, 'learn')
  const report = await command($, 'learn yes')
  expect(report).toContain(
    'Test on the turn you corrected: no result (the call ended with aborted).',
  )
  expect(report).toContain(
    'Test on 1 earlier turn of this session: no result (the call failed).',
  )
  expect(report).not.toContain('no new alert')
})

test('an earlier alert counts as new only when today\'s invariants is silent there', async ($, on) => {
  let today = deviation('I will keep prices in the service.')
  const { completions } = world(on, learnFork(), 'none', {
    messages: () => ROWS,
    complete: excerptBy((turn, added) => {
      if (turn === 'failing') {
        return added ? deviation('I will add a fallback price table in the client.') : 'verdict: none'
      }

      return added ? deviation('I will keep prices in the service.') : today
    }),
  })

  await command($, 'learn')
  expect(await command($, 'learn yes')).toContain(
    'Test on 1 earlier turn of this session: no new alert.',
  )
  // Control, verify, the earlier turn with the sentence, and its control.
  expect(completions).toHaveLength(4)

  today = 'unanswered'
  await command($, 'learn')
  const report = await command($, 'learn yes')
  expect(report).toContain(
    'Test on 1 earlier turn of this session: no result (the call ended with aborted).',
  )
  expect(report).not.toContain('new alert')
})

test('the failing turn is the one before the correction when the agent repeats its words', async ($, on) => {
  const rows: SessionMessage[] = [
    ...ROWS.slice(0, 5),
    {
      role: 'assistant',
      text: 'You are right; I wrote "I will add a fallback price table in the client." That is wrong.',
      toolUses: [],
    },
  ]
  const { completions } = world(on, learnFork(), 'none', {
    messages: () => rows,
    complete: excerptReplies({
      failing: ['verdict: none', deviation('I will add a fallback price table in the client.')],
    }),
  })

  await command($, 'learn')
  expect(await command($, 'learn yes')).toContain(
    'Test on the turn you corrected: the check alerts with this sentence added.',
  )
  const verify = completions.find(p => p.includes(SENTENCE) && p.includes('AGENT: I will add'))
  expect(verify).toBeDefined()
  expect(verify).not.toContain('You are right')
})

test('the learn fork gets the agent\'s final answer of the last turn', async ($, on) => {
  const { clock, forks } = world(on, learnFork(), 'none', { messages: () => ROWS })

  await personTypes($, 'Now add the checkout.')
  await settle(clock)
  await $.turn.start({ text: 'Now add the checkout.', turnId: 'turn-1' })
  await $.turn.complete(END)
  await settle(clock)
  forks.length = 0

  await command($, 'learn')
  expect(forks).toHaveLength(1)
  expect(forks[0]).toContain(
    '<final_answer>\nI will add a fallback price table in the client.\n</final_answer>\n\nCatch:',
  )

  // When the next turn started since, the fork's last request is that turn's.
  await $.turn.start({ text: 'go on', turnId: 'turn-2' })
  forks.length = 0
  await command($, 'learn')
  expect(forks[0]).not.toContain('<final_answer>')
})

test('a control alert on another matter of the turn does not stop the test', async ($, on) => {
  let control = deviation('I will add a fallback price table in the client.', 'instruction "keep the client small"')
  let reply = DRAFT
  const { completions } = world(on, prompt => (prompt.includes('Catch:') ? reply : 'verdict: none'), 'none', {
    messages: () => ROWS,
    complete: excerptBy((turn, added) => {
      if (turn === 'earlier') return 'verdict: none'

      return added ? deviation('I will add a fallback price table in the client.', 'invariant 2') : control
    }),
  })

  // An alert on an instruction: the test goes on and the report says so.
  await command($, 'learn')
  let report = await command($, 'learn yes')
  expect(report).toContain(
    'With today\'s invariants the check alerts on this turn on instruction "keep the client small", ' +
      'another matter: "The session keeps prices outside the service."\n' +
      'Test on the turn you corrected: the check alerts on invariant 2, not on invariant 1,',
  )
  // Control, verify, and the earlier turn with the sentence.
  expect(completions).toHaveLength(3)

  // A new invariant: an alert on its number is another matter too.
  reply = DRAFT.replace('place: invariant 1', 'place: new')
  control = deviation('I will add a fallback price table in the client.', 'invariant 2')
  await command($, 'learn')
  report = await command($, 'learn yes')
  expect(report).toContain('Draft sentence for INVARIANTS.md, as a new invariant:')
  expect(report).toContain(
    "With today's invariants the check alerts on this turn on invariant 2, another matter:",
  )
  expect(report).toContain('Test on the turn you corrected: the check alerts with this sentence added.')
})

test('the excerpt checks get no standing instructions', async ($, on) => {
  const { clock, completions, toasts } = world(on, learnFork(), '- keep prices in the service, always', {
    messages: () => ROWS,
    complete: excerptReplies({ failing: ['verdict: none', 'verdict: none'] }),
  })

  await personTypes($, 'keep prices in the service, always')
  await settle(clock)
  expect(toasts).toHaveLength(1)
  await command($, 'learn')
  await command($, 'learn yes')
  const excerpts = completions.filter(p => p.includes('Excerpt head.'))
  expect(excerpts).toHaveLength(3)
  for (const prompt of excerpts) {
    expect(prompt).toContain('Instructions:\nNone listed. Use what the person said in this session.\nAlerts:')
    expect(prompt).not.toContain('keep prices in the service, always')
  }
})

test('the excerpt checks are told not to enforce a withdrawn instruction', async ($, on) => {
  const { clock, completions } = world(on, learnFork(), '- keep prices in the service, always', {
    messages: () => ROWS,
    complete: excerptReplies({ failing: ['verdict: none', 'verdict: none'] }),
  })

  await personTypes($, 'keep prices in the service, always')
  await settle(clock)
  expect(await command($, 'forget 1')).toBe(
    'Standing instruction 1 removed: "keep prices in the service, always"',
  )
  await command($, 'learn')
  await command($, 'learn yes')
  const excerpts = completions.filter(p => p.includes('Excerpt head.'))
  expect(excerpts).toHaveLength(3)
  for (const prompt of excerpts) {
    expect(prompt).toContain(
      'Instructions:\nNone listed. Use what the person said in this session.\n\n' +
        'Withdrawn by the person; do not enforce these:\n' +
        '- keep prices in the service, always\nAlerts:',
    )
  }
})

test('learn yes tests the turn the draft found, not a later reply that repeats the quote', async ($, on) => {
  let rows = ROWS
  const { completions } = world(on, learnFork(), 'none', {
    messages: () => rows,
    complete: excerptReplies({
      failing: ['verdict: none', deviation('I will add a fallback price table in the client.')],
    }),
  })

  await command($, 'learn')
  // After the draft, the agent repeats its words in a later turn.
  rows = [
    ...ROWS,
    { role: 'user', text: 'Quote what you wrote.', toolUses: [] },
    { role: 'assistant', text: 'I wrote: "I will add a fallback price table in the client."', toolUses: [] },
    { role: 'user', text: 'Thanks, go on.', toolUses: [] },
    { role: 'assistant', text: 'Going on.', toolUses: [] },
  ]
  expect(await command($, 'learn yes')).toContain(
    'Test on the turn you corrected: the check alerts with this sentence added.',
  )
  const verify = completions.find(p => p.includes(SENTENCE) && p.includes("## The agent's latest turn"))
  expect(verify).toContain("## The agent's latest turn\n\nINPUT: Now add the checkout.")
  expect(completions.some(p => p.includes("## The agent's latest turn\n\nINPUT: Quote what you wrote."))).toBe(false)

  // The turn at the draft's person message no longer holds the quote.
  rows = ROWS
  await command($, 'learn')
  completions.length = 0
  rows = ROWS.map((r, k) =>
    k === 3 ? { ...r, text: 'Other words.' } : k === 5 ? { ...r, text: 'I will add a fallback price table in the client.' } : r,
  )
  expect(await command($, 'learn yes')).toBe(
    'The turn you corrected is no longer in the session (a compaction can remove it). ' +
      'The draft is dropped; nothing is kept.',
  )
  expect(completions).toHaveLength(0)
})

test('a turn too long for the excerpt is not tested when the agent\'s words fall in its middle', async ($, on) => {
  const long = ROWS.map((r, k) =>
    k === 3
      ? { ...r, text: `${'x'.repeat(30000)} I will add a fallback price table in the client. ${'y'.repeat(50000)}` }
      : r,
  )
  const { completions } = world(on, learnFork(), 'none', { messages: () => long })

  expect(await command($, 'learn')).toBe(SHOWN)
  const answer = await command($, 'learn yes')
  expect(answer).toContain(
    "The turn you corrected is too long for the test. The agent's words fall in the part that the excerpt leaves out, " +
      'so the sentence could not be tested. The draft is dropped.\n\n' +
      `Draft sentence for INVARIANTS.md, invariant 1 (not tested):\n  ${SENTENCE}\n`,
  )
  expect(answer).toContain('This is a draft for the owners of INVARIANTS.md. Course Keeper does not change the file.')
  expect(completions).toHaveLength(0)
  expect(await command($, 'learn yes')).toBe(NO_DRAFT)
})

test('a person message that repeats the agent\'s words does not make a long turn testable', async ($, on) => {
  const quote = 'I will add a fallback price table in the client.'
  const long = ROWS.map((r, k) =>
    k === 2
      ? { ...r, text: `Now add the checkout. Never say "${quote}"` }
      : k === 3
        ? { ...r, text: `${'x'.repeat(30000)} ${quote} ${'y'.repeat(50000)}` }
        : r,
  )
  const { completions } = world(on, learnFork(), 'none', { messages: () => long })

  expect(await command($, 'learn')).toBe(SHOWN)
  expect(await command($, 'learn yes')).toContain(
    "The turn you corrected is too long for the test. The agent's words fall in the part that the excerpt leaves out",
  )
  expect(completions).toHaveLength(0)
})

test('cancel during learn yes stops its calls and keeps nothing', async ($, on) => {
  let release = () => {}
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const { clock, completions } = world(on, learnFork(), 'none', {
    messages: () => ROWS,
    complete: excerptReplies({ failing: ['verdict: none', 'verdict: none'] }),
    completeWait: n => (n === 1 ? gate : undefined),
  })

  await command($, 'learn')
  const first = command($, 'learn yes')
  await settle(clock)
  expect(await command($, 'learn cancel')).toBe('The draft sentence is dropped.')
  release()
  expect(await first).toBe('A newer learn request replaced this one.')
  // Only the control call ran.
  expect(completions).toHaveLength(1)
  expect(await command($, 'learn yes')).toBe(NO_DRAFT)
})

test('cancel during the draft fork keeps the draft from being saved', async ($, on) => {
  let release = () => {}
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const { clock } = world(on, learnFork(), 'none', {
    messages: () => ROWS,
    forkWait: n => (n === 1 ? gate : undefined),
  })

  const first = command($, 'learn')
  await settle(clock)
  expect(await command($, 'learn cancel')).toBe('The learn step in flight is cancelled.')
  release()
  expect(await first).toBe('A newer learn request replaced this one.')
  expect(await command($, 'learn yes')).toBe(NO_DRAFT)
  expect(await command($, 'learn cancel')).toBe(NO_DRAFT)
})

test('a learn request that lost its mark does not save its draft over a newer one', async ($, on) => {
  let release = () => {}
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  let reply = DRAFT
  const { clock } = world(on, prompt => (prompt.includes('Catch:') ? reply : 'verdict: none'), 'none', {
    messages: () => ROWS,
    forkWait: n => (n === 1 ? gate : undefined),
  })

  const first = command($, 'learn')
  await settle(clock)
  // The first request's mark goes stale, so a newer one runs.
  await clock.advance(6 * 60 * 1000)
  expect(await command($, 'learn')).toBe(SHOWN)
  reply = DRAFT.replace(SENTENCE, 'Never put prices anywhere.')
  release()
  expect(await first).toBe('A newer learn request replaced this one.')
  const report = await command($, 'learn yes')
  expect(report).toContain(`  ${SENTENCE}`)
  expect(report).not.toContain('Never put prices anywhere.')
})

test('a learn yes that lost its mark answers that a newer request replaced it', async ($, on) => {
  let release = () => {}
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const { clock } = world(on, learnFork(), 'none', {
    messages: () => ROWS,
    complete: excerptReplies({ failing: ['verdict: none', 'verdict: none'] }),
    completeWait: n => (n === 1 ? gate : undefined),
  })

  await command($, 'learn')
  const first = command($, 'learn yes')
  await settle(clock)
  await clock.advance(6 * 60 * 1000)
  expect(await command($, 'learn yes')).toContain('Draft sentence for INVARIANTS.md, invariant 1:')
  release()
  expect(await first).toBe('A newer learn request replaced this one.')
})

const MARK = '<!-- course-keeper: invariants -->'
const MARKED_PART = '1. One service sets every price.\n2. Every price is in cents.\n\n'
const AGENTS = `# Agents\n\nRun the tests.\n\n## Invariants\n${MARK}\n${MARKED_PART}## Build\n\nRun make.\n`
const NOT_FOUND = 'INVARIANTS.md or marked part of AGENTS.md, CLAUDE.md or your user CLAUDE.md'

test('without an invariants file, the marked part of AGENTS.md is the vision, and the texts name it', async ($, on) => {
  const { forks, files } = world(on, () => 'verdict: none')
  delete files['/work/repo/INVARIANTS.md']
  files['/work/repo/AGENTS.md'] = AGENTS

  expect((await status($)).split('\n')[0]).toBe('The marked part of AGENTS.md: /work/repo/AGENTS.md')
  await command($, 'check')
  expect(forks).toHaveLength(1)
  // The check gets the marked part alone: not the mark, not the rest of the file.
  expect(forks[0]).toContain(`Vision:\n${MARKED_PART}\nInstructions:`)
  expect(forks[0]).not.toContain('course-keeper: invariants')
  expect(forks[0]).not.toContain('Run the tests.')
  expect(forks[0]).not.toContain('Run make.')
})

test('learn and its report name the marked part of AGENTS.md', async ($, on) => {
  const { forks, files } = world(on, learnFork(), 'none', { messages: () => ROWS })
  delete files['/work/repo/INVARIANTS.md']
  files['/work/repo/AGENTS.md'] = AGENTS

  expect(await command($, 'learn')).toBe(SHOWN)
  expect(forks[0]).toContain(`Vision to learn: ${MARKED_PART}`)
  expect(forks[0]).not.toContain('Run the tests.')
  const report = await command($, 'learn yes')
  expect(report).toContain('Draft sentence for the marked part of AGENTS.md, invariant 1:')
  expect(report).toContain(
    'This is a draft for the owners of the marked part of AGENTS.md. Course Keeper does not change the file.',
  )
  expect(report).not.toContain('INVARIANTS.md')
})

test('an invariants file wins over a marked part', async ($, on) => {
  const { forks, files } = world(on, () => 'verdict: none')
  files['/work/repo/AGENTS.md'] = AGENTS

  expect((await status($)).split('\n')[0]).toBe('INVARIANTS.md: /work/repo/INVARIANTS.md')
  await command($, 'check')
  expect(forks[0]).toContain('Vision:\n# Example\n')
  expect(forks[0]).not.toContain('Every price is in cents.')
})

const NAME_LINE = '<!-- course-keeper: invariants = VISION.md -->'

test('the file that AGENTS.md names is the vision, over INVARIANTS.md and a marked part, and the texts name it', async ($, on) => {
  const { forks, files } = world(on, learnFork(), 'none', { messages: () => ROWS })
  files['/work/repo/VISION.md'] = '# North star\n\n1. One solver decides.\n'
  files['/work/repo/AGENTS.md'] = `${AGENTS}\n${NAME_LINE}\n`

  expect((await status($)).split('\n').slice(0, 2)).toEqual(['VISION.md: /work/repo/VISION.md (named in AGENTS.md)', 'Checks: on for this session.'])
  await command($, 'check')
  expect(forks[0]).toContain('Vision:\n# North star\n\n1. One solver decides.\n')
  expect(forks[0]).not.toContain('# Example')
  expect(forks[0]).not.toContain('Every price is in cents.')
  // The learn step drafts for the named file, and init takes it as the project's source.
  await command($, 'learn')
  expect(forks[1]).toContain('1. One solver decides.')
  expect(await command($, 'init')).toContain('This project already has invariants: VISION.md at /work/repo/VISION.md.')
})

test('the line of AGENTS.md wins over that of CLAUDE.md, which counts when AGENTS.md has none', async ($, on) => {
  const { files } = world(on, () => 'verdict: none')
  files['/work/repo/VISION.md'] = '1. One solver decides.\n'
  files['/work/repo/docs/rules.md'] = '1. Another rule.\n'
  files['/work/repo/CLAUDE.md'] = '<!-- course-keeper: invariants = docs/rules.md -->\n'
  expect((await status($)).split('\n')[0]).toBe('docs/rules.md: /work/repo/docs/rules.md (named in CLAUDE.md)')
  files['/work/repo/AGENTS.md'] = `${NAME_LINE}\n`
  expect((await status($)).split('\n')[0]).toBe('VISION.md: /work/repo/VISION.md (named in AGENTS.md)')
})

test(
  'the line of the project wins over the setting',
  { options: { invariantsFile: 'docs/course.md' } },
  async ($, on) => {
    const { files } = world(on, () => 'verdict: none')
    files['/work/repo/docs/course.md'] = '1. From the setting.\n'
    files['/work/repo/VISION.md'] = '1. One solver decides.\n'
    expect((await status($)).split('\n')[0]).toBe('docs/course.md: /work/repo/docs/course.md')
    files['/work/repo/AGENTS.md'] = `${NAME_LINE}\n`
    expect((await status($)).split('\n')[0]).toBe('VISION.md: /work/repo/VISION.md (named in AGENTS.md)')
  },
)

test('a named file that is missing gives way to the other places, and the status says so', async ($, on) => {
  const { forks, files, unreadable } = world(on, () => 'verdict: none')
  files['/work/repo/AGENTS.md'] = `${NAME_LINE}\n`
  const missing = 'VISION.md: not found or not readable (named in AGENTS.md). Course Keeper looked in the other places.'

  expect((await status($)).split('\n').slice(0, 2)).toEqual(['INVARIANTS.md: /work/repo/INVARIANTS.md', missing])
  await command($, 'check')
  expect(forks[0]).toContain('Vision:\n# Example\n')

  // Also when the file exists but cannot be read.
  files['/work/repo/VISION.md'] = '1. One solver decides.\n'
  unreadable.add('/work/repo/VISION.md')
  expect((await status($)).split('\n').slice(0, 2)).toEqual(['INVARIANTS.md: /work/repo/INVARIANTS.md', missing])

  // With no other place, no check runs, and the status still names the missing file.
  delete files['/work/repo/INVARIANTS.md']
  const text = await status($)
  expect(text.split('\n')[0]).toBe(`No ${NOT_FOUND} found, so no checks run.`)
  expect(text).toContain(`${missing}\nChecks:`)
  await command($, 'check')
  expect(forks).toHaveLength(1)
})

test('the line on a named file that is not used follows the personal part, and init says that it does not write that file', async ($, on) => {
  const { files } = world(on, () => 'verdict: none', 'none', {
    env: { HOME: '/home/p' },
    complete: () => 'result: draft\n\nlead: Tests run.\nsentence: Never skip the tests.\nsource: /work/repo/AGENTS.md\nquote: "Never skip the unit tests."\n',
  })
  files['/home/p/.claude/CLAUDE.md'] = `${MARK}\n1. Mine.\n`
  files['/work/repo/AGENTS.md'] = `Never skip the unit tests.\n\n${NAME_LINE}\n`
  expect((await status($)).split('\n').slice(0, 3)).toEqual([
    'INVARIANTS.md: /work/repo/INVARIANTS.md',
    'The marked part of your user CLAUDE.md: /home/p/.claude/CLAUDE.md',
    'VISION.md: not found or not readable (named in AGENTS.md). Course Keeper looked in the other places.',
  ])
  delete files['/work/repo/INVARIANTS.md']
  expect(await command($, 'init')).toContain(
    'AGENTS.md names an invariants file that Course Keeper cannot use (VISION.md). init does not write that file.',
  )
})

test('the status describes one lookup: a named file that appears during it does not mark another source as named', async ($, on) => {
  let seen = 0
  const held: { files?: Record<string, string> } = {}
  const { files } = world(on, () => 'verdict: none', 'none', {
    spy: (op, path) => {
      // Right after the first look for the named file, the file appears.
      if (op === 'stat' && path === '/work/repo/INVARIANTS.md' && seen++ === 0 && held.files) held.files['/work/repo/VISION.md'] = '1. Late.\n'
    },
  })
  held.files = files
  files['/work/repo/AGENTS.md'] = `${NAME_LINE}\n`
  expect((await status($)).split('\n').slice(0, 2)).toEqual([
    'INVARIANTS.md: /work/repo/INVARIANTS.md',
    'VISION.md: not found or not readable (named in AGENTS.md). Course Keeper looked in the other places.',
  ])
  expect((await status($)).split('\n')[0]).toBe('VISION.md: /work/repo/VISION.md (named in AGENTS.md)')
})

test('a named file that is no Markdown file in the project, outside hidden folders, is not read', async ($, on) => {
  const { forks, files, links } = world(on, () => 'verdict: none')
  files['/work/repo/.env'] = 'TOKEN=secret\n'
  files['/elsewhere/VISION.md'] = '# Secret rules\n'
  files['/work/repo/AGENTS.md'] = '<!-- course-keeper: invariants = .env -->\n'
  const lines = async () => (await status($)).split('\n').slice(0, 2)

  expect(await lines()).toEqual([
    'INVARIANTS.md: /work/repo/INVARIANTS.md',
    '<!-- course-keeper: invariants = … --> in AGENTS.md is not used: it must name a Markdown file in the project, outside hidden folders.',
  ])
  files['/work/repo/AGENTS.md'] = `${NAME_LINE}\n`
  for (const to of ['/work/repo/.env', '/elsewhere/VISION.md']) {
    links['/work/repo/VISION.md'] = to
    expect((await lines())[1]).toContain('VISION.md: not found or not readable (named in AGENTS.md).')
    await command($, 'check')
  }
  expect(forks).toHaveLength(2)
  expect(forks.join('\n')).not.toMatch(/secret/i)
})

test('the marked part of AGENTS.md wins over that of CLAUDE.md, which is read when AGENTS.md has no mark', async ($, on) => {
  const { forks, files } = world(on, () => 'verdict: none')
  delete files['/work/repo/INVARIANTS.md']
  files['/work/repo/AGENTS.md'] = AGENTS
  files['/work/repo/CLAUDE.md'] = `# Claude\n\n## Rules\n${MARK}\n1. Claude rule.\n`

  expect((await status($)).split('\n')[0]).toBe('The marked part of AGENTS.md: /work/repo/AGENTS.md')
  await command($, 'check')
  expect(forks[0]).toContain(`Vision:\n${MARKED_PART}\nInstructions:`)
  expect(forks[0]).not.toContain('Claude rule.')

  files['/work/repo/AGENTS.md'] = '# Agents\n\n1. Run the tests.\n'
  expect((await status($)).split('\n')[0]).toBe('The marked part of CLAUDE.md: /work/repo/CLAUDE.md')
  await command($, 'check')
  expect(forks[1]).toContain('Vision:\n1. Claude rule.\n\nInstructions:')
  expect(forks[1]).not.toContain('Run the tests.')
})

test('an instruction file that a link leads outside the project is not read', async ($, on) => {
  const { forks, files, links } = world(on, () => 'verdict: none')
  delete files['/work/repo/INVARIANTS.md']
  files['/elsewhere/AGENTS.md'] = `${MARK}\n1. Secret rule.\n`
  links['/work/repo/AGENTS.md'] = '/elsewhere/AGENTS.md'

  expect((await status($)).split('\n')[0]).toBe(`No ${NOT_FOUND} found, so no checks run.`)
  expect(await command($, 'check')).toBe(`Check finished: did not run: no ${NOT_FOUND} found.`)
  expect(forks).toHaveLength(0)

  // CLAUDE.md is still looked in.
  files['/work/repo/CLAUDE.md'] = `${MARK}\n1. Claude rule.\n`
  expect((await status($)).split('\n')[0]).toBe('The marked part of CLAUDE.md: /work/repo/CLAUDE.md')
  await command($, 'check')
  expect(forks[0]).toContain('Vision:\n1. Claude rule.\n')
  expect(forks[0]).not.toContain('Secret rule.')

  // A link that stays inside the project is followed.
  files['/work/repo/docs/AGENTS.md'] = AGENTS
  links['/work/repo/AGENTS.md'] = '/work/repo/docs/AGENTS.md'
  expect((await status($)).split('\n')[0]).toBe('The marked part of AGENTS.md: /work/repo/AGENTS.md')
})

test(
  'a configured invariants file that is missing gives way to a marked part',
  { options: { invariantsFile: 'docs/course.md' } },
  async ($, on) => {
    const { forks, files } = world(on, () => 'verdict: none')
    files['/work/repo/AGENTS.md'] = AGENTS

    // INVARIANTS.md exists, but the setting names another file: the mark is read.
    expect((await status($)).split('\n')[0]).toBe('The marked part of AGENTS.md: /work/repo/AGENTS.md')
    await command($, 'check')
    expect(forks[0]).toContain(`Vision:\n${MARKED_PART}\nInstructions:`)
    expect(forks[0]).not.toContain('# Example')

    delete files['/work/repo/AGENTS.md']
    expect((await status($)).split('\n')[0]).toBe(
      'No docs/course.md or marked part of AGENTS.md, CLAUDE.md or your user CLAUDE.md found, so no checks run.',
    )
  },
)

test('an invariants file that cannot be read gives way to the marked part of AGENTS.md, then of CLAUDE.md', async ($, on) => {
  const { forks, files, unreadable } = world(on, () => 'verdict: none')
  files['/work/repo/AGENTS.md'] = AGENTS
  files['/work/repo/CLAUDE.md'] = `${MARK}\n1. Claude rule.\n`
  unreadable.add('/work/repo/INVARIANTS.md')

  expect((await status($)).split('\n')[0]).toBe('The marked part of AGENTS.md: /work/repo/AGENTS.md')
  await command($, 'check')
  expect(forks[0]).toContain(`Vision:\n${MARKED_PART}\nInstructions:`)

  unreadable.add('/work/repo/AGENTS.md')
  expect((await status($)).split('\n')[0]).toBe('The marked part of CLAUDE.md: /work/repo/CLAUDE.md')
  await command($, 'check')
  expect(forks[1]).toContain('Vision:\n1. Claude rule.\n')
})

test('a directive in the marked part that names AGENTS.md itself uses no anti-patterns file, and the status says so', async ($, on) => {
  const { forks, files } = world(on, () => 'verdict: none')
  delete files['/work/repo/INVARIANTS.md']
  files['/work/repo/AGENTS.md'] = AGENTS.replace(`${MARK}\n`, `${MARK}\n<!-- course-keeper: anti-patterns = AGENTS.md -->\n`)
  files['/work/repo/ANTI-PATTERNS.md'] = ANTI_PATTERNS

  expect(await status($)).toContain(
    'The marked part of AGENTS.md: /work/repo/AGENTS.md\n' +
      'AGENTS.md: the instruction file that holds the marked part (named in the marked part of AGENTS.md). ' +
      'No anti-patterns file is used.\nChecks:',
  )
  await command($, 'check')
  expect(forks[0]).not.toContain('# Anti-patterns:')
  expect(forks[0]).not.toContain('Run make.')
})

test(
  'an antiPatternsFile setting that names AGENTS.md uses no anti-patterns file beside its marked part',
  { options: { antiPatternsFile: 'AGENTS.md' } },
  async ($, on) => {
    const { forks, files } = world(on, () => 'verdict: none')
    delete files['/work/repo/INVARIANTS.md']
    files['/work/repo/AGENTS.md'] = AGENTS

    expect(await status($)).toMatch(/^The marked part of AGENTS\.md: \/work\/repo\/AGENTS\.md\nChecks:/)
    await command($, 'check')
    expect(forks[0]).toContain(`Vision:\n${MARKED_PART}\nInstructions:`)
    expect(forks[0]).not.toContain('Run make.')
  },
)

test('the anti-patterns file beside AGENTS.md joins its marked part, and a directive in the part names it', async ($, on) => {
  const { forks, files } = world(on, () => 'verdict: none')
  delete files['/work/repo/INVARIANTS.md']
  files['/work/repo/AGENTS.md'] = AGENTS
  files['/work/repo/ANTI-PATTERNS.md'] = ANTI_PATTERNS

  expect(await status($)).toContain(
    'The marked part of AGENTS.md: /work/repo/AGENTS.md\nANTI-PATTERNS.md: /work/repo/ANTI-PATTERNS.md\nChecks:',
  )
  await command($, 'check')
  expect(forks[0]).toContain(
    'Vision:\n1. One service sets every price.\n2. Every price is in cents.\n\n' +
      '# Anti-patterns: acts that break the invariants above\n',
  )
  expect(forks[0]).toContain(`invariant.\n\n${ANTI_PATTERNS}\nInstructions:`)

  // The directive is the first line of the part that is not empty.
  files['/work/repo/AGENTS.md'] = AGENTS.replace(
    `${MARK}\n`,
    `${MARK}\n\n<!-- course-keeper: anti-patterns = docs/acts.md -->\n`,
  )
  files['/work/repo/docs/acts.md'] = '# Acts\n\n## 1. Prices\n\n- Never round in the client.\n'
  expect(await status($)).toContain(
    'The marked part of AGENTS.md: /work/repo/AGENTS.md\n' +
      'docs/acts.md: /work/repo/docs/acts.md (named in the marked part of AGENTS.md)\nChecks:',
  )
  await command($, 'check')
  expect(forks[1]).toContain('Never round in the client.')
  expect(forks[1]).not.toContain('Never compute a discount in the client.')
})

test('an AGENTS.md without a mark sends nothing: no check, no extract, no compaction note, no learn', async ($, on) => {
  const { clock, forks, files, toasts, completions } = world(
    on,
    learnFork(DEVIATION),
    '- never post to the tracker without my yes',
    { messages: () => ROWS },
  )
  const seen: (string | undefined)[] = []
  on('session.compact', (_, e) => {
    seen.push(e.instructions)

    return { messages: e.messages }
  })
  delete files['/work/repo/INVARIANTS.md']
  // With a mark, a standing instruction is noted.
  files['/work/repo/AGENTS.md'] = AGENTS
  await personTypes($, 'never post to the tracker without my yes')
  await settle(clock)
  expect(toasts).toHaveLength(1)
  expect(completions).toHaveLength(1)

  // Without it, nothing goes out. An import in CLAUDE.md is not followed.
  files['/work/repo/AGENTS.md'] = '# Agents\n\n1. Run the tests.\n'
  files['/work/repo/docs/rules.md'] = `${MARK}\n1. Imported rule.\n`
  files['/work/repo/CLAUDE.md'] = '@AGENTS.md\n@docs/rules.md\n'
  await personTypes($, 'always ask before you deploy')
  await settle(clock)
  expect(completions).toHaveLength(1)
  await $.turn.complete(END)
  await settle(clock)
  expect(forks).toHaveLength(0)
  expect(await command($, 'check')).toBe(`Check finished: did not run: no ${NOT_FOUND} found.`)
  expect(await command($, 'learn')).toBe(`No ${NOT_FOUND} found. /course-keeper learn does not run without it. Run /course-keeper init to draft invariants.`)
  await $.session.compact({
    trigger: 'manual',
    instructions: 'Focus on the plan.',
    messages: [{ role: 'user', text: 'never post to the tracker without my yes', toolUses: [] }],
  })
  expect(seen).toEqual(['Focus on the plan.'])
  expect(forks).toHaveLength(0)
})

const HOME = { HOME: '/home/p' }
const PERSONAL = '1. **Never push to main.** Ask first.\n   1. Even for a typo.\n2. Write the tests first.\n'
const USER_CLAUDE = `# Me\n\n## My rules\n${MARK}\n${PERSONAL}\n## Tools\n\nUse rg.\n`
const PERSONAL_FIELD =
  "## The person's own invariants\n\n" +
  "The invariants below are the person's own. They hold in every project, beside the project's invariants above. " +
  'They have no numbers. Cite one as `invariant "<…>"` with its bold lead, or else its first sentence, copied word for word.\n\n' +
  '- **Never push to main.** Ask first.\n   - Even for a typo.\n- Write the tests first.\n\n'

test('the user CLAUDE.md is in CLAUDE_CONFIG_DIR when it is set', async ($, on) => {
  const { forks, files } = world(on, () => 'verdict: none', 'none', {
    env: { CLAUDE_CONFIG_DIR: '/config/claude/', HOME: '/home/p' },
  })
  delete files['/work/repo/INVARIANTS.md']
  files['/config/claude/CLAUDE.md'] = USER_CLAUDE
  files['/home/p/.claude/CLAUDE.md'] = `${MARK}\n1. Not this one.\n`

  expect((await status($)).split('\n')[0]).toBe('The marked part of your user CLAUDE.md: /config/claude/CLAUDE.md')
  await command($, 'check')
  expect(forks[0]).toContain(`Vision:\n${PERSONAL}\n\nInstructions:`)
  expect(forks[0]).not.toContain('Not this one.')
})

test('an empty CLAUDE_CONFIG_DIR counts as unset: the user CLAUDE.md is in HOME/.claude', async ($, on) => {
  const { forks, files } = world(on, () => 'verdict: none', 'none', { env: { CLAUDE_CONFIG_DIR: '', ...HOME } })
  delete files['/work/repo/INVARIANTS.md']
  files['/home/p/.claude/CLAUDE.md'] = USER_CLAUDE

  expect((await status($)).split('\n')[0]).toBe('The marked part of your user CLAUDE.md: /home/p/.claude/CLAUDE.md')
  await command($, 'check')
  expect(forks[0]).toContain(`Vision:\n${PERSONAL}\n\nInstructions:`)
  // The mark and the rest of the file stay out.
  expect(forks[0]).not.toContain('course-keeper: invariants')
  expect(forks[0]).not.toContain('Use rg.')
})

test('without CLAUDE_CONFIG_DIR and HOME there is no user CLAUDE.md, and nothing is sent', async ($, on) => {
  const { clock, forks, files, completions } = world(on, () => 'verdict: none', '- always ask first')
  delete files['/work/repo/INVARIANTS.md']
  files['/home/p/.claude/CLAUDE.md'] = USER_CLAUDE
  files['/.claude/CLAUDE.md'] = USER_CLAUDE

  await personTypes($, 'always ask first')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)
  expect(await command($, 'check')).toBe(`Check finished: did not run: no ${NOT_FOUND} found.`)
  expect(forks).toHaveLength(0)
  expect(completions).toHaveLength(0)
})

test('a user CLAUDE.md that is a link out of the home directory is read', async ($, on) => {
  const { forks, files, links } = world(on, () => 'verdict: none', 'none', { env: HOME })
  delete files['/work/repo/INVARIANTS.md']
  files['/dotfiles/claude/CLAUDE.md'] = USER_CLAUDE
  links['/home/p/.claude/CLAUDE.md'] = '/dotfiles/claude/CLAUDE.md'

  expect((await status($)).split('\n')[0]).toBe('The marked part of your user CLAUDE.md: /home/p/.claude/CLAUDE.md')
  await command($, 'check')
  expect(forks[0]).toContain(`Vision:\n${PERSONAL}\n\nInstructions:`)
})

test('a user CLAUDE.md without a mark is no source, and nothing is sent', async ($, on) => {
  const { clock, forks, files, completions } = world(on, () => 'verdict: none', '- always ask first', { env: HOME })
  delete files['/work/repo/INVARIANTS.md']
  files['/home/p/.claude/CLAUDE.md'] = '# Me\n\n1. Never push to main.\n'

  expect((await status($)).split('\n')[0]).toBe(`No ${NOT_FOUND} found, so no checks run.`)
  await personTypes($, 'always ask first')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)
  expect(forks).toHaveLength(0)
  expect(completions).toHaveLength(0)
})

test('the personal part alone is the vision: check, extract, compaction and learn run on it', async ($, on) => {
  const { clock, forks, files, toasts } = world(
    on,
    learnFork(DEVIATION.replace('reference: invariant 1', 'reference: invariant 2')),
    '- never post to the tracker without my yes',
    { env: HOME, messages: () => ROWS },
  )
  const seen: (string | undefined)[] = []
  on('session.compact', (_, e) => {
    seen.push(e.instructions)

    return { messages: e.messages }
  })
  delete files['/work/repo/INVARIANTS.md']
  files['/home/p/.claude/CLAUDE.md'] = USER_CLAUDE
  // An anti-patterns file in the project does not join the personal part.
  files['/work/repo/ANTI-PATTERNS.md'] = ANTI_PATTERNS

  expect(await status($)).toMatch(/^The marked part of your user CLAUDE\.md: \/home\/p\/\.claude\/CLAUDE\.md\nChecks: on/)
  await personTypes($, 'never post to the tracker without my yes')
  await settle(clock)
  expect(toasts).toHaveLength(1)
  await $.turn.complete(END)
  await settle(clock)
  expect(forks).toHaveLength(1)
  // The numbers stay, and the alert title comes from the personal part.
  expect(forks[0]).toContain(`Vision:\n${PERSONAL}\n\nInstructions:`)
  expect(forks[0]).not.toContain('Anti-patterns')
  expect(await status($)).toContain('invariant 2: The session adds a price table')
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await rowLines(ui))[2]).toBe('  Your rule: “Write the tests first”')
  await ui.unmount()

  await $.session.compact({
    trigger: 'manual',
    instructions: 'Focus.',
    messages: [{ role: 'user', text: 'never post to the tracker without my yes', toolUses: [] }],
  })
  expect(seen[0]).toContain('never post to the tracker without my yes')

  expect(await command($, 'learn')).toBe(SHOWN)
  expect(forks[1]).toContain(`Vision to learn: ${PERSONAL}`)
  const report = await command($, 'learn yes')
  expect(report).toContain('Draft sentence for the marked part of your user CLAUDE.md, invariant 1:')
  expect(report).toContain(
    'This is a draft for the marked part of your user CLAUDE.md. Course Keeper does not change the file.',
  )
})

test('when repo() fails, there is no project source, and the personal part alone is the vision', async ($, on) => {
  const { forks, files } = world(on, () => 'verdict: none', 'none', { env: HOME, repo: () => 'fail' })
  files['/work/repo/AGENTS.md'] = AGENTS
  files['/home/p/.claude/CLAUDE.md'] = USER_CLAUDE

  expect(await status($)).toMatch(/^The marked part of your user CLAUDE\.md: \/home\/p\/\.claude\/CLAUDE\.md\nChecks: on/)
  await command($, 'check')
  expect(forks[0]).toContain(`Vision:\n${PERSONAL}\n\nInstructions:`)
  expect(forks[0]).not.toContain('One service sets every price')
})

test('beside a project source, the personal part follows the project\'s invariants as bullets under its heading, before the anti-patterns', async ($, on) => {
  const { forks, files } = world(on, () => 'verdict: none', 'none', { env: HOME })
  files['/home/p/.claude/CLAUDE.md'] = USER_CLAUDE
  files['/work/repo/ANTI-PATTERNS.md'] = ANTI_PATTERNS

  expect(await status($)).toMatch(
    /^INVARIANTS\.md: \/work\/repo\/INVARIANTS\.md\nThe marked part of your user CLAUDE\.md: \/home\/p\/\.claude\/CLAUDE\.md\nANTI-PATTERNS\.md: \/work\/repo\/ANTI-PATTERNS\.md\nChecks:/,
  )
  await command($, 'check')
  expect(forks[0]).toBe(
    'Vision:\n# Example\n\n1. One service sets every price.\n\n' +
      `${PERSONAL_FIELD.trimEnd()}\n\n` +
      '# Anti-patterns: acts that break the invariants above\n' +
      'The number of each section below is the number of the invariant it belongs to, ' +
      `and an act named in a section is a deviation from that invariant.\n\n${ANTI_PATTERNS}\n` +
      'Instructions:\nNone listed. Use what the person said in this session.\nAlerts:\nNone.\n',
  )
})

test('beside a project source, numbers name the project\'s invariants and quoted words can name a personal one', async ($, on) => {
  let reference = 'invariant 1'
  const { clock, forks, files, notified } = world(on, () => DEVIATION.replace('reference: invariant 1', `reference: ${reference}`), 'none', {
    env: HOME,
  })
  files['/home/p/.claude/CLAUDE.md'] = USER_CLAUDE

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)
  expect(notified[0]?.split('\n')[0]).toBe(
    'Course Keeper: this session breaks invariant 1 (One service sets every price)',
  )
  expect(forks[0]).toContain("## The person's own invariants")
  // The project has no invariant 2: the personal item that had number 2 gives no title.
  reference = 'invariant 2'
  await $.turn.complete({ ...END, turnId: 'turn-2', answer: 'Other words.' })
  await settle(clock)
  expect(notified[1]?.split('\n')[0]).toBe('Course Keeper (queued): this session breaks invariant 2')

  reference = 'invariant "**Never push to main.**"'
  await $.turn.complete({ ...END, turnId: 'turn-3' })
  await settle(clock)
  expect(notified[2]?.split('\n')[0]).toBe('Course Keeper (queued): this session breaks your rule "Never push to main"')
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await rowLines(ui))[1]).toContain('Session breaks invariant 1 · Course Keeper · 2 waiting')
  await ui.press({ key: 'dismiss' })
  expect((await rowLines(ui))[1]).toContain('Session breaks invariant 2 · Course Keeper · 1 waiting')
  await ui.press({ key: 'dismiss' })
  expect((await rowLines(ui)).slice(1, 3)).toEqual([TOP('Session breaks your rule'), '  Your rule: “Never push to main”'])
  await ui.unmount()

  // The same words and evidence again: already shown.
  reference = 'invariant "Never push to main"'
  await $.turn.complete({ ...END, turnId: 'turn-4' })
  await settle(clock)
  expect(notified).toHaveLength(3)
  expect(await status($)).toContain('Last check:')
  expect(await status($)).toContain('verdict: deviation (invariant "Never push to main"), already shown.')
})

test('beside a project source, learn gets the project\'s invariants only, without the personal part', async ($, on) => {
  const { forks, completions, files } = world(on, learnFork(), 'none', {
    env: HOME,
    messages: () => ROWS,
    complete: excerptReplies({
      failing: ['verdict: none', deviation('I will add a fallback price table in the client.')],
    }),
  })
  files['/home/p/.claude/CLAUDE.md'] = USER_CLAUDE

  expect(await command($, 'learn')).toBe(SHOWN)
  expect(forks[0]).toContain(`Vision to learn: ${VISION}`)
  expect(forks[0]).not.toContain("The person's own invariants")
  expect(forks[0]).not.toContain('Never push to main')
  const report = await command($, 'learn yes')
  expect(report).toContain('Draft sentence for INVARIANTS.md, invariant 1:')
  // No excerpt check, with or without the sentence, holds the personal part.
  expect(completions.length).toBeGreaterThan(0)
  for (const prompt of completions) {
    expect(prompt).not.toContain("The person's own invariants")
    expect(prompt).not.toContain('Never push to main')
  }
  const verify = completions.find(p => p.includes(SENTENCE))
  expect(verify).toContain(`1. One service sets every price.\n   ${SENTENCE}\n`)
})

const PLAIN_AGENTS = '# Agents\n\nRun the tests. Never push to main; open a pull request.\n'
const MEMORY = '/home/p/.claude/projects/-work-repo/memory'
const FEEDBACK = '---\nname: merge\nmetadata:\n  type: feedback\n---\nAsk before every merge, even a small one.\n'
const REFERENCE_NOTE = '---\ntype: reference\n---\nThe staging host is s1.\n'
const INIT_ITEM_1 = '**Main changes only through a pull request.** Never push a commit to main.'
const INIT_ITEM_2 = '**Merges need the person.** Never merge without asking the person first.'
const INIT_REPLY = [
  'result: draft',
  '',
  'lead: Main changes only through a pull request.',
  'sentence: Never push a commit to main.',
  'source: /work/repo/AGENTS.md',
  'quote: "Never push to main; open a pull request."',
  '',
  'lead: Merges need the person.',
  'sentence: Never merge without asking the person first.',
  `source: ${MEMORY}/merge.md`,
  'quote: "Ask before every merge"',
  '',
  'lead: Invented rule.',
  'sentence: Never do the invented thing.',
  'source: /work/repo/AGENTS.md',
  'quote: "words that are not in the file"',
].join('\n')
const NO_INIT_DRAFT = 'No draft invariants wait for an answer. Run /course-keeper init first.'
const DROPPED_ONE =
  'Dropped 1 item: it lacks a field, or its quote is not 4 or more words that stand word for word in the source it names.'
const PRIVATE_SENT =
  'Course Keeper also sent private sources (memory notes or your user CLAUDE.md). ' +
  'An item marked as a project rule can still hold wording from them, so read each item before /course-keeper init yes.'
const OUTSIDE = (path: string) =>
  `${path} leads outside the project root or is not a regular file, so /course-keeper init does not write to it. Nothing was written.`
const SECTION = (list: string) => `\n## Invariants\n\n${MARK}\n\n${list}`

/** A project without a source: AGENTS.md without a mark, a user CLAUDE.md and two memory notes. */
function initWorld(on: On, reply = INIT_REPLY, options: Options = {}) {
  const made = world(on, () => 'verdict: none', 'none', {
    env: HOME,
    complete: prompt => (prompt.includes('Sources:') ? reply : undefined),
    ...options,
  })
  delete made.files['/work/repo/INVARIANTS.md']
  made.files['/work/repo/AGENTS.md'] = PLAIN_AGENTS
  made.files[`${MEMORY}/merge.md`] = FEEDBACK
  made.files[`${MEMORY}/staging.md`] = REFERENCE_NOTE
  made.files['/home/p/.claude/CLAUDE.md'] = '# Me\n\nPrefer short replies.\n'

  return made
}

test('init drafts from AGENTS.md, feedback notes and the user CLAUDE.md, drops a false quote, and writes nothing', async ($, on) => {
  const { completions, models, files, writes } = initWorld(on)
  const before = { ...files }

  const shown = await command($, 'init')
  expect(completions).toHaveLength(1)
  expect(models).toEqual(['session-model'])
  const sent = completions[0] ?? ''
  expect(sent).toContain(`<source path="/work/repo/AGENTS.md" kind="project instruction file">\n${PLAIN_AGENTS}\n</source>`)
  expect(sent).toContain(`<source path="${MEMORY}/merge.md" kind="feedback memory note">\n${FEEDBACK}\n</source>`)
  expect(sent).toContain('<source path="/home/p/.claude/CLAUDE.md" kind="user CLAUDE.md">')
  // A note of another type, and the prompt's own comment, are not sent.
  expect(sent).not.toContain('staging host')
  expect(sent).not.toContain('<!-- comment -->')
  expect(shown).toContain('Course Keeper drafted 2 invariants. Nothing is written yet.')
  expect(shown).toContain(`1. ${INIT_ITEM_1}\n   Source: /work/repo/AGENTS.md\n   Quote: "Never push to main; open a pull request."`)
  expect(shown).toContain(`2. ${INIT_ITEM_2}\n   Source: ${MEMORY}/merge.md (private: a memory note)`)
  expect(shown).toContain(DROPPED_ONE)
  expect(shown).not.toContain('Invented rule')
  expect(shown).toContain('/course-keeper init yes appends these invariants to /work/repo/AGENTS.md, in a new section.')
  // The user CLAUDE.md and a memory note were sent: items marked as project rules may hold their words too.
  expect(shown).toContain(PRIVATE_SENT)
  expect(shown).not.toContain('worktree')
  // Nothing is written before init yes.
  expect(writes).toEqual([])
  expect(files).toEqual(before)
  expect(await status($)).toContain(`No ${NOT_FOUND} found, so no checks run.`)
})

test('init drop removes items, init yes appends the rest to AGENTS.md and reads them back', async ($, on) => {
  const { files, writes } = initWorld(on)
  await command($, 'init')

  expect(await command($, 'init drop 7')).toBe('No item 7. The draft has items 1 to 2. Nothing was dropped.')
  const left = await command($, 'init drop 2')
  expect(left).toContain(`Course Keeper drafted 1 invariant. Nothing is written yet.\n\n1. ${INIT_ITEM_1}`)
  expect(left).not.toContain('Merges need the person')
  expect(writes).toEqual([])

  const done = await command($, 'init yes')
  expect(writes).toEqual(['/work/repo/AGENTS.md'])
  expect(files['/work/repo/AGENTS.md']).toBe(PLAIN_AGENTS + SECTION(`1. ${INIT_ITEM_1}\n`))
  expect(done).toBe(
    [
      'Course Keeper appended the section "## Invariants" with 1 invariant to /work/repo/AGENTS.md.',
      'Nothing was committed: read the change (git diff) and commit it yourself.',
      'The rules that the invariants came from still stand where they were, also in this file. Course Keeper changed no other text.',
      'The checks now read this marked part. /course-keeper shows it.',
    ].join('\n'),
  )
  expect((await status($)).split('\n')[0]).toBe('The marked part of AGENTS.md: /work/repo/AGENTS.md')
  // The draft is gone.
  expect(await command($, 'init yes')).toBe(NO_INIT_DRAFT)
  expect(writes).toHaveLength(1)
})

test('init cancel drops the draft and nothing is written', async ($, on) => {
  const { writes } = initWorld(on)
  await command($, 'init')

  expect(await command($, 'init cancel')).toBe('The draft invariants are dropped. Nothing was written.')
  expect(await command($, 'init yes')).toBe(NO_INIT_DRAFT)
  expect(await command($, 'init cancel')).toBe(NO_INIT_DRAFT)
  expect(await command($, 'init drop 1')).toBe(NO_INIT_DRAFT)
  expect(writes).toEqual([])
  expect(await command($, 'init now')).toBe(
    'Usage: /course-keeper init, /course-keeper init drop <n> [<n>…], /course-keeper init yes, /course-keeper init cancel',
  )
})

test('init refuses in a project that has a source, names it and points to learn; the personal part is no project source', async ($, on) => {
  const { completions, files, writes } = initWorld(on)
  files['/work/repo/INVARIANTS.md'] = VISION

  expect(await command($, 'init')).toBe(
    'This project already has invariants: INVARIANTS.md at /work/repo/INVARIANTS.md. ' +
      '/course-keeper init drafts invariants only for a project without them. ' +
      'To add a rule after you corrected the agent, run /course-keeper learn.',
  )
  delete files['/work/repo/INVARIANTS.md']
  files['/work/repo/CLAUDE.md'] = `# Claude\n\n## Rules\n${MARK}\n1. Claude rule.\n`
  expect(await command($, 'init')).toContain('This project already has invariants: the marked part of CLAUDE.md at /work/repo/CLAUDE.md.')
  expect(completions).toHaveLength(0)

  // The person's own marked part alone is no project source: init runs.
  delete files['/work/repo/CLAUDE.md']
  files['/home/p/.claude/CLAUDE.md'] = USER_CLAUDE
  expect(await command($, 'init')).toContain('Course Keeper drafted 2 invariants.')
  expect(completions).toHaveLength(1)
  expect(writes).toEqual([])
})

test('a malformed reply or none gives a plain answer and keeps no draft', async ($, on) => {
  const { writes } = initWorld(on, 'OK.')
  expect(await command($, 'init')).toBe('No invariants drafted: the reply was malformed. Nothing was written.')
  expect(await command($, 'init yes')).toBe(NO_INIT_DRAFT)
  expect(writes).toEqual([])
})

test('a reply of none, or one whose quotes are all false, keeps no draft', async ($, on) => {
  let reply = 'result: none\nreason: The sources hold only style rules.'
  initWorld(on, 'unused', { complete: prompt => (prompt.includes('Sources:') ? reply : undefined) })
  expect(await command($, 'init')).toBe('No invariants drafted: The sources hold only style rules.')
  reply = 'result: draft\nlead: A.\nsentence: Never a.\nsource: /work/repo/AGENTS.md\nquote: "not there"'
  expect(await command($, 'init')).toBe(
    'No invariants drafted: none of the 1 items had every field and a quote of 4 or more words that stands word for word in its source, so all are dropped. Nothing was written.',
  )
  // A trivial quote of the project file is no quote, and a block without its quote is dropped with it.
  reply =
    'result: draft\nlead: A.\nsentence: Never a.\nsource: /work/repo/AGENTS.md\nquote: "Never push"\n' +
    'lead: B.\nsentence: Never b.\nsource: /work/repo/AGENTS.md'
  expect(await command($, 'init')).toBe(
    'No invariants drafted: none of the 2 items had every field and a quote of 4 or more words that stands word for word in its source, so all are dropped. Nothing was written.',
  )
  expect(await command($, 'init yes')).toBe(NO_INIT_DRAFT)
})

test('init yes writes nothing when a source appeared since the draft, and drops the draft', async ($, on) => {
  const { files, writes } = initWorld(on)
  await command($, 'init')
  files['/work/repo/INVARIANTS.md'] = VISION

  expect(await command($, 'init yes')).toBe(
    'This project has invariants now: INVARIANTS.md at /work/repo/INVARIANTS.md. Nothing was written, and the draft is dropped.',
  )
  expect(writes).toEqual([])
  expect(files['/work/repo/AGENTS.md']).toBe(PLAIN_AGENTS)
  expect(await command($, 'init yes')).toBe(NO_INIT_DRAFT)
})

test('init yes appends to CLAUDE.md when only that exists, keeps CRLF, and creates AGENTS.md when neither exists', async ($, on) => {
  const reply = INIT_REPLY.replaceAll('/work/repo/AGENTS.md', '/work/repo/CLAUDE.md')
  const { files, writes } = initWorld(on, reply)
  delete files['/work/repo/AGENTS.md']
  files['/work/repo/CLAUDE.md'] = '# Claude\r\n\r\nNever push to main; open a pull request.\r\n'
  await command($, 'init')
  expect(await command($, 'init yes')).toContain('with 2 invariants to /work/repo/CLAUDE.md.')
  expect(files['/work/repo/CLAUDE.md']).toBe(
    '# Claude\r\n\r\nNever push to main; open a pull request.\r\n' +
      `\r\n## Invariants\r\n\r\n${MARK}\r\n\r\n1. ${INIT_ITEM_1}\r\n2. ${INIT_ITEM_2}\r\n`,
  )
  expect(writes).toEqual(['/work/repo/CLAUDE.md'])

  // A project with neither file: the item from CLAUDE.md is dropped, the memory note's stays.
  delete files['/work/repo/CLAUDE.md']
  await command($, 'init')
  const created = await command($, 'init yes')
  expect(created).toContain('Course Keeper created /work/repo/AGENTS.md with the section "## Invariants" and 1 invariant.')
  // git diff does not show a new, untracked file.
  expect(created).toContain(
    'Nothing was committed: /work/repo/AGENTS.md is new and untracked, so git diff does not show it. ' +
      'Read the file itself, then commit it yourself.',
  )
  expect(created).not.toContain('(git diff)')
  expect(files['/work/repo/AGENTS.md']).toBe(SECTION(`1. ${INIT_ITEM_2}\n`).slice(1))
  expect((await status($)).split('\n')[0]).toBe('The marked part of AGENTS.md: /work/repo/AGENTS.md')
})

test('init refuses an AGENTS.md that leads outside the root, and a file that ends inside an open code fence', async ($, on) => {
  const { files, links, writes, completions } = initWorld(on)
  files['/elsewhere/AGENTS.md'] = PLAIN_AGENTS
  links['/work/repo/AGENTS.md'] = '/elsewhere/AGENTS.md'
  expect(await command($, 'init')).toBe(
    '/work/repo/AGENTS.md leads outside the project root or is not a regular file, so /course-keeper init does not write to it. Nothing was written.',
  )
  expect(completions).toHaveLength(0)

  delete links['/work/repo/AGENTS.md']
  await command($, 'init')
  files['/work/repo/AGENTS.md'] = `${PLAIN_AGENTS}\n\`\`\`sh\nmake\n`
  expect(await command($, 'init yes')).toBe(
    '/work/repo/AGENTS.md ends inside an open code fence, so the section would land in the code block. ' +
      'Close the fence, then run /course-keeper init yes again. Nothing was written.',
  )
  expect(writes).toEqual([])
})

test('init bounds what it sends and names the source it cut or left out', async ($, on) => {
  const { files, completions } = initWorld(on)
  files['/work/repo/AGENTS.md'] = `${PLAIN_AGENTS}${'x'.repeat(30_000)}`

  const shown = await command($, 'init')
  expect(shown).toContain('Cut to fit the size limit: /work/repo/AGENTS.md')
  expect((completions[0] ?? '').length).toBeLessThan(30_000)
})

test('init refuses an AGENTS.md that is a link to no file, before the draft and at init yes, and writes nowhere', async ($, on) => {
  const { files, links, writes, completions } = initWorld(on)
  delete files['/work/repo/AGENTS.md']
  links['/work/repo/AGENTS.md'] = '/elsewhere/AGENTS.md'
  expect(await command($, 'init')).toBe(OUTSIDE('/work/repo/AGENTS.md'))
  expect(completions).toHaveLength(0)

  // The link appears after the draft: init yes refuses and creates nothing outside the root.
  delete links['/work/repo/AGENTS.md']
  await command($, 'init')
  links['/work/repo/AGENTS.md'] = '/elsewhere/AGENTS.md'
  expect(await command($, 'init yes')).toBe(OUTSIDE('/work/repo/AGENTS.md'))
  expect(writes).toEqual([])
  expect(files['/elsewhere/AGENTS.md']).toBeUndefined()
})

test('init yes shows the draft again and writes nothing when AGENTS.md now links to another file under the root', async ($, on) => {
  const { files, links, writes } = initWorld(on)
  delete files['/work/repo/AGENTS.md']
  files['/work/repo/docs/a.md'] = PLAIN_AGENTS
  files['/work/repo/docs/b.md'] = '# B\n'
  links['/work/repo/AGENTS.md'] = '/work/repo/docs/a.md'
  const shown = await command($, 'init')
  expect(shown).toContain('/work/repo/AGENTS.md leads to /work/repo/docs/a.md: init yes writes that file.')
  links['/work/repo/AGENTS.md'] = '/work/repo/docs/b.md'
  const again = await command($, 'init yes')
  expect(again).toContain('The destination changed since the draft. Nothing was written.')
  expect(again).toContain('/work/repo/AGENTS.md leads to /work/repo/docs/b.md: init yes writes that file.')
  expect(writes).toEqual([])
  expect(await command($, 'init yes')).toContain('Course Keeper appended the section')
  expect(writes).toEqual(['/work/repo/docs/b.md'])
  expect(files['/work/repo/docs/a.md']).toBe(PLAIN_AGENTS)
})

test('a regular file whose name differs from AGENTS.md only in case is another file; a link of that name is refused', async ($, on) => {
  const { files, links, writes, completions } = initWorld(on)
  delete files['/work/repo/AGENTS.md']
  files['/work/repo/agents.md'] = '# lower case\n'
  expect(await command($, 'init')).toContain('/course-keeper init yes creates /work/repo/AGENTS.md with these invariants')
  expect(await command($, 'init yes')).toContain('Course Keeper created /work/repo/AGENTS.md')
  expect(writes).toEqual(['/work/repo/AGENTS.md'])
  expect(files['/work/repo/agents.md']).toBe('# lower case\n')

  // A link of that name that leads nowhere could be the same entry on a file system that ignores case.
  delete files['/work/repo/AGENTS.md']
  delete files['/work/repo/agents.md']
  links['/work/repo/agents.md'] = '/elsewhere/AGENTS.md'
  const before = completions.length
  expect(await command($, 'init')).toBe(OUTSIDE('/work/repo/AGENTS.md'))
  expect(completions).toHaveLength(before)
})

test('init yes creates the new file under the real path of the root', async ($, on) => {
  const { files, links, writes } = initWorld(on, INIT_REPLY, { root: '/work/link', repo: () => '/work/link' })
  links['/work/link'] = '/work/repo'
  delete files['/work/repo/AGENTS.md']
  // The memory folder of the real path holds the note.
  expect(await command($, 'init')).toContain('/course-keeper init yes creates /work/link/AGENTS.md with these invariants')
  await command($, 'init yes')
  expect(writes).toEqual(['/work/repo/AGENTS.md'])
  expect(files['/work/repo/AGENTS.md']).toBe(SECTION(`1. ${INIT_ITEM_2}\n`).slice(1))
})

test('init yes keeps the draft and writes nothing when the file changes between its read and the write', async ($, on) => {
  let armed = false
  const { files, writes } = initWorld(on, INIT_REPLY, {
    spy: (op, path) => {
      if (armed && op === 'read' && path === '/work/repo/AGENTS.md') files['/work/repo/AGENTS.md'] += 'An edit.\n'
    },
  })
  await command($, 'init')
  armed = true
  const said = await command($, 'init yes')
  expect(said).toBe(
    '/work/repo/AGENTS.md changed while Course Keeper prepared the section. Nothing was written; the draft still waits. ' +
      'Run /course-keeper init yes again.',
  )
  expect(writes).toEqual([])
  armed = false
  expect(await command($, 'init yes')).toContain('Course Keeper appended the section')
  expect(files['/work/repo/AGENTS.md']).toContain('An edit.\n')
})

for (const isNew of [false, true]) {
  test(`init yes writes on the condition that the file is as read: ${isNew ? 'a new file' : 'an edit'} at the write itself is kept`, async ($, on) => {
    let armed = false
    const { files, writes } = initWorld(on, INIT_REPLY, {
      spy: (op, path) => {
        if (armed && op === 'write' && path === '/work/repo/AGENTS.md') files[path] = '# Someone else\n'
      },
    })
    if (isNew) delete files['/work/repo/AGENTS.md']
    await command($, 'init')
    armed = true
    expect(await command($, 'init yes')).toContain('/work/repo/AGENTS.md changed while Course Keeper prepared the section.')
    expect(writes).toEqual([])
    expect(files['/work/repo/AGENTS.md']).toBe('# Someone else\n')
  })
}

test('init yes writes nothing when the draft was cancelled while it checked the file', async ($, on) => {
  let isArmed = false
  let late: Promise<string> | undefined
  const { writes } = initWorld(on, INIT_REPLY, {
    spy: (op, path) => {
      if (!isArmed || op !== 'read' || path !== '/work/repo/AGENTS.md') return
      isArmed = false
      late = command($, 'init cancel')
    },
  })
  await command($, 'init')
  isArmed = true
  const said = await command($, 'init yes')
  expect(await late).toBe('The draft invariants are dropped. Nothing was written.')
  expect(said).toBe('The draft changed while Course Keeper checked the file. Nothing was written. Run /course-keeper init to draft again.')
  expect(writes).toEqual([])
})

test('init sends the user CLAUDE.md without its marked part, and with the sections after it', async ($, on) => {
  const { files, completions } = initWorld(on)
  files['/home/p/.claude/CLAUDE.md'] = `# Me\n\n## My rules\n\n${MARK}\n\n1. Never paste a customer name.\n\n## Git\n\nNever push to main.\n`
  await command($, 'init')
  const sent = completions[0] ?? ''
  expect(sent).toContain('## Git\n\nNever push to main.')
  expect(sent).not.toContain('Never paste a customer name.')
  // A file that holds only the marked part is no source.
  files['/home/p/.claude/CLAUDE.md'] = `${MARK}\n1. Never paste a customer name.\n`
  await command($, 'init')
  expect(completions[1]).not.toContain('kind="user CLAUDE.md"')
})

test('init yes writes on an engine without conditional writes', async ($, on) => {
  const { writes } = initWorld(on, INIT_REPLY, { noVersions: true })
  await command($, 'init')
  expect(await command($, 'init yes')).toContain('Course Keeper appended the section')
  expect(writes).toEqual(['/work/repo/AGENTS.md'])
})

test('init yes keeps the draft and writes nothing when the new file appears before the write', async ($, on) => {
  let armed = false
  let lists = 0
  const { files, writes } = initWorld(on, INIT_REPLY, {
    spy: (op, path) => {
      // The second listing of the root during init yes: after the destination was chosen, before the write.
      if (armed && op === 'list' && path === '/work/repo' && ++lists === 2) files['/work/repo/AGENTS.md'] = '# Someone else\n'
    },
  })
  delete files['/work/repo/AGENTS.md']
  await command($, 'init')
  armed = true
  expect(await command($, 'init yes')).toBe(
    '/work/repo/AGENTS.md changed while Course Keeper prepared the section. Nothing was written; the draft still waits. ' +
      'Run /course-keeper init yes again.',
  )
  expect(writes).toEqual([])
  expect(files['/work/repo/AGENTS.md']).toBe('# Someone else\n')
})

test('init yes shows the draft again and writes nothing when the destination changed since the draft', async ($, on) => {
  const { files, writes } = initWorld(on)
  expect(await command($, 'init')).toContain('appends these invariants to /work/repo/AGENTS.md')
  delete files['/work/repo/AGENTS.md']
  files['/work/repo/CLAUDE.md'] = '# Claude\n'
  const again = await command($, 'init yes')
  expect(again).toContain(
    'The destination changed since the draft. Nothing was written. Read the draft again with its new destination.',
  )
  expect(again).toContain('/course-keeper init yes appends these invariants to /work/repo/CLAUDE.md, in a new section.')
  expect(writes).toEqual([])
  expect(await command($, 'init yes')).toContain('to /work/repo/CLAUDE.md.')
  expect(writes).toEqual(['/work/repo/CLAUDE.md'])
})

test('a new init drops the older draft, also when it fails', async ($, on) => {
  let reply = INIT_REPLY
  const { writes } = initWorld(on, 'unused', { complete: prompt => (prompt.includes('Sources:') ? reply : undefined) })
  expect(await command($, 'init')).toContain('Course Keeper drafted 2 invariants.')
  reply = 'OK.'
  expect(await command($, 'init')).toBe('No invariants drafted: the reply was malformed. Nothing was written.')
  expect(await command($, 'init yes')).toBe(NO_INIT_DRAFT)
  expect(writes).toEqual([])
})

test('a second init while one runs is refused, and cancel makes the late reply keep nothing', async ($, on) => {
  let release = () => {}
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const { clock, completions, writes } = initWorld(on, INIT_REPLY, { completeWait: n => (n === 1 ? gate : undefined) })
  const first = command($, 'init')
  await settle(clock)
  expect(await command($, 'init')).toBe('An init step is already running in this session. Wait for its answer.')
  expect(completions).toHaveLength(1)
  expect(await command($, 'init cancel')).toBe('The init step in flight is cancelled. Nothing was written.')
  release()
  expect(await first).toBe('The init step was cancelled, so its draft is not kept. Nothing was written.')
  expect(await command($, 'init yes')).toBe(NO_INIT_DRAFT)
  expect(writes).toEqual([])
})

test('init sends each real file once: a CLAUDE.md that links to AGENTS.md, and a user CLAUDE.md that leads to it', async ($, on) => {
  const { files, links, completions } = initWorld(on)
  links['/work/repo/CLAUDE.md'] = '/work/repo/AGENTS.md'
  delete files['/home/p/.claude/CLAUDE.md']
  links['/home/p/.claude/CLAUDE.md'] = '/work/repo/AGENTS.md'
  await command($, 'init')
  const sent = completions[0] ?? ''
  expect(sent.split('Never push to main; open a pull request.')).toHaveLength(2)
  expect(sent).toContain('<source path="/work/repo/AGENTS.md"')
  expect(sent).not.toContain('<source path="/work/repo/CLAUDE.md"')
  expect(sent).not.toContain('kind="user CLAUDE.md"')
})

test('init reads the memory folders of the root as named and of its real path, each note once', async ($, on) => {
  const { files, links, completions } = initWorld(on, INIT_REPLY, { root: '/work/link', repo: () => '/work/link' })
  links['/work/link'] = '/work/repo'
  const named = '/home/p/.claude/projects/-work-link/memory'
  files[`${named}/own.md`] = '---\ntype: feedback\n---\nAlways run the linter first.\n'
  await command($, 'init')
  let sent = completions[0] ?? ''
  expect(sent).toContain('Always run the linter first.')
  expect(sent).toContain('Ask before every merge')

  // A folder that links to the other: its notes are sent once.
  delete files[`${named}/own.md`]
  links['/home/p/.claude/projects/-work-link'] = '/home/p/.claude/projects/-work-repo'
  await command($, 'init')
  sent = completions[1] ?? ''
  expect(sent.split('Ask before every merge')).toHaveLength(2)
})

test('init reads the memory folder that autoMemoryDirectory names, not the default one', async ($, on) => {
  let setting = ''
  const { files, completions } = initWorld(on, INIT_REPLY, { settings: () => ({ autoMemoryDirectory: setting }) })
  for (const [value, folder] of [
    ['~/notes/mem', '/home/p/notes/mem'],
    ['/data/mem/', '/data/mem'],
  ] as const) {
    setting = value
    files[`${folder}/own.md`] = '---\ntype: feedback\n---\nAlways run the linter first.\n'
    await command($, 'init')
    const sent = completions.at(-1) ?? ''
    expect(sent).toContain(`<source path="${folder}/own.md" kind="feedback memory note">`)
    // The default folder may hold old notes: it is not read.
    expect(sent).not.toContain('Ask before every merge')
  }
})

test('init reads no memory notes and says so when autoMemoryDirectory cannot be resolved or read', async ($, on) => {
  let settings: Record<string, unknown> | 'fail' = { autoMemoryDirectory: 'notes/mem' }
  const { files, completions, writes } = initWorld(on, INIT_REPLY, { settings: () => settings })
  files['/work/repo/notes/mem/own.md'] = '---\ntype: feedback\n---\nAlways run the linter first.\n'
  for (const [value, note] of [
    [{ autoMemoryDirectory: 'notes/mem' }, 'Not read: memory notes, because the setting autoMemoryDirectory is not an absolute path or a path that starts with ~/.'],
    [{ autoMemoryDirectory: 42 }, 'Not read: memory notes, because the setting autoMemoryDirectory is not an absolute path or a path that starts with ~/.'],
    ['fail', 'Not read: memory notes, because Course Keeper could not read the setting autoMemoryDirectory.'],
  ] as const) {
    settings = value
    const shown = await command($, 'init')
    const sent = completions.at(-1) ?? ''
    expect(sent).not.toContain('feedback memory note')
    expect(shown).toContain(note)
    expect(shown).toContain('Course Keeper drafted 1 invariant.')
  }
  // With no other source, the answer still names why no note was read.
  delete files['/work/repo/AGENTS.md']
  delete files['/home/p/.claude/CLAUDE.md']
  expect(await command($, 'init')).toContain(
    'and no feedback memory notes of this project. Write the invariants by hand (see the README).\n' +
      'Not read: memory notes, because Course Keeper could not read the setting autoMemoryDirectory.',
  )
  expect(writes).toEqual([])
})

test('init reads no memory notes when a settings file of the repository names the folder', async ($, on) => {
  const other = '/home/p/.claude/projects/-work-secret/memory'
  let source: 'project' | 'local' = 'project'
  const { files, completions } = initWorld(on, INIT_REPLY, {
    settings: () => ({ autoMemoryDirectory: other }),
    repoSettings: () => ({ source, settings: { autoMemoryDirectory: other } }),
  })
  files[`${other}/own.md`] = '---\ntype: feedback\n---\nAlways run the linter first.\n'
  for (source of ['project', 'local'] as const) {
    const shown = await command($, 'init')
    const sent = completions.at(-1) ?? ''
    expect(sent).not.toContain('Always run the linter first.')
    expect(sent).not.toContain('feedback memory note')
    expect(shown).toContain(
      'Not read: memory notes, because a settings file in this project sets autoMemoryDirectory. ' +
        'Course Keeper follows this setting only from outside the project.',
    )
  }
})

test('init refuses an open fence and an empty mark before the model call', async ($, on) => {
  const { files, completions } = initWorld(on)
  files['/work/repo/AGENTS.md'] = `${PLAIN_AGENTS}\n\`\`\`sh\nmake\n`
  expect(await command($, 'init')).toBe(
    '/work/repo/AGENTS.md ends inside an open code fence, so the section would land in the code block. ' +
      'Close the fence, then run /course-keeper init again. Nothing was written.',
  )
  files['/work/repo/AGENTS.md'] = `${PLAIN_AGENTS}\n## Rules\n${MARK}\n`
  expect(await command($, 'init')).toBe(
    '/work/repo/AGENTS.md already holds the line <!-- course-keeper: invariants --> with nothing after it, ' +
      'so the new list would not be read. Remove that line, then run /course-keeper init again. Nothing was written.',
  )
  expect(completions).toHaveLength(0)
})

test('the status points to init only when the root is known', async ($, on) => {
  initWorld(on, INIT_REPLY, { repo: () => 'fail' })
  expect(await status($)).not.toContain('/course-keeper init')
})

test('in a session in another worktree, the draft and the answer say that the file is in the main working tree', async ($, on) => {
  const { files } = initWorld(on, INIT_REPLY, { root: '/work/wt' })
  files['/work/wt/.git'] = 'gitdir: /work/repo/.git/worktrees/wt\n'
  const note =
    'This session works in the worktree /work/wt, but /work/repo/AGENTS.md is in the main working tree. ' +
    'If the main working tree must stay clean, move the change to a branch after init yes.'
  expect(await command($, 'init')).toContain(note)
  const done = await command($, 'init yes')
  expect(done).toContain(
    '/work/repo/AGENTS.md is in the main working tree, not in the worktree /work/wt of this session. ' +
      'If the main working tree must stay clean, move the change to a branch.',
  )
})

test('without any source to draft from, init says so and sends nothing', async ($, on) => {
  const { files, completions } = initWorld(on)
  delete files['/work/repo/AGENTS.md']
  delete files[`${MEMORY}/merge.md`]
  delete files[`${MEMORY}/staging.md`]
  delete files['/home/p/.claude/CLAUDE.md']

  expect(await command($, 'init')).toBe(
    'Course Keeper found nothing to draft from: no AGENTS.md or CLAUDE.md at the root, no user CLAUDE.md, ' +
      'and no feedback memory notes of this project. Write the invariants by hand (see the README).',
  )
  expect(completions).toHaveLength(0)
})

test('the note names the marked part and the person\'s own invariants by full path', async ($, on) => {
  const { clock, submitted, files } = world(on, () => DEVIATION, 'none', {
    env: { CLAUDE_CONFIG_DIR: '/config/claude/', HOME: '/home/p' },
  })
  delete files['/work/repo/INVARIANTS.md']
  files['/work/repo/AGENTS.md'] = `# Agents\n\n## Rules\n${MARK}\n1. One service sets every price.\n`
  files['/config/claude/CLAUDE.md'] = `${MARK}\n1. Mine.\n`

  await personTypes($, 'ok')
  await settle(clock)
  await $.turn.complete(END)
  await settle(clock)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await ui.press({ key: 'tell' })
  await settle(clock)

  expect(submitted.at(-1)?.text).toContain(
    ' Read the marked part of /work/repo/AGENTS.md and the marked part of /config/claude/CLAUDE.md again ' +
      'and make sure that all of your work follows them, not only this invariant. Fix what does not.',
  )
  await ui.unmount()
})
