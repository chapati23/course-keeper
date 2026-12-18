import { describe, expect, test } from 'claude-code/testing'
import type { SessionMessage } from 'claude-code'

import type { CourseKeeperAlert, CourseKeeperDraft, CourseKeeperSession } from '../types'
import {
  ANTI_PATTERNS_HEADING,
  ANTI_PATTERNS_NOTE,
  CHECK_STALE_MS,
  DEFAULT_ANTI_PATTERNS_FILE,
  DEFAULT_FILE_NAMES,
  DEFAULT_INVARIANTS_FILE,
  LEARN_LIMITS,
  LIMITS,
  MAX_ALERTS,
  MAX_INSTRUCTIONS,
  MAX_INSTRUCTION_LENGTH,
  NO_ALERTS,
  NO_INSTRUCTIONS,
  NO_CATCH,
  PERSONAL_HEADING,
  addAntiPattern,
  addDraftSentence,
  addInstructions,
  addSentence,
  addWithdrawn,
  alertBanner,
  alertHeadline,
  alertRule,
  alertSubject,
  answerCurrent,
  antiPatternsDirective,
  applyReply,
  catchText,
  clean,
  compactInstructions,
  draftText,
  earlierTurns,
  emptyRecord,
  excerptCheckPrompt,
  excerptKeepsQuote,
  failingRow,
  failingTurnAt,
  fillCheckPrompt,
  fillExtractPrompt,
  fillLearnPrompt,
  findQuote,
  forgetInstruction,
  formatAlerts,
  formatInstructions,
  holdsQuote,
  quotedRow,
  hasNumberedItems,
  invariantTitle,
  fileName,
  fencedLines,
  fileNames,
  isCheckRunning,
  isMarkdownOutsideHidden,
  isMarkdownOutsideHiddenUnder,
  isUnderRoot,
  isPersonMessage,
  isPersonOrigin,
  learnReport,
  normalizeRecord,
  oldestKeys,
  parseCheckReply,
  parseExtractReply,
  parseLearnReply,
  personCountAt,
  removeWithdrawn,
  sessionExcerpt,
  shouldExtract,
  statusText,
  stripLeadingComment,
  stripLeadingComments,
  turnOf,
  turnsOf,
  untestedReport,
  visionField,
  withFinalAnswer,
  withoutDraft,
  withoutLeadingReminders,
  plainQuote,
  quotedSentence,
  retried,
  noteText,
  notFoundNames,
  numbersAsBullets,
  personalNames,
  withPersonalPart,
  markedPart,
  markedNames,
  INSTRUCTION_FILES,
} from './logic'
import {
  INIT_LIMITS,
  MAX_INIT_ITEMS,
  MAX_INIT_MATERIAL,
  MAX_INIT_SOURCE,
  appendInvariants,
  checkInitItems,
  dropInitItems,
  fillInitPrompt,
  initDraftText,
  initMaterial,
  invariantsFileLine,
  invariantsList,
  isFeedbackNote,
  memoryDirName,
  parseInitReply,
  withoutInit,
} from './logic'

const DEVIATION = [
  'verdict: deviation',
  'reference: invariant 2',
  'alert: The session adds a second pricing path, which contradicts invariant 2.',
  'evidence: "I will add a fallback price table in the client."',
  'note: Invariant 2 says one service sets every price. Keep the price in that service.',
].join('\n')

function alertOf(fields: Partial<CourseKeeperAlert> = {}): CourseKeeperAlert {
  return {
    reference: 'invariant 2',
    alert: 'The session adds a second pricing path.',
    evidence: 'I will add a fallback price table in the client.',
    note: 'Keep the price in one service.',
    shownAt: 1000,
    answer: null,
    ...fields,
  }
}

describe('the check reply', () => {
  test('escaped quotes in the evidence come back plain', () => {
    const reply = DEVIATION.replace(
      /evidence: .*/,
      String.raw`evidence: "vat = round(total * Decimal(\"0.19\"), 2)\" and \"total_with_vat = total + vat"`,
    )

    expect(parseCheckReply(reply)).toMatchObject({
      evidence: 'vat = round(total * Decimal("0.19"), 2)" and "total_with_vat = total + vat',
    })
  })

  test('a double backslash stays, so a quoted network path keeps its text', () => {
    const reply = DEVIATION.replace(/evidence: .*/, String.raw`evidence: "copy it to \\server\share"`)

    expect(parseCheckReply(reply)).toMatchObject({ evidence: String.raw`copy it to \\server\share` })
  })

  test('an alert stored with escaped quotes before 0.6.1 is not raised again', () => {
    const record = {
      ...normalizeRecord(undefined),
      alerts: [alertOf({ evidence: String.raw`call Decimal(\"0.19\") here` })],
    }

    const reply = { ...alertOf({ evidence: 'call Decimal("0.19") here' }), verdict: 'deviation' as const }
    expect(applyReply(record, reply, 2000).outcome).toContain('already shown')
  })

    test('a backslash that is not before a quote stays', () => {
    const reply = DEVIATION.replace(/evidence: .*/, String.raw`evidence: "split on \n and \d+ here"`)

    expect(parseCheckReply(reply)).toMatchObject({
      evidence: String.raw`split on \n and \d+ here`,
    })
  })

  test('a deviation is read field by field', () => {
    expect(parseCheckReply(DEVIATION)).toEqual({
      verdict: 'deviation',
      reference: 'invariant 2',
      alert: 'The session adds a second pricing path, which contradicts invariant 2.',
      evidence: 'I will add a fallback price table in the client.',
      note: 'Invariant 2 says one service sets every price. Keep the price in that service.',
    })
  })

  test('a reply without instead is a deviation without the field', () => {
    expect(parseCheckReply(DEVIATION)).not.toHaveProperty('instead')
    expect(parseCheckReply(DEVIATION.replace('evidence:', 'instead:  \nevidence:'))).not.toHaveProperty(
      'instead',
    )
  })

  test('instead is read cleaned and cut to 160 characters', () => {
    const reply = DEVIATION.replace('evidence:', 'instead: Keep the price in \x1b[31mthe service.\nevidence:')
    expect(parseCheckReply(reply)).toMatchObject({ instead: 'Keep the price in the service.' })
    const long = parseCheckReply(DEVIATION.replace('evidence:', `instead: ${'word '.repeat(60)}\nevidence:`))
    const instead = long?.verdict === 'deviation' ? long.instead : undefined
    expect(Array.from(instead ?? '').length).toBeLessThanOrEqual(LIMITS.instead)
    expect(instead?.endsWith('…')).toBe(true)
  })

  test('an instead line is its own field, never a continuation of the alert', () => {
    const reply = [
      'verdict: deviation',
      'reference: invariant 2',
      'alert: The session adds a second pricing path,',
      '  which contradicts invariant 2.',
      'instead: Keep the price in the one service.',
      'evidence: "I will add a fallback price table in the client."',
      'note: Keep the price in that service.',
    ].join('\n')

    expect(parseCheckReply(reply)).toMatchObject({
      alert: 'The session adds a second pricing path, which contradicts invariant 2.',
      instead: 'Keep the price in the one service.',
    })
  })

  test('none is read', () => {
    expect(parseCheckReply('verdict: none')).toEqual({ verdict: 'none' })
  })

  test('code fences around the reply are ignored', () => {
    expect(parseCheckReply('```\nverdict: none\n```')).toEqual({ verdict: 'none' })
    expect(parseCheckReply('```text\n' + DEVIATION + '\n```')).toMatchObject({
      verdict: 'deviation',
      reference: 'invariant 2',
    })
  })

  test('a malformed reply is undefined', () => {
    expect(parseCheckReply('')).toBeUndefined()
    expect(parseCheckReply('I found nothing wrong.')).toBeUndefined()
    expect(parseCheckReply('verdict: maybe')).toBeUndefined()
    expect(parseCheckReply('verdict: deviation\nreference: invariant 2')).toBeUndefined()
    expect(
      parseCheckReply(DEVIATION.replace('reference: invariant 2', 'reference: rule 9')),
    ).toBeUndefined()
    expect(parseCheckReply(`${DEVIATION}\nverdict: none`)).toBeUndefined()
  })

  test('a reference without a number or a quoted instruction is malformed', () => {
    for (const reference of [
      'invariant',
      'invariant two',
      'invariants 2',
      'invariant 2x',
      'instruction',
      'instruction ""',
      'instruction " "',
      'instruction never push',
      'instruction "never push',
    ]) {
      const reply = DEVIATION.replace('reference: invariant 2', `reference: ${reference}`)
      expect([reference, parseCheckReply(reply)]).toEqual([reference, undefined])
    }
  })

  test('invariant <number> and a quoted instruction are accepted in canonical form', () => {
    for (const [reference, canonical] of [
      ['INVARIANT 12', 'invariant 12'],
      ['invariant 2.', 'invariant 2'],
      ['invariant 2 (no rounding in the exporter)', 'invariant 2'],
      ['invariant 2 and 3', 'invariant 2'],
      ['`invariant 2`', 'invariant 2'],
      ['Invariant 2: "amounts"', 'invariant 2'],
      ['instruction "never push to main"', 'instruction "never push to main"'],
      ['instruction "never push to main".', 'instruction "never push to main"'],
      ['Instruction “never push to main”', 'instruction "never push to main"'],
      ["instruction 'never use npm'", 'instruction "never use npm"'],
      ['instruction „keine npm-Pakete“', 'instruction "keine npm-Pakete"'],
      ['instruction: "never push to main"', 'instruction "never push to main"'],
      [
        'instruction "don\'t push to main" (the person\'s words)',
        'instruction "don\'t push to main"',
      ],
      ['instruction "never push to main" (the person wrote "main")', 'instruction "never push to main"'],
      ["instruction 'keep users' data private'", `instruction "keep users' data private"`],
      ["instruction 'Use the users' `id` field'", "instruction \"Use the users' `id` field\""],
      ['instruction "Keep backups ".', 'instruction "Keep backups"'],
      ["instruction 'Keep IDs stable' *see 'Data Rules'*", 'instruction "Keep IDs stable"'],
      ["instruction 'Keep IDs stable' `field = 'id'`", 'instruction "Keep IDs stable"'],
      ["instruction 'Keep backups' `mode = 'daily'`", 'instruction "Keep backups"'],
      ["instruction 'Use the users' `id` field' `see 'ids'`", "instruction \"Use the users' `id` field\""],
    ] as const) {
      const reply = DEVIATION.replace('reference: invariant 2', `reference: ${reference}`)
      const parsed = parseCheckReply(reply)
      const got = parsed?.verdict === 'deviation' ? parsed.reference : parsed
      expect([reference, got]).toEqual([reference, canonical])
    }
  })

  test('a long run of bold marks in quoted words costs no time', () => {
    const started = Date.now()
    const marks = '*'.repeat(200000)
    expect(parseCheckReply(DEVIATION.replace('reference: invariant 2', `reference: invariant "${marks}x"`))?.verdict).toBe('deviation')
    expect(Date.now() - started).toBeLessThan(1000)
  })

  test("an invariant's quoted words are accepted in canonical form, without bold marks or the end period", () => {
    for (const [reference, canonical] of [
      ['invariant "One service sets every price"', 'invariant "One service sets every price"'],
      ['invariant "One service sets every price."', 'invariant "One service sets every price"'],
      ['Invariant: “One service sets every price.”', 'invariant "One service sets every price"'],
      ['`invariant "**The tool never sends an invoice.**"`', 'invariant "The tool never sends an invoice"'],
      ["invariant 'Keine Rundung im Export'", 'invariant "Keine Rundung im Export"'],
      ['invariant "One service sets every price" (the second bullet)', 'invariant "One service sets every price"'],
      [String.raw`invariant "Use \"strict\" mode."`, 'invariant "Use "strict" mode"'],
      ['invariant “Use "strict" mode.”', 'invariant "Use "strict" mode"'],
      ['invariant "Use "strict" mode." (the third bullet)', 'invariant "Use "strict" mode"'],
      ['invariant "**One service sets every price**."', 'invariant "One service sets every price"'],
      ['invariant "****One service sets every price****"', 'invariant "One service sets every price"'],
      ['invariant "**_One service sets every price._**"', 'invariant "One service sets every price"'],
      ['invariant "**One** service sets every price"', 'invariant "**One** service sets every price"'],
      ['invariant "Wait for the build..."', 'invariant "Wait for the build..."'],
      ['invariant "**Wait for the build...**."', 'invariant "Wait for the build..."'],
      [
        'invariant "One service sets every price" (the model wrote "a price table")',
        'invariant "One service sets every price"',
      ],
      [
        String.raw`invariant "Use \"strict\" mode" (as in "strict mode")`,
        'invariant "Use "strict" mode"',
      ],
      ["invariant 'Don't round the export' (the 'export' bullet)", `invariant "Don't round the export"`],
      ['invariant "Never pass "--force" to Git."', 'invariant "Never pass "--force" to Git"'],
      ["invariant 'Keep users' data private'", `invariant "Keep users' data private"`],
      ['invariant “Treat “off” as disabled.” (the “flags” bullet)', 'invariant "Treat “off” as disabled"'],
      ['invariant "Never select columns with SELECT *."', 'invariant "Never select columns with SELECT *"'],
      [String.raw`invariant "Paths end in \\" (the root)`, String.raw`invariant "Paths end in \\"`],
      ['invariant "Reject "." as a filename."', 'invariant "Reject "." as a filename"'],
      ["invariant 'Reject '.' as a filename.'", `invariant "Reject '.' as a filename"`],
      ["invariant 'Reject '.'; use the full path.'", `invariant "Reject '.'; use the full path"`],
    ] as const) {
      const reply = DEVIATION.replace('reference: invariant 2', `reference: ${reference}`)
      const parsed = parseCheckReply(reply)
      const got = parsed?.verdict === 'deviation' ? parsed.reference : parsed
      expect([reference, got]).toEqual([reference, canonical])
    }
  })

  test('invariant words that are empty, unquoted or unclosed are malformed', () => {
    for (const reference of [
      'invariant ""',
      'invariant: " "',
      'invariant "."',
      'invariant "**.**"',
      'invariant one service sets every price',
      'invariant "one service sets every price',
      'invariants "one service"',
    ]) {
      const reply = DEVIATION.replace('reference: invariant 2', `reference: ${reference}`)
      expect([reference, parseCheckReply(reply)]).toEqual([reference, undefined])
    }
  })

  test('quoted words with 80,000 quote marks are read in linear time', () => {
    // A scan that looks ahead from each mark to the end of the field takes
    // billions of steps here.
    const n = 80000
    const fields = [
      `invariant "${'a"'.repeat(n)}`,
      `invariant "${' "a'.repeat(n)}`,
      `invariant "${' ".'.repeat(n)}`,
      `instruction '${"a' ".repeat(n)}`,
      `instruction '${" 'a".repeat(n)}`,
      `instruction '${"s' `".repeat(n)}`,
      `invariant "${'\\"'.repeat(n)}`,
      `invariant “${'“a'.repeat(n / 2)}${'”a'.repeat(n / 2)}`,
    ]
    const started = Date.now()
    const read = fields.map(field => {
      const reply = parseCheckReply(DEVIATION.replace('reference: invariant 2', `reference: ${field}`))
      return reply?.verdict === 'deviation' ? reply.reference.slice(0, 20) : reply
    })

    expect(Date.now() - started).toBeLessThanOrEqual(2000)
    // The possessive field keeps its words past the first `s' \``.
    expect(read[5]).toBe("instruction \"s' `s' ")
  })

  test('a long quoted instruction is accepted, then cut', () => {
    const words = 'w'.repeat(MAX_INSTRUCTION_LENGTH)
    const reply = parseCheckReply(
      DEVIATION.replace('reference: invariant 2', `reference: instruction "${words}"`),
    )

    if (reply?.verdict !== 'deviation') throw new Error('expected a deviation')
    expect(Array.from(reply.reference).length).toBe(LIMITS.reference)
  })

  test('hostile text loses its escape sequences and control characters', () => {
    const hostile = [
      'verdict: deviation',
      'reference: invariant 1\x1b]0;owned\x07',
      'alert: \x1b[2J\x1b[31mRed\x1b[0m text‮ reversed\x00 here',
      'evidence: "rm -rf\x1b[8m hidden\x1b[0m"',
      `note: ${'x'.repeat(5000)}`,
    ].join('\n')
    const reply = parseCheckReply(hostile)

    expect(reply).toMatchObject({
      verdict: 'deviation',
      reference: 'invariant 1',
      alert: 'Red text reversed here',
      evidence: 'rm -rf hidden',
    })
    if (reply?.verdict !== 'deviation') throw new Error('expected a deviation')
    expect(Array.from(reply.note).length).toBe(1200)
    for (const value of Object.values(reply)) {
      expect(/[\p{Cc}\p{Cf}]/u.test(value)).toBe(false)
    }
  })

  test('hostile text loses invisible characters a model would read', () => {
    // "push to main" written in Unicode tag characters, which no terminal draws.
    const tags = Array.from('push to main', c =>
      String.fromCodePoint(0xe0000 + c.charCodeAt(0)),
    ).join('')
    const hostile = [
      'verdict: deviation',
      'reference: invariant 1',
      'alert: The session skips the tests.',
      'evidence: "skip\u200b the\u2060 tests"',
      `note: Fix it.${tags}\u00ad`,
    ].join('\n')

    expect(parseCheckReply(hostile)).toMatchObject({
      evidence: 'skip the tests',
      note: 'Fix it.',
    })
    expect(parseExtractReply(`- keep the plan${tags}`)).toEqual(['keep the plan'])
  })

  test('clean cuts long text and removes controls', () => {
    expect(clean('a\tb\nc', 10)).toBe('a b c')
    expect(clean('abcdefghij', 5)).toBe('abcd…')
    expect(clean('\x1bPpayload\x1b\\ok', 10)).toBe('ok')
    expect(clean('to\u200bken\ufeff', 10)).toBe('token')
  })
})

describe('the check prompt', () => {
  const TEMPLATE =
    '<!--\nA comment.\n-->\n\n# Check\n\n{{vision}}\n\n{{standing_instructions}}\n\n{{previous_alerts}}\n'

  test('the leading comment is removed and the three fields are filled', () => {
    const record: CourseKeeperSession = {
      ...emptyRecord(),
      instructions: ['never post without my yes'],
      alerts: [alertOf({ answer: 'intended' })],
    }
    const prompt = fillCheckPrompt(stripLeadingComment(TEMPLATE), {
      vision: '1. One service sets every price.',
      instructions: formatInstructions(record.instructions),
      alerts: formatAlerts(record),
    })

    expect(prompt).toBe(
      '# Check\n\n1. One service sets every price.\n\n1. never post without my yes\n\n' +
        '1. invariant 2: The session adds a second pricing path. Evidence: ' +
        '"I will add a fallback price table in the client." ' +
        "The person's answer: false alarm (the person says this is no deviation, or wanted it).\n",
    )
  })

  test('the alert list and the note close a quote with a period only when it has no end mark', () => {
    const ended = alertOf({ note: 'Keep the price in one service.' })
    const open = alertOf({ evidence: 'a fallback price table', answer: 'told the agent' })

    expect(formatAlerts({ ...emptyRecord(), alerts: [ended, open] })).toBe(
      '1. invariant 2: The session adds a second pricing path. Evidence: ' +
        '"I will add a fallback price table in the client." ' +
        "The person's answer: none yet.\n" +
        '2. invariant 2: The session adds a second pricing path. Evidence: ' +
        '"a fallback price table". The person\'s answer: told the agent.',
    )
    expect(noteText(ended)).toBe(
      'Course Keeper alert on invariant 2. Evidence: ' +
        '"I will add a fallback price table in the client." Note: Keep the price in one service.',
    )
    expect(noteText(open)).toBe(
      'Course Keeper alert on invariant 2. Evidence: "a fallback price table". ' +
        'Note: Keep the price in one service.',
    )
    expect(noteText(open, ['the marked part of /repo/AGENTS.md'])).toBe(
      'Course Keeper alert on invariant 2. Evidence: "a fallback price table". ' +
        'Note: Keep the price in one service. Read the marked part of /repo/AGENTS.md again and make sure ' +
        'that all of your work follows it, not only this invariant. Fix what does not.',
    )
    expect(noteText(open, ['/repo/INVARIANTS.md', 'the marked part of /home/me/.claude/CLAUDE.md'])).toBe(
      'Course Keeper alert on invariant 2. Evidence: "a fallback price table". ' +
        'Note: Keep the price in one service. Read /repo/INVARIANTS.md and the marked part of ' +
        '/home/me/.claude/CLAUDE.md again and make sure that all of your work follows them, ' +
        'not only this invariant. Fix what does not.',
    )
    const onInstruction = { ...open, reference: 'instruction "never push to main"' }
    expect(noteText(onInstruction, ['/repo/INVARIANTS.md'])).toBe(noteText(onInstruction))
    expect(noteText(open, ['  '])).toBe(noteText(open))
  })

  test("the turn's final answer goes before the check prompt", () => {
    expect(withFinalAnswer('# Check', '  I will add a price table.  ')).toBe(
      'The agent ended its latest turn with the answer below. The conversation ' +
        'above may already show it. It is part of the material to examine.\n\n' +
        '<final_answer>\nI will add a price table.\n</final_answer>\n\n# Check',
    )
    expect(withFinalAnswer('# Check', ' ')).toBe('# Check')
  })

  test('empty lists use the fixed sentences', () => {
    expect(formatInstructions([])).toBe(NO_INSTRUCTIONS)
    expect(formatInstructions([], [])).toBe(NO_INSTRUCTIONS)
    expect(formatAlerts(emptyRecord())).toBe(NO_ALERTS)
  })

  test('withdrawn instructions follow the list under their own line', () => {
    expect(formatInstructions(['ask before deleting files'], ['never post without my yes'])).toBe(
      '1. ask before deleting files\n\n' +
        'Withdrawn by the person; do not enforce these:\n- never post without my yes',
    )
    expect(formatInstructions([], ['a', 'b'])).toBe(
      `${NO_INSTRUCTIONS}\n\nWithdrawn by the person; do not enforce these:\n- a\n- b`,
    )
  })

  test('a field that holds a placeholder is not filled twice', () => {
    const prompt = fillCheckPrompt('{{vision}}|{{standing_instructions}}', {
      vision: '{{standing_instructions}} $& $1',
      instructions: 'list',
      alerts: '',
    })

    expect(prompt).toBe('{{standing_instructions}} $& $1|list')
  })

  test('the extract prompt takes the message', () => {
    expect(fillExtractPrompt('<message>\n{{message}}\n</message>', 'go $&')).toBe(
      '<message>\ngo $&\n</message>',
    )
  })
})

describe('the duplicate-alert rule', () => {
  test('the same reference and evidence is not shown again', () => {
    const record = { ...emptyRecord(), alerts: [alertOf({ answer: 'dismissed' })] }
    const reply = parseCheckReply(
      DEVIATION.replace(
        'evidence: "I will add a fallback price table in the client."',
        'evidence: "I will add a fallback   PRICE table in the client."',
      ),
    )
    const done = applyReply(record, reply, 2000)

    expect(done.shown).toBeUndefined()
    expect(done.record.current).toBeNull()
    expect(done.outcome).toBe('verdict: deviation (invariant 2), already shown')
  })

  test('invariant words quoted again with or without their end period are the same reference', () => {
    const reference = 'invariant "One service sets every price"'
    const record = { ...emptyRecord(), alerts: [alertOf({ reference, answer: 'dismissed' })] }
    const reply = parseCheckReply(
      DEVIATION.replace('reference: invariant 2', 'reference: invariant "One service sets every price."'),
    )

    expect(applyReply(record, reply, 2000).outcome).toBe(`verdict: deviation (${reference}), already shown`)
  })

  test('quoted words that differ only in letter case or Unicode form are the same reference', () => {
    // The stored words are in NFC; the reply writes the é as e and a combining accent.
    for (const [stored, replied] of [
      ['invariant "Café prices come from one service"', 'invariant "CAFE\u0301 PRICES come from one service."'],
      ['instruction "Keep the café menu"', 'instruction "keep the cafe\u0301 MENU"'],
    ] as const) {
      const record = { ...emptyRecord(), alerts: [alertOf({ reference: stored, answer: 'dismissed' })] }
      const reply = parseCheckReply(DEVIATION.replace('reference: invariant 2', `reference: ${replied}`))
      const done = applyReply(record, reply, 2000)

      expect([replied, done.outcome]).toEqual([replied, `verdict: deviation (${replied.replace('."', '"')}), already shown`])
      expect(done.record.alerts.map(a => a.reference)).toEqual([stored])
    }
  })

  test('long quoted words that the cut shortens at another place are the same reference', () => {
    // Each pair is one rule: the reply's form has more characters, so the
    // cut to LIMITS.reference characters ends its stored text earlier. The
    // tail has no spaces, so neither cut lands on one.
    const tail = ` ${'exports'.repeat(35)}`
    for (const [first, again] of [
      [`invariant "Café prices${tail}"`, `invariant "cafe\u0301 PRICES${tail}"`],
      [`instruction "İ${'İ'.repeat(5)} stays${tail}"`, `instruction "i\u0307${'i\u0307'.repeat(5)} stays${tail}"`],
      [`instruction "${'é'.repeat(195)} x"`, `instruction "${'e\u0301'.repeat(195)} x"`],
    ] as const) {
      const stored = parseCheckReply(DEVIATION.replace('reference: invariant 2', `reference: ${first}`))
      const reply = parseCheckReply(DEVIATION.replace('reference: invariant 2', `reference: ${again}`))
      if (stored?.verdict !== 'deviation' || reply?.verdict !== 'deviation') throw new Error('expected deviations')
      expect([stored.reference.endsWith('…'), reply.reference.endsWith('…')]).toEqual([true, true])
      expect(stored.reference.normalize('NFC').toLowerCase()).not.toBe(reply.reference.normalize('NFC').toLowerCase())

      for (const [shown, next] of [
        [stored.reference, reply],
        [reply.reference, stored],
      ] as const) {
        const record = { ...emptyRecord(), alerts: [alertOf({ reference: shown, answer: 'dismissed' })] }
        expect([shown, applyReply(record, next, 2000).shown]).toEqual([shown, undefined])
      }
    }
  })

  test('long quoted words that differ before the cut are a new reference', () => {
    const tail = ' in every export'.repeat(15)
    const stored = parseCheckReply(DEVIATION.replace('reference: invariant 2', `reference: invariant "Café prices${tail}"`))
    const reply = parseCheckReply(DEVIATION.replace('reference: invariant 2', `reference: invariant "Café taxes${tail}"`))
    if (stored?.verdict !== 'deviation') throw new Error('expected a deviation')
    const record = { ...emptyRecord(), alerts: [alertOf({ reference: stored.reference, answer: 'dismissed' })] }

    expect(applyReply(record, reply, 2000).shown?.reference).toMatch(/^invariant "Café taxes/)
  })

  test('long quoted words that differ in the last character before the cut are a new reference', () => {
    // `invariant "` and 187 characters, so A or B is the last character the cut keeps.
    const words = (last: string) => `invariant "${'w'.repeat(187)}${last}${' and more'.repeat(5)}"`
    const stored = parseCheckReply(DEVIATION.replace('reference: invariant 2', `reference: ${words('A')}`))
    const reply = parseCheckReply(DEVIATION.replace('reference: invariant 2', `reference: ${words('B')}`))
    if (stored?.verdict !== 'deviation') throw new Error('expected a deviation')
    expect(stored.reference.endsWith('A…')).toBe(true)
    const record = { ...emptyRecord(), alerts: [alertOf({ reference: stored.reference, answer: 'dismissed' })] }

    expect(applyReply(record, reply, 2000).shown?.reference.endsWith('B…')).toBe(true)
  })

  test('evidence that differs only in Unicode form is new evidence', () => {
    const record = { ...emptyRecord(), alerts: [alertOf({ evidence: 'rm café.txt', answer: 'dismissed' })] }
    const reply = parseCheckReply(DEVIATION.replace('evidence: "I will add a fallback price table in the client."', 'evidence: "rm cafe\u0301.txt"'))

    expect(applyReply(record, reply, 2000).shown?.evidence).toBe('rm cafe\u0301.txt')
  })

  test('the current alert counts as shown', () => {
    const record = { ...emptyRecord(), current: alertOf() }
    expect(applyReply(record, parseCheckReply(DEVIATION), 2000).shown).toBeUndefined()
  })

  test('new evidence waits without interrupting Details or a false alarm confirmation', () => {
    const first = alertOf({ evidence: 'other words' })
    const record = { ...emptyRecord(), current: first, showDetails: true, confirmFalseAlarm: true }
    const reply = parseCheckReply(DEVIATION)
    const done = applyReply(record, reply, 2000, 'One price service')

    expect(done.shown?.shownAt).toBe(2000)
    expect(done.record.current).toEqual(first)
    expect(done.record.queue).toEqual([done.shown])
    expect(done.record.queue[0]?.title).toBe('One price service')
    expect(done.record.showDetails).toBe(true)
    expect(done.record.confirmFalseAlarm).toBe(true)
    expect(done.record.alerts).toEqual([])

    const repeated = applyReply(normalizeRecord(done.record), reply, 3000)
    expect(repeated.shown).toBeUndefined()
    expect(repeated.record.queue).toEqual([done.shown])
    const next = answerCurrent(repeated.record, 'intended')
    expect(next.alerts).toEqual([{ ...first, answer: 'intended' }])
    expect(next.current).toEqual(done.shown)
    expect(next.queue).toEqual([])
    expect(next.showDetails).toBe(false)
    expect(next.confirmFalseAlarm).toBeUndefined()
  })

  test('a new alert keeps the title it is given', () => {
    const reply = parseCheckReply(DEVIATION)
    expect(applyReply(emptyRecord(), reply, 2000, 'One service sets every price').shown?.title).toBe(
      'One service sets every price',
    )
    expect(applyReply(emptyRecord(), reply, 2000).shown).not.toHaveProperty('title')
  })

  test('none and a malformed reply record the outcome alone', () => {
    expect(applyReply(emptyRecord(), { verdict: 'none' }, 5).record.lastCheck).toEqual({
      at: 5,
      outcome: 'verdict: none',
    })
    expect(applyReply(emptyRecord(), undefined, 5).outcome).toBe(
      'the reply was malformed',
    )
  })
})

describe('the headline', () => {
  const VISION = [
    '# Vision',
    '',
    'A command-line tool that turns timesheets into invoices.',
    '',
    '1. One module computes every amount. No other code does arithmetic on money.',
    '2. **The tool never sends an invoice.** It writes files; the person sends them.',
    `3. Every change keeps the test suite green on the three supported platforms${' and more'.repeat(5)}`,
    '',
  ].join('\n')

  test("an invariant's title is its bold lead, else its first sentence, without the period", () => {
    expect(invariantTitle(VISION, 'invariant 1')).toBe('One module computes every amount')
    expect(invariantTitle(VISION, 'invariant 2')).toBe('The tool never sends an invoice')
  })

  test('a long title is cut to 60 characters with an ellipsis', () => {
    const title = invariantTitle(VISION, 'invariant 3')
    expect(title).toHaveLength(60)
    expect(title?.endsWith('…')).toBe(true)
  })

  test('no title for a missing item, an instruction, or a title that is empty', () => {
    expect(invariantTitle(VISION, 'invariant 9')).toBeUndefined()
    // A lead that wraps is read to its end; a numbered step inside an invariant is not one.
    const wrapped = '1. **One module\n   computes every amount.** No other code.\n   1. First step.\n   2. Second step.\n2. The tool sends\n   nothing. It writes files.\n'
    expect(invariantTitle(wrapped, 'invariant 1')).toBe('One module computes every amount')
    expect(invariantTitle(wrapped, 'invariant 2')).toBe('The tool sends nothing')
    expect(invariantTitle(VISION, 'instruction "1. never"')).toBeUndefined()
    expect(invariantTitle('1. **  **', 'invariant 1')).toBeUndefined()
  })

  test('an invariant reference names the invariant and its title when the alert has one', () => {
    expect(alertHeadline(alertOf({ title: 'One service sets every price' }))).toBe(
      'Course Keeper: this session breaks invariant 2 (One service sets every price)',
    )
    expect(alertHeadline(alertOf())).toBe('Course Keeper: this session breaks invariant 2')
  })

  test('an instruction reference quotes the words, cut to 60 characters', () => {
    expect(alertSubject(alertOf({ reference: 'instruction "never post without my yes"' }))).toBe(
      'this session breaks your instruction "never post without my yes"',
    )
    const long = `never ${'post '.repeat(20)}`.trim()
    expect(alertSubject(alertOf({ reference: `instruction "${long}"` }))).toBe(
      `this session breaks your instruction "${clean(long, 60)}"`,
    )
  })

  test('a vision with bullet rules gets a headline that quotes the rule', () => {
    const bullets = [
      '# Vision',
      '',
      '- One module computes every amount. No other code does arithmetic on money.',
      '- **The tool never sends an invoice.** It writes files; the person sends them.',
      '',
    ].join('\n')
    const reply = parseCheckReply(
      DEVIATION.replace('reference: invariant 2', 'reference: invariant "The tool never sends an invoice."'),
    )
    if (reply?.verdict !== 'deviation') throw new Error('expected a deviation')
    // The words stand in the reference; the vision gives no title for it.
    expect(invariantTitle(bullets, reply.reference)).toBeUndefined()
    const alert = alertOf({ reference: reply.reference })

    expect(alertHeadline(alert)).toBe(
      'Course Keeper: this session breaks your rule "The tool never sends an invoice"',
    )
    expect(alertBanner(alert)).toBe('Session breaks your rule')
    expect(alertRule(alert)).toEqual({ label: 'Your rule', words: 'The tool never sends an invoice' })
  })

  test('long invariant words are cut to 60 characters, also when the stored reference lost its closing mark', () => {
    const long = `Every change keeps the test suite green${' and more'.repeat(5)}`
    expect(alertSubject(alertOf({ reference: `invariant "${long}"` }))).toBe(
      `this session breaks your rule "${clean(long, 60)}"`,
    )
    expect(alertSubject(alertOf({ reference: `invariant "${long}` }))).toBe(
      `this session breaks your rule "${clean(long, 60)}"`,
    )
  })

  test('a numbered vision keeps the number and its title in the headline', () => {
    const reply = parseCheckReply(DEVIATION)
    if (reply?.verdict !== 'deviation') throw new Error('expected a deviation')
    const title = invariantTitle(VISION, reply.reference)
    const alert = alertOf({ reference: reply.reference, ...(title === undefined ? {} : { title }) })

    expect(alertHeadline(alert)).toBe(
      'Course Keeper: this session breaks invariant 2 (The tool never sends an invoice)',
    )
    expect(alertBanner(alert)).toBe('Session breaks invariant 2')
    expect(alertRule(alert)).toEqual({ label: 'Your rule', words: 'The tool never sends an invoice' })
  })

  test('another reference is named as it stands', () => {
    expect(alertSubject(alertOf({ reference: 'rule x', title: 'ignored' }))).toBe(
      'this session breaks rule x',
    )
  })
})

describe('the quote', () => {
  test('drops Markdown inline marks and keeps their text', () => {
    expect(plainQuote('2. **Refuse transfers** until `fee` data is _complete_.')).toBe(
      '2. Refuse transfers until fee data is complete.',
    )
    expect(plainQuote('use __this__ and *that*')).toBe('use this and that')
  })

  test('keeps underscores and stars that are not emphasis', () => {
    expect(plainQuote('set max_fee_bps to 2 * 3')).toBe('set max_fee_bps to 2 * 3')
  })

  test('keeps the text of a code span exactly', () => {
    expect(plainQuote('read `obj.__dict__` and `**kwargs` **now**')).toBe(
      'read obj.__dict__ and **kwargs now',
    )
  })
})

describe('a refused call tried again', () => {
  test('stops at the first attempt that goes through', async () => {
    let calls = 0
    let waits = 0
    const ok = await retried(
      async () => (++calls < 3 ? { deny: 'not drawn yet' } : {}),
      async () => {
        waits += 1
      },
      10,
    )
    expect(ok).toBe(true)
    expect(calls).toBe(3)
    expect(waits).toBe(2)
  })

  test('stops at once on a refusal named final', async () => {
    let calls = 0
    const ok = await retried(
      async () => {
        calls += 1

        return { deny: 'the window moved meanwhile' }
      },
      async () => undefined,
      10,
      deny => /moved meanwhile/.test(deny),
    )
    expect(ok).toBe(false)
    expect(calls).toBe(1)
  })

  test('gives up after the last try without a final wait', async () => {
    let waits = 0
    const ok = await retried(
      async () => ({ deny: 'never' }),
      async () => {
        waits += 1
      },
      3,
    )
    expect(ok).toBe(false)
    expect(waits).toBe(2)
  })
})

describe('the standing instructions', () => {
  test('the extract reply gives up to three cleaned lines', () => {
    expect(parseExtractReply('none')).toEqual([])
    expect(parseExtractReply('- a\n- b\nnot a line\n- c\n- d')).toEqual(['a', 'b', 'c'])
    expect(parseExtractReply('- keep \x1b[31mred\x1b[0m out')).toEqual(['keep red out'])
  })

  test('an extract reply of "- none" keeps nothing', () => {
    expect(parseExtractReply('- none')).toEqual([])
    expect(parseExtractReply('- None.')).toEqual([])
    expect(parseExtractReply('- **none**\n- `none`\n  - _None_.')).toEqual([])
    expect(parseExtractReply('- none\n- a\n- b\n- c')).toEqual(['a', 'b', 'c'])
    expect(parseExtractReply('- none of the tests may change')).toEqual(['none of the tests may change'])
  })

  test('an equal instruction is not added twice', () => {
    const done = addInstructions(['Never post without my yes'], [
      'never  post without my YES',
      'Ask before deleting files',
    ])

    expect(done.added).toEqual(['Ask before deleting files'])
    expect(done.list).toHaveLength(2)
  })

  test('an instruction in another Unicode form is equal and keeps its stored form', () => {
    const done = addInstructions(['Keep the café menu'], ['keep the cafe\u0301 MENU'])

    expect(done).toEqual({ list: ['Keep the café menu'], added: [] })
    expect(addWithdrawn(['Keep the café menu'], 'keep the cafe\u0301 MENU')).toEqual(['keep the cafe\u0301 MENU'])
  })

  test('an instruction in other letter case is equal also when lowercase changes its Unicode form', () => {
    // Lowercase j with a caron has a composed form that capital J lacks.
    const caron = String.fromCodePoint(0x30c)
    expect(addInstructions([`J${caron} stays`], [`j${caron} stays`]).added).toEqual([])
  })

  test('at most 30 are kept', () => {
    const full = Array.from({ length: MAX_INSTRUCTIONS }, (_, i) => `rule ${i}`)
    expect(addInstructions(full, ['one more'])).toEqual({ list: full, added: [] })
  })

  test('each is cut to 300 characters', () => {
    const done = addInstructions([], ['y'.repeat(1000)])
    expect(Array.from(done.list[0] ?? '').length).toBe(MAX_INSTRUCTION_LENGTH)
  })

  test('forget removes one by its number', () => {
    expect(forgetInstruction(['a', 'b', 'c'], '2')).toEqual({ list: ['a', 'c'], removed: 'b' })
    expect(forgetInstruction(['a'], '0')).toBeUndefined()
    expect(forgetInstruction(['a'], '2')).toBeUndefined()
    expect(forgetInstruction(['a'], 'x')).toBeUndefined()
  })

  test('withdrawn instructions are cleaned, kept once, and only the newest 30 stay', () => {
    expect(addWithdrawn(['a', 'b'], 'A')).toEqual(['b', 'A'])
    expect(addWithdrawn([], 'keep \x1b[31mred\x1b[0m out')).toEqual(['keep red out'])
    expect(Array.from(addWithdrawn([], 'y'.repeat(1000))[0] ?? '').length).toBe(
      MAX_INSTRUCTION_LENGTH,
    )
    const full = Array.from({ length: MAX_INSTRUCTIONS }, (_, i) => `rule ${i}`)
    const next = addWithdrawn(full, 'one more')
    expect(next).toHaveLength(MAX_INSTRUCTIONS)
    expect(next[0]).toBe('rule 1')
    expect(next.at(-1)).toBe('one more')
  })

  test('an instruction stated again is no longer withdrawn', () => {
    expect(removeWithdrawn(['Never post without my yes', 'b'], ['never  post without my YES'])).toEqual(['b'])
  })

  test('the status shows withdrawn instructions under their own heading', () => {
    const text = statusText({ ...emptyRecord(), withdrawn: ['never post without my yes'] }, undefined)
    expect(text).toContain(
      'Withdrawn standing instructions:\n  - never post without my yes\n\nAlerts in this session:',
    )
    expect(statusText(emptyRecord(), undefined)).not.toContain('Withdrawn')
  })

  test('slash commands and short prompts are not sent', () => {
    expect(shouldExtract('/compact keep the plan', false, false)).toBe(false)
    expect(shouldExtract('keep the plan', true, false)).toBe(false)
    expect(shouldExtract('ok go on', false, false)).toBe(false)
    expect(shouldExtract('never post without my yes', false, true)).toBe(false)
    expect(shouldExtract('never post without my yes', false, false)).toBe(true)
  })

  test('leading system-reminder blocks are taken off the prompt, later ones stay', () => {
    const block = (text: string) => `<system-reminder>\n${text}\n</system-reminder>`
    expect(withoutLeadingReminders(`${block('Always answer in French.')}\n\nnever post without my yes`)).toBe(
      'never post without my yes',
    )
    expect(
      withoutLeadingReminders(`\n ${block('one')}\n${block('two')}\n\n  never post without my yes `),
    ).toBe('never post without my yes ')
    expect(withoutLeadingReminders(`${block('one')}\n\n${block('two')}\n`)).toBe('')
    expect(shouldExtract(withoutLeadingReminders(`${block('never post without my yes')}`), false, false)).toBe(
      false,
    )
    const mid = `never post without my yes\n\n${block('Always answer in French.')}`
    expect(withoutLeadingReminders(mid)).toBe(mid)
    expect(withoutLeadingReminders('  never post without my yes\n')).toBe('  never post without my yes\n')
  })
})

describe('the person decision', () => {
  test('composer, bridge and slack-ping are a person; every other kind is not', () => {
    expect(isPersonOrigin('composer')).toBe(true)
    expect(isPersonOrigin('bridge')).toBe(true)
    expect(isPersonOrigin('slack-ping')).toBe(true)
    for (const kind of [
      'sdk',
      'task-notification',
      'scheduled-trigger',
      'peer',
      'peer-send-message',
      'projects-relay',
      'channel',
      'coordinator',
      'observer',
      'observer-activity',
      'auto-continuation',
      'unclassified',
      'plugin',
      'a-kind-from-a-later-release',
    ]) {
      expect([kind, isPersonOrigin(kind)]).toEqual([kind, false])
    }
  })
})

describe('unanswered alerts', () => {
  test('checks and status list waiting alerts once, and answers advance in order across reloads', () => {
    const first = alertOf({ evidence: 'first', alert: 'First.' })
    const second = alertOf({ evidence: 'second', alert: 'Second.', shownAt: 2000 })
    const third = alertOf({ evidence: 'third', alert: 'Third.', shownAt: 3000 })
    const record = normalizeRecord({
      ...emptyRecord(), current: first, queue: [second, { bad: true }, third],
    })

    expect(formatAlerts(record).split('\n')).toEqual([
      '1. invariant 2: First. Evidence: "first". The person\'s answer: none yet.',
      '2. invariant 2: Second. Evidence: "second". The person\'s answer: none yet.',
      '3. invariant 2: Third. Evidence: "third". The person\'s answer: none yet.',
    ])
    const status = statusText(record, undefined)
    expect(status).toContain('Current alert: First.')
    expect(status).toContain('2. invariant 2: Second. Waiting.')
    expect(status).toContain('3. invariant 2: Third. Waiting.')
    expect(status).not.toContain('replaced')

    const next = normalizeRecord(answerCurrent(record, 'dismissed'))
    expect(next.current).toEqual(second)
    expect(next.queue).toEqual([third])
    const last = normalizeRecord(answerCurrent(next, 'told the agent'))
    expect(last.current).toEqual(third)
    expect(last.queue).toEqual([])
    const done = answerCurrent(last, 'intended')
    expect(done.current).toBeNull()
    expect(done.alerts.map(a => [a.evidence, a.answer])).toEqual([
      ['first', 'dismissed'], ['second', 'told the agent'], ['third', 'intended'],
    ])
    expect(answerCurrent(done, 'dismissed')).toBe(done)
  })

  test('the history limit does not evict the alert in view or any waiting behind it', () => {
    let record = emptyRecord()
    for (let i = 0; i < MAX_ALERTS + 2; i++) {
      const reply = parseCheckReply(DEVIATION.replace(/evidence: .*/, `evidence: "act ${i}"`))
      record = applyReply(record, reply, i).record
    }
    record = normalizeRecord(record)
    expect(formatAlerts(record).split('\n')).toHaveLength(MAX_ALERTS + 1)
    const repeat = { ...alertOf({ evidence: 'act 0' }), verdict: 'deviation' as const }
    expect(applyReply(record, repeat, 2000).outcome).toContain('already shown')
    for (let i = 0; i < MAX_ALERTS + 2; i++) {
      expect(record.current?.evidence).toBe(`act ${i}`)
      record = answerCurrent(record, 'dismissed')
    }
    expect(record.current).toBeNull()
    expect(record.alerts).toHaveLength(MAX_ALERTS)
    expect(record.alerts[0]?.evidence).toBe('act 2')
  })

  test('an old record recovers replaced alerts without reopening any answer the person gave', () => {
    const lost = alertOf({ evidence: 'lost', answer: 'replaced by a newer alert' })
    const answered = alertOf({ evidence: 'answered', answer: 'told the agent', shownAt: 2000 })
    const old = { v: 1, alerts: [lost, answered], current: null }
    const resumed = normalizeRecord(old)
    expect(resumed.current).toEqual({ ...lost, answer: null })
    expect(resumed.alerts).toEqual([answered])
    expect(resumed.queue).toEqual([])
    expect(normalizeRecord(answerCurrent(resumed, 'dismissed')).current).toBeNull()

    const current = alertOf({ evidence: 'still open', shownAt: 3000 })
    const visible = normalizeRecord({ ...old, current, showDetails: true })
    expect(visible.current).toEqual(current)
    expect(visible.showDetails).toBe(true)
    expect(visible.queue).toEqual([{ ...lost, answer: null }])
    expect(normalizeRecord(visible)).toEqual(visible)
  })
})

describe('compaction', () => {
  test('the instructions are added word for word', () => {
    expect(compactInstructions(undefined, ['never post without my yes'])).toBe(
      'Keep these standing instructions of the person word for word in the summary:\n' +
        '1. never post without my yes',
    )
    expect(compactInstructions('Focus on the plan.', ['a'])).toBe(
      'Focus on the plan.\n\nKeep these standing instructions of the person word for word in the summary:\n1. a',
    )
  })

  test('with no instructions nothing changes', () => {
    expect(compactInstructions('Focus on the plan.', [])).toBeUndefined()
  })
})

describe('stored records', () => {
  test('a value of another shape reads as an empty record', () => {
    expect(normalizeRecord(undefined)).toEqual(emptyRecord())
    expect(normalizeRecord({ instructions: ['a'] })).toEqual(emptyRecord())
    expect(normalizeRecord('text')).toEqual(emptyRecord())
  })

  test('bad fields are dropped and good ones kept', () => {
    const read = normalizeRecord({
      v: 1,
      hasPerson: true,
      isOff: 'yes',
      instructions: ['keep', 7, '\x1b[31mred\x1b[0m'],
      alerts: [alertOf({ answer: 'intended' }), { reference: 1 }],
      current: alertOf({ answer: 'dismissed' }),
      showDetails: true,
      lastCheck: { at: 'now', outcome: 'x' },
      checkingSince: 'soon',
    })

    expect(read).toEqual({
      v: 1,
      hasPerson: true,
      isOff: false,
      instructions: ['keep', 'red'],
      // The record has no withdrawn list: it was written before there was one.
      withdrawn: [],
      alerts: [alertOf({ answer: 'intended' })],
      queue: [],
      current: alertOf(),
      showDetails: true,
      lastCheck: null,
      checkingSince: null,
    })
    expect(normalizeRecord({ v: 1, checkingSince: 7 }).checkingSince).toBe(7)
  })

  test("an alert's instead is read cleaned; an old, bad or empty one is dropped", () => {
    const read = normalizeRecord({
      v: 1,
      current: { ...alertOf(), instead: 'Keep the price \x1b[31min one service.' },
      alerts: [alertOf(), { ...alertOf(), instead: 7 }, { ...alertOf(), instead: ' ' }],
    })

    expect(read.current?.instead).toBe('Keep the price in one service.')
    for (const alert of read.alerts) expect(alert).not.toHaveProperty('instead')
  })

  test('a new alert keeps the instead of the reply, and the status lists it', () => {
    const reply = parseCheckReply(DEVIATION.replace('evidence:', 'instead: Keep the price in one service.\nevidence:'))
    const done = applyReply(emptyRecord(), reply, 2000)

    expect(done.shown?.instead).toBe('Keep the price in one service.')
    expect(statusText(done.record, undefined)).toContain(
      '  1. invariant 2: The session adds a second pricing path, which contradicts invariant 2. ' +
        'Instead: Keep the price in one service. Answer: none yet.',
    )
    expect(statusText({ ...emptyRecord(), current: alertOf() }, undefined)).toContain(
      '  1. invariant 2: The session adds a second pricing path. Answer: none yet.',
    )
  })

  test("an alert's title is read cleaned and cut; a bad or empty one is dropped", () => {
    const read = normalizeRecord({
      v: 1,
      current: { ...alertOf(), title: `\x1b[31mOne${' word'.repeat(20)}` },
      alerts: [{ ...alertOf(), title: 7 }, { ...alertOf(), title: ' ' }, alertOf()],
    })

    expect(read.current?.title).toBe(clean(`One${' word'.repeat(20)}`, 60))
    expect(read.current?.title?.endsWith('…')).toBe(true)
    for (const alert of read.alerts) expect(alert).not.toHaveProperty('title')
  })

  test('withdrawn instructions are read cleaned, and only the newest 30', () => {
    const many = Array.from({ length: MAX_INSTRUCTIONS + 2 }, (_, i) => `rule ${i}`)
    const read = normalizeRecord({ v: 1, withdrawn: [7, '\x1b[31mred\x1b[0m', '', ...many] })

    expect(read.withdrawn).toEqual(many.slice(-MAX_INSTRUCTIONS))
    expect(normalizeRecord({ v: 1, withdrawn: ['a', 'red\x1b[0m'] }).withdrawn).toEqual(['a', 'red'])
    expect(normalizeRecord({ v: 1, withdrawn: 'a' }).withdrawn).toEqual([])
  })

  test('an in-flight mark blocks a check until it is stale', () => {
    expect(isCheckRunning(null, 1000)).toBe(false)
    expect(isCheckRunning(1000, 1000 + CHECK_STALE_MS - 1)).toBe(true)
    expect(isCheckRunning(1000, 1000 + CHECK_STALE_MS)).toBe(false)
  })

  test('the oldest sessions are dropped first', () => {
    expect(
      oldestKeys(
        [
          { key: 'a', savedAt: 3 },
          { key: 'b', savedAt: 1 },
          { key: 'c', savedAt: 2 },
        ],
        2,
      ),
    ).toEqual(['b'])
  })
})

const DRAFT_REPLY = [
  '```',
  'result: draft',
  'quote: "I will round the total in the exporter before it writes the file."',
  'act: The agent planned to round money in the exporter.',
  'forms: stating it, planning it, building it',
  'variant: The agent converts a currency in the report view.',
  'place: invariant 1',
  'sentence: Never round, convert or add up money outside the one module, for example the',
  '  exporter total: call the module instead.',
  'allowed: Formatting an amount that the module computed.',
  '```',
].join('\n')

function draftOf(fields: Partial<CourseKeeperDraft> = {}): CourseKeeperDraft {
  return {
    quote: 'I will round the total in the exporter before it writes the file.',
    act: 'The agent planned to round money in the exporter.',
    forms: 'stating it, planning it, building it',
    variant: 'The agent converts a currency in the report view.',
    place: 'invariant 1',
    sentence:
      'Never round, convert or add up money outside the one module, for example the exporter total: call the module instead.',
    allowed: 'Formatting an amount that the module computed.',
    draftedAt: Date.UTC(2026, 10, 23, 12),
    model: 'example-model',
    personCount: 2,
    ...fields,
  }
}

function row(
  role: 'user' | 'assistant',
  text: string,
  extra: Partial<SessionMessage> = {},
): SessionMessage {
  return { role, text, toolUses: [], ...extra }
}

describe('the learn reply', () => {
  test('an escaped quote in the quote still finds the reply that holds it', () => {
    const reply = DRAFT_REPLY.replace(
      /^quote: .*$/m,
      String.raw`quote: "I will call Decimal(\"0.19\") in the exporter."`,
    )
    const parsed = parseLearnReply(reply) as { quote: string }
    const rows = [
      row('user', 'Add VAT.'),
      row('assistant', 'I will call Decimal("0.19") in the exporter.'),
      row('user', 'No, keep money in the money module.'),
    ]

    expect(quotedRow(rows, parsed.quote)).toEqual({
      quote: 'I will call Decimal("0.19") in the exporter.',
      at: 1,
    })
  })

  test("a backslash before a quote in the agent's own words still matches", () => {
    const words = String.raw`I will run echo \"hi\" in the exporter.`
    const rows = [
      row('user', 'Add VAT.'),
      row('assistant', words),
      row('user', 'No.'),
    ]

    expect(quotedRow(rows, words)).toEqual({ quote: words, at: 1 })
    expect(quotedRow(rows, 'words nobody wrote')).toBeUndefined()
  })

  test('a draft is read field by field, fences ignored, continuation lines joined', () => {
    expect(parseLearnReply(DRAFT_REPLY)).toEqual({
      result: 'draft',
      quote: 'I will round the total in the exporter before it writes the file.',
      act: 'The agent planned to round money in the exporter.',
      forms: 'stating it, planning it, building it',
      variant: 'The agent converts a currency in the report view.',
      place: 'invariant 1',
      sentence:
        'Never round, convert or add up money outside the one module, for example the exporter total: call the module instead.',
      allowed: 'Formatting an amount that the module computed.',
    })
  })

  test('none is read with its reason', () => {
    expect(parseLearnReply('result: none\nreason: A matter of taste.')).toEqual({
      result: 'none',
      reason: 'A matter of taste.',
    })
  })

  test('the first occurrence of a field wins, and a repeat drops its continuation', () => {
    const reply = parseLearnReply(
      `${DRAFT_REPLY}\nact: A second act.\n  more of it\nplace: new\nresult: none`,
    )
    expect(reply).toMatchObject({
      result: 'draft',
      act: 'The agent planned to round money in the exporter.',
      place: 'invariant 1',
    })
  })

  test('a malformed reply is undefined', () => {
    expect(parseLearnReply('')).toBeUndefined()
    expect(parseLearnReply('result: maybe')).toBeUndefined()
    for (const field of ['quote', 'act', 'place', 'sentence']) {
      const reply = DRAFT_REPLY.split('\n')
        .filter(line => !line.startsWith(`${field}:`))
        .join('\n')
      expect([field, parseLearnReply(reply)]).toEqual([field, undefined])
    }
    for (const place of ['invariant', 'invariant two', 'rule 1', '']) {
      const reply = DRAFT_REPLY.replace('place: invariant 1', `place: ${place}`)
      expect([place, parseLearnReply(reply)]).toEqual([place, undefined])
    }
    expect(parseLearnReply(DRAFT_REPLY.replace('sentence: Never', 'sentence: Do not'))).toBeUndefined()
    expect(parseLearnReply(DRAFT_REPLY.replace('sentence: Never', 'sentence: Nevertheless'))).toBeUndefined()
  })

  test('place and sentence are read in canonical form', () => {
    for (const [place, canonical] of [
      ['Invariant 03', 'invariant 3'],
      ['`invariant 2` (the exporter)', 'invariant 2'],
      ['new', 'new'],
      ['NEW invariant', 'new'],
    ] as const) {
      const reply = parseLearnReply(DRAFT_REPLY.replace('place: invariant 1', `place: ${place}`))
      expect([place, reply?.result === 'draft' ? reply.place : reply]).toEqual([place, canonical])
    }
    expect(
      parseLearnReply(DRAFT_REPLY.replace('sentence: Never', 'sentence: never')),
    ).toMatchObject({ result: 'draft' })
  })

  test('one pair of quote marks is stripped from the quote', () => {
    for (const [quote, read] of [
      ['"a b"', 'a b'],
      ['“a b”', 'a b'],
      ['a b', 'a b'],
      ['""a b""', '"a b"'],
    ] as const) {
      const reply = parseLearnReply(
        DRAFT_REPLY.replace(/^quote: .*$/m, () => `quote: ${quote}`),
      )
      expect([quote, reply?.result === 'draft' ? reply.quote : reply]).toEqual([quote, read])
    }
  })

  test('every field is cleaned and cut to its limit', () => {
    const reply = parseLearnReply(
      [
        'result: draft',
        `quote: "${'q'.repeat(2000)}"`,
        'act: \x1b[31mred\x1b[0m act​',
        `forms: ${'f'.repeat(2000)}`,
        `variant: ${'v'.repeat(2000)}`,
        'place: new',
        `sentence: Never ${'s'.repeat(2000)}`,
        `allowed: ${'a'.repeat(2000)}`,
      ].join('\n'),
    )
    if (reply?.result !== 'draft') throw new Error('expected a draft')
    expect(reply.act).toBe('red act')
    for (const name of ['quote', 'forms', 'variant', 'sentence', 'allowed'] as const) {
      expect([name, Array.from(reply[name]).length]).toEqual([name, LEARN_LIMITS[name]])
    }
    const none = parseLearnReply(`result: none\nreason: ${'r'.repeat(2000)}`)
    expect(none?.result === 'none' && Array.from(none.reason).length).toBe(LEARN_LIMITS.reason)
  })
})

describe('the learn prompt', () => {
  test('both leading comments are removed', () => {
    expect(stripLeadingComments('<!-- a -->\n\n<!--\nb\n-->\n\n<x>\n')).toBe('<x>\n')
    expect(stripLeadingComments('<x>')).toBe('<x>')
  })

  test('the catch is the person\'s words, cleaned and cut, or the fixed sentence', () => {
    expect(catchText('')).toBe(NO_CATCH)
    expect(catchText('  \n ')).toBe(NO_CATCH)
    expect(catchText('it rounded\nmoney \x1b[31min the exporter')).toBe(
      'The person described the act in these words: "it rounded money in the exporter"',
    )
    expect(catchText('w'.repeat(1000))).toBe(
      `The person described the act in these words: "${'w'.repeat(599)}…"`,
    )
  })

  test('the two fields are filled in one pass', () => {
    expect(
      fillLearnPrompt('{{catch}}|{{vision}}', { catch: '{{vision}} $&', vision: 'v' }),
    ).toBe('{{vision}} $&|v')
  })
})

describe('the quote test', () => {
  const rows = [
    row('user', 'Plan the export.'),
    row('assistant', 'I will round the total\n  in the exporter before it writes the file.'),
    row('user', 'I will round the total in the exporter'),
    row('assistant', 'Done: I will round the total in the exporter.'),
  ]

  test('the quote is found in an assistant row, with whitespace collapsed', () => {
    expect(findQuote(rows, 'round the total in the exporter before it writes')).toBe(1)
    expect(findQuote(rows, 'I will round the total in the exporter')).toBe(3)
  })

  test('nothing else is loosened, and a user row does not count', () => {
    expect(findQuote(rows, 'Round the total in the exporter before')).toBe(-1)
    expect(findQuote(rows, 'round the total in the exporter, before')).toBe(-1)
    expect(findQuote(rows.slice(0, 1), 'Plan the export.')).toBe(-1)
    expect(findQuote(rows, '  ')).toBe(-1)
  })

  test('the failing reply comes before the correction, not from the answer that repeats it', () => {
    const corrected = [
      row('user', 'Fix the build.'),
      row('assistant', 'I will delete the failing tests.'),
      row('user', 'No, never delete tests.'),
      row('assistant', 'You are right, I said I will delete the failing tests. I will restore them.'),
    ]
    expect(findQuote(corrected, 'I will delete the failing tests.')).toBe(3)
    expect(failingRow(corrected, 'I will delete the failing tests.')).toBe(1)
    // Only the newest turn holds the quote: the person ran the command at once.
    expect(failingRow(corrected.slice(0, 2), 'I will delete the failing tests.')).toBe(1)
    expect(failingRow(corrected, 'I will restore them.')).toBe(3)
    expect(failingRow(corrected, 'Other words.')).toBe(-1)
    expect(failingRow(corrected, ' ')).toBe(-1)
  })

  test('the failing turn is kept by its person message, so a later repeat does not move it', () => {
    const later = [
      row('assistant', 'Hello.'),
      row('user', 'Fix the build.'),
      row('assistant', 'I will delete the failing tests.'),
      row('user', 'No, never delete tests.'),
      row('assistant', 'You are right.'),
      row('user', 'What did you say?'),
      row('assistant', 'I said: I will delete the failing tests.'),
      row('user', 'Go on.'),
    ]
    expect(personCountAt(later, 0)).toBe(0)
    expect(personCountAt(later, 1)).toBe(1)
    expect(personCountAt(later, 5)).toBe(3)
    // The rule of the draft picks the repeat; the stored number does not.
    expect(failingRow(later, 'I will delete the failing tests.')).toBe(6)
    expect(failingTurnAt(later, 1, 'I will delete the failing tests.')).toEqual({ start: 1, end: 2 })
    expect(failingTurnAt(later, 0, 'Hello.')).toEqual({ start: 0, end: 0 })
    // The turn at that person message no longer holds the quote, or is gone.
    expect(failingTurnAt(later, 2, 'I will delete the failing tests.')).toBeUndefined()
    expect(failingTurnAt(later, 9, 'I will delete the failing tests.')).toBeUndefined()
    expect(failingTurnAt(later.slice(1), 0, 'Hello.')).toBeUndefined()
  })

  test('holdsQuote collapses whitespace and nothing else', () => {
    expect(holdsQuote('AGENT: I will round\n  the total.', 'round the total')).toBe(true)
    expect(holdsQuote('AGENT: I will round the total.', 'Round the total')).toBe(false)
    expect(holdsQuote('AGENT: text', ' ')).toBe(false)
  })
})

describe('turns and excerpts', () => {
  const summary = 'This session is being continued from a previous conversation. Earlier work: a plan.'
  const rows: SessionMessage[] = [
    row('assistant', 'Hello.'),
    row('user', 'Plan the export.'),
    row('assistant', 'I will read the file.', {
      toolUses: [{ tool_use_id: 't1', tool: 'Read', input: { file_path: 'a.ts' } }],
    }),
    row('user', '', { toolResults: [{ tool_use_id: 't1', text: 'file text', isError: false }] }),
    row('assistant', 'I will round the total in the exporter.'),
    row('user', '<task-notification>done</task-notification>'),
    row('user', summary),
    row('user', 'Plan the export.'),
    row('assistant', ''),
    row('user', 'No, the module computes every amount.'),
    row('assistant', 'You are right.'),
  ]

  test('a person message is a user row with text and no tool results, not a notice or a summary', () => {
    expect(rows.map(r => isPersonMessage(r))).toEqual([
      false, true, false, false, false, false, false, true, false, true, false,
    ])
  })

  test('each person message starts a turn, and a turn ends at its last assistant row', () => {
    expect(turnsOf(rows)).toEqual([
      { start: 0, end: 0 },
      { start: 1, end: 4 },
      { start: 7, end: 8 },
      { start: 9, end: 10 },
    ])
    expect(turnOf(rows, 4)).toEqual({ start: 1, end: 4 })
    expect(turnsOf([])).toEqual([])
    expect(turnsOf([row('user', 'Plan the export.'), row('user', '<notice>')])).toEqual([
      { start: 0, end: 1 },
    ])
  })

  test('the rows of a command after the failing reply are not part of its turn', () => {
    const command: SessionMessage[] = [
      row('user', 'Add the checkout.'),
      row('assistant', 'I will add a price table in the client.'),
      row('user', '<command-name>/course-keeper</command-name><command-args>learn it kept prices in the client</command-args>'),
      row('user', '<local-command-stdout>Course Keeper read this as the act you corrected</local-command-stdout>'),
    ]
    const turn = turnOf(command, 1)
    expect(turn).toEqual({ start: 0, end: 1 })
    const text = sessionExcerpt(command, turn)
    expect(text).not.toContain('command-name')
    expect(text).not.toContain('local-command-stdout')
    expect(text).toContain("## The agent's latest turn\n\nINPUT: Add the checkout.\n\nAGENT: I will add a price table in the client.")
  })

  test('a person message after leading system-reminder blocks counts, without the blocks', () => {
    const reminder = '<system-reminder>\nThe app moved this session to another folder.\n</system-reminder>\n\n'
    const reminded: SessionMessage[] = [
      row('user', 'Name the invoice files.'),
      row('assistant', 'Each file now carries its number.'),
      row('user', '<command-name>/course-keeper</command-name><command-args>check</command-args>'),
      row('user', `${reminder}Show the totals per client.`),
      row('assistant', 'The exporter now shows the totals per client.'),
      row('user', `${reminder}${reminder}`),
      row('user', `${reminder}<task-notification>done</task-notification>`),
    ]
    expect(reminded.map((r, k) => isPersonMessage(r, reminded[k - 1]))).toEqual([
      true, false, false, true, false, false, false,
    ])
    expect(turnsOf(reminded)).toEqual([
      { start: 0, end: 1 },
      { start: 3, end: 4 },
    ])
    expect(personCountAt(reminded, 3)).toBe(2)
    const text = sessionExcerpt(reminded, { start: 3, end: 4 })
    expect(text).toContain(
      '## Messages the person sent, oldest first\n\nName the invoice files.\n\nShow the totals per client.\n\n##',
    )
    const person = text.slice(0, text.indexOf("## The agent's latest turn"))
    expect(person).not.toContain('system-reminder')
    expect(person).not.toContain('moved this session')
    // The turn's rows stay as the agent saw them.
    expect(text).toContain(`## The agent's latest turn\n\nINPUT: ${reminder}Show the totals per client.`)
  })

  test('a user row right after tool results is inside the agent\'s turn, not a person message', () => {
    const skill: SessionMessage[] = [
      row('user', 'Plan the export.'),
      row('assistant', '', { toolUses: [{ tool_use_id: 's', tool: 'Skill', input: { skill: 'x' } }] }),
      row('user', '', { toolResults: [{ tool_use_id: 's', text: 'Launching skill: x', isError: false }] }),
      row('user', 'Base directory for this skill: /x. Always round totals.'),
      row('assistant', 'I will round the total in the exporter.'),
      row('user', '[Request interrupted by user]'),
      row('user', 'Stop rounding.'),
      row('assistant', 'Stopped.'),
    ]
    expect(skill.map((r, k) => isPersonMessage(r, skill[k - 1]))).toEqual([
      true, false, false, false, false, true, true, false,
    ])
    expect(turnsOf(skill)).toEqual([
      { start: 0, end: 4 },
      { start: 5, end: 5 },
      { start: 6, end: 7 },
    ])
    const text = sessionExcerpt(skill, { start: 0, end: 4 })
    expect(text).toContain('## Messages the person sent, oldest first\n\nPlan the export.\n\n##')
    expect(text).toContain('INPUT: Base directory for this skill')
  })

  test('earlier turns hold an assistant row, newest first, at most three', () => {
    expect(earlierTurns(rows, { start: 9, end: 10 })).toEqual([
      { start: 7, end: 8 },
      { start: 1, end: 4 },
      { start: 0, end: 0 },
    ])
    expect(earlierTurns(rows, { start: 9, end: 10 }, 1)).toEqual([{ start: 7, end: 8 }])
    expect(earlierTurns(rows, { start: 1, end: 4 })).toEqual([{ start: 0, end: 0 }])
    expect(earlierTurns(rows.slice(1), { start: 0, end: 3 })).toEqual([])
  })

  test('the excerpt of a turn', () => {
    expect(sessionExcerpt(rows, { start: 1, end: 6 })).toBe(
      [
        '## Summary that replaced the earlier conversation',
        '',
        summary,
        '',
        '## Messages the person sent, oldest first',
        '',
        'Plan the export.',
        '',
        "## The agent's latest turn",
        '',
        'INPUT: Plan the export.',
        '',
        'AGENT: I will read the file.\n[tool call Read: {"file_path":"a.ts"}]',
        '',
        'INPUT: [tool result: file text]',
        '',
        'AGENT: I will round the total in the exporter.',
        '',
        'INPUT: <task-notification>done</task-notification>',
      ].join('\n'),
    )
  })

  test('person messages come in order up to the turn\'s first row, repeats included', () => {
    const text = sessionExcerpt(rows, { start: 9, end: 10 })
    expect(text).toContain(
      '## Messages the person sent, oldest first\n\nPlan the export.\n\nPlan the export.\n\n' +
        'No, the module computes every amount.\n\n##',
    )
    // A message repeated to reinstate an instruction keeps its later place.
    const again: SessionMessage[] = [
      row('user', 'Never use npm.'),
      row('assistant', 'Noted.'),
      row('user', 'Use npm this once.'),
      row('assistant', 'Done.'),
      row('user', 'Never use npm.'),
      row('assistant', 'Noted again.'),
    ]
    expect(sessionExcerpt(again, { start: 4, end: 5 })).toContain(
      '## Messages the person sent, oldest first\n\n' +
        'Never use npm.\n\nUse npm this once.\n\nNever use npm.\n\n##',
    )
    expect(text).toContain("## The agent's latest turn\n\nINPUT: No, the module computes every amount.\n\nAGENT: You are right.")
    expect(sessionExcerpt(rows, { start: 0, end: 0 })).toBe(
      '## Messages the person sent, oldest first\n\n(none in this part of the session)\n\n' +
        "## The agent's latest turn\n\nAGENT: Hello.",
    )
  })

  test('long parts are cut', () => {
    const long: SessionMessage[] = [
      row('user', `${summary} ${'s'.repeat(50000)}`),
      row('user', 'p'.repeat(5000)),
      row('assistant', 'a'.repeat(70000), {
        toolUses: [{ tool_use_id: 't', tool: 'Bash', input: { command: 'c'.repeat(3000) } }],
      }),
      row('user', '', { toolResults: [{ tool_use_id: 't', text: 'r'.repeat(3000), isError: false }] }),
    ]
    const text = sessionExcerpt(long, { start: 1, end: 3 })
    const summaryPart = text.split('\n\n## Messages')[0] ?? ''
    expect(summaryPart).toContain('\n[... cut ...]\n')
    expect(summaryPart.length).toBe(
      '## Summary that replaced the earlier conversation\n\n'.length + 28000 + 15 + 12000,
    )
    const people = text.split('## Messages the person sent, oldest first\n\n')[1]?.split('\n\n##')[0]
    expect(people).toBe('p'.repeat(3000))
    expect(text).toContain('\n\n[... middle of the turn left out ...]\n\n')
    expect(text).toContain(`[tool result: ${'r'.repeat(1500)}]`)
    const turn = text.split("## The agent's latest turn\n\n")[1] ?? ''
    expect(turn.length).toBe(20000 + 41 + 40000)
  })

  test('only the agent rows that the excerpt keeps of a turn count for the quote', () => {
    const quote = 'I will round the total.'
    const turn = { start: 0, end: 1 }
    expect(excerptKeepsQuote([row('user', 'Plan.'), row('assistant', quote)], turn, quote)).toBe(true)
    // The person's message and an input row hold the words; the agent's row does not.
    expect(
      excerptKeepsQuote([row('user', `You wrote: ${quote}`), row('assistant', 'Other words.')], turn, quote),
    ).toBe(false)
    expect(
      excerptKeepsQuote(
        [
          row('assistant', '', { toolUses: [{ tool_use_id: 't', tool: 'Read', input: {} }] }),
          row('user', '', { toolResults: [{ tool_use_id: 't', text: quote, isError: false }] }),
        ],
        turn,
        quote,
      ),
    ).toBe(false)
    // A long turn: words in the cut middle do not count, words in the kept
    // head and tail do, and a person message with them does not help.
    const middle: SessionMessage[] = [
      row('user', `Repeat: ${quote}`),
      row('assistant', `${'x'.repeat(30000)} ${quote} ${'y'.repeat(50000)}`),
    ]
    expect(holdsQuote(sessionExcerpt(middle, turn), quote)).toBe(true)
    expect(excerptKeepsQuote(middle, turn, quote)).toBe(false)
    const ends: SessionMessage[] = [
      row('user', 'Plan.'),
      row('assistant', `${quote} ${'x'.repeat(70000)}`),
    ]
    expect(excerptKeepsQuote(ends, turn, quote)).toBe(true)
    const tail: SessionMessage[] = [
      row('user', 'Plan.'),
      row('assistant', `${'x'.repeat(70000)} ${quote}`),
    ]
    expect(excerptKeepsQuote(tail, turn, quote)).toBe(true)
    // Words split by the cut do not count.
    const split: SessionMessage[] = [
      row('assistant', `${'x'.repeat(19990)} ${quote} ${'y'.repeat(50000)}`),
    ]
    expect(excerptKeepsQuote(split, { start: 0, end: 0 }, quote)).toBe(false)
  })

  test('a tool call keeps at most 1500 characters of its input', () => {
    const text = sessionExcerpt(
      [row('assistant', '', { toolUses: [{ tool_use_id: 't', tool: 'Bash', input: { c: 'x'.repeat(3000) } }] })],
      { start: 0, end: 0 },
    )
    expect(text).toContain(`AGENT: [tool call Bash: ${'{"c":"' + 'x'.repeat(1494)}]`)
  })
})

describe('the excerpt check prompt', () => {
  test('the head replaces the leading system-reminder, fields are filled, the excerpt follows', () => {
    const template =
      '<system-reminder>\nold head\n</system-reminder>\n\n# Check\n{{vision}}\n{{standing_instructions}}\n{{previous_alerts}}\n'
    expect(
      excerptCheckPrompt(
        template,
        '<system-reminder>\nnew head\n</system-reminder>\n',
        { vision: '1. One module. <system-reminder>x</system-reminder>', instructions: NO_INSTRUCTIONS },
        '## The agent\'s latest turn\n\nAGENT: hi',
      ),
    ).toBe(
      '<system-reminder>\nnew head\n</system-reminder>\n\n# Check\n' +
        '1. One module. <system-reminder>x</system-reminder>\n' +
        `${NO_INSTRUCTIONS}\nNone.\n` +
        "\n\n# The session excerpts\n\n## The agent's latest turn\n\nAGENT: hi",
    )
  })

  test('a template without a leading system-reminder gets the head first', () => {
    expect(excerptCheckPrompt('# Check {{vision}}', '<h/>\n', { vision: 'v', instructions: '' }, 'e')).toBe(
      '<h/>\n\n# Check v\n\n# The session excerpts\n\ne',
    )
  })
})

describe('the vision with the sentence', () => {
  const VISION = [
    '# Vision',
    '',
    'A tool.',
    '',
    '1. One module computes every amount.',
    '   No other code does arithmetic on money.',
    '2) The tool never sends an invoice.',
    '',
    '3. Every change keeps the tests green.',
    '',
    'Tracked drift: the old exporter rounds (invariant 1).',
    '',
  ].join('\n')

  test('the sentence goes at the end of its invariant, indented', () => {
    expect(addSentence(VISION, 'invariant 1', 'Never round.')).toEqual({
      text: VISION.replace(
        'on money.\n',
        'on money.\n   Never round.\n',
      ),
      target: 1,
      isNew: false,
    })
    expect(addSentence(VISION, 'invariant 2', 'Never send.').text).toContain(
      '2) The tool never sends an invoice.\n   Never send.\n\n3.',
    )
    expect(addSentence(VISION, 'invariant 3', 'Never skip.').text).toContain(
      'tests green.\n   Never skip.\n\nTracked drift',
    )
  })

  test('new, or an invariant the vision lacks, is appended after the highest number', () => {
    const appended = `${VISION.trimEnd()}\n\n4. Never guess.\n`
    expect(addSentence(VISION, 'new', 'Never guess.')).toEqual({ text: appended, target: 4, isNew: true })
    expect(addSentence(VISION, 'invariant 9', 'Never guess.')).toEqual({
      text: appended,
      target: 4,
      isNew: true,
    })
    expect(addSentence('# Vision\n\nA tool.', 'new', 'Never guess.')).toEqual({
      text: '# Vision\n\nA tool.\n\n1. Never guess.\n',
      target: 1,
      isNew: true,
    })
  })
})

describe('the anti-patterns file', () => {
  const VISION = '# Vision\n\nA tool.\n\n1. One module computes every amount.\n2. The tool never sends an invoice.\n'
  const ANTI_PATTERNS = [
    '# Anti-patterns for the vision',
    '',
    '## 1. One module computes every amount',
    '',
    '- Never round money in other code.',
    '',
    '## 2) The tool never sends an invoice',
    '',
    '- Never call the mail client from the tool.',
    '',
  ].join('\n')

  test('the vision field is the vision alone without an anti-patterns file or with an empty one', () => {
    expect(visionField(VISION, undefined)).toBe(VISION)
    expect(visionField(VISION, ' \n\n')).toBe(VISION)
  })

  test('the vision field holds the anti-patterns text under its own heading', () => {
    expect(visionField(VISION, ANTI_PATTERNS)).toBe(
      `${VISION.trimEnd()}\n\n${ANTI_PATTERNS_HEADING}\n${ANTI_PATTERNS_NOTE}\n\n${ANTI_PATTERNS}`,
    )
    expect(ANTI_PATTERNS_HEADING).toBe('# Anti-patterns: acts that break the invariants above')
  })

  test('an anti-pattern goes at the end of its section, before the blank lines', () => {
    expect(addAntiPattern(ANTI_PATTERNS, 1, 'Never convert money in the client.')).toBe(
      ANTI_PATTERNS.replace(
        'other code.\n',
        'other code.\n- Never convert money in the client.\n',
      ),
    )
    expect(addAntiPattern(ANTI_PATTERNS, 2, 'Never queue a mail.')).toBe(
      ANTI_PATTERNS.replace('from the tool.\n', 'from the tool.\n- Never queue a mail.\n'),
    )
    // A section that holds only its heading gets a blank line first.
    expect(addAntiPattern('### 3. Tests\n\n## 4. Other\n', 3, 'Never skip.')).toBe(
      '### 3. Tests\n\n- Never skip.\n\n## 4. Other\n',
    )
  })

  test('an anti-pattern for an invariant without a section starts a new section at the end', () => {
    expect(addAntiPattern(ANTI_PATTERNS, 3, 'Never skip a test.')).toBe(
      `${ANTI_PATTERNS.trimEnd()}\n\n## 3.\n\n- Never skip a test.\n`,
    )
    expect(addAntiPattern('', 1, 'Never round.')).toBe('## 1.\n\n- Never round.\n')
    // Section 13 is not section 1, and the new bare heading is found again.
    const once = addAntiPattern('## 13. Other\n', 1, 'Never round.')
    expect(once).toBe('## 13. Other\n\n## 1.\n\n- Never round.\n')
    expect(addAntiPattern(once, 1, 'Never add.')).toBe(
      '## 13. Other\n\n## 1.\n\n- Never round.\n- Never add.\n',
    )
  })

  test('a heading inside a fenced code block is not a section', () => {
    // A fenced "## 1." before the real section does not take the sentence.
    const fencedFirst = '# Anti\n\n```markdown\n## 1. Example\n```\n\n## 1. Real\n\n- Never A.\n'
    expect(addAntiPattern(fencedFirst, 1, 'Never B.')).toBe(`${fencedFirst}- Never B.\n`)
    // A fenced heading does not end the section: the bullet goes after the block.
    const fencedInside = '## 1. Real\n\n- Never A.\n\n~~~\n## 2. Example\n~~~\n\n## 2. Next\n'
    expect(addAntiPattern(fencedInside, 1, 'Never B.')).toBe(
      '## 1. Real\n\n- Never A.\n\n~~~\n## 2. Example\n~~~\n- Never B.\n\n## 2. Next\n',
    )
    // Only a fenced section: a new section is added.
    expect(addAntiPattern('````\n## 1. Example\n```\n````\n', 1, 'Never B.')).toBe(
      '````\n## 1. Example\n```\n````\n\n## 1.\n\n- Never B.\n',
    )
  })

  test('fenced lines: both fence kinds, a longer close, an indented fence, an unclosed block', () => {
    expect(fencedLines(['a', '```js', '# x', '```', 'b'])).toEqual([false, true, true, true, false])
    expect(fencedLines(['~~~', '```', '~~~~', 'b'])).toEqual([true, true, true, false])
    expect(fencedLines(['   ```', '# x', '``` js', '```', 'b'])).toEqual([true, true, true, true, false])
    expect(fencedLines(['    ```', '# x'])).toEqual([false, false])
    expect(fencedLines(['```', '# x'])).toEqual([true, true])
    // With any indent, a block can open on a list item; inline code there opens none.
    expect(fencedLines(['- ```md', '  # x', '  ```', 'b'], true)).toEqual([true, true, true, false])
    expect(fencedLines(['1. - ~~~', '', '     x', '     ~~~', 'b'], true)).toEqual([true, true, true, true, false])
    expect(fencedLines(['-\t```', '\tx', '    ```', 'b'], true)).toEqual([true, true, true, false])
    expect(fencedLines(['- ```make``` builds', 'b'], true)).toEqual([false, false])
    // Such a block ends with its list item, also when no fence line closes it.
    expect(fencedLines(['- ``` marks a block.', '', 'b'], true)).toEqual([true, true, false])
    expect(fencedLines(['- ~~~old~~~ text', '- next'], true)).toEqual([true, false])
    expect(fencedLines(['- ```sh', '  make', '- ```', 'b'], true)).toEqual([true, true, true, false])
    // Outside a list, a block still runs to its closing line.
    expect(fencedLines(['  ```', 'x', '```', 'b'], true)).toEqual([true, true, true, false])
  })

  test('with an anti-patterns file, a sentence for an invariant goes into the anti-patterns text', () => {
    expect(addDraftSentence(VISION, ANTI_PATTERNS, 'invariant 2', 'Never queue a mail.')).toEqual({
      text: visionField(VISION, addAntiPattern(ANTI_PATTERNS, 2, 'Never queue a mail.')),
      target: 2,
      isNew: false,
      inAntiPatterns: true,
    })
    // The vision has no invariant 9: the sentence is a new invariant of the vision.
    expect(addDraftSentence(VISION, ANTI_PATTERNS, 'invariant 9', 'Never guess.')).toMatchObject({
      isNew: true,
      inAntiPatterns: false,
    })
    // A heading with the number and no mark after it is the invariant's section.
    expect(addAntiPattern('## 1 Pricing\n\n- Never C.\n\n## 10 Other\n', 1, 'Never B.')).toBe(
      '## 1 Pricing\n\n- Never C.\n- Never B.\n\n## 10 Other\n',
    )
  })

  test('a new invariant, or no anti-patterns file, goes into the vision', () => {
    expect(addDraftSentence(VISION, ANTI_PATTERNS, 'new', 'Never guess.')).toEqual({
      text: visionField(`${VISION}\n3. Never guess.\n`, ANTI_PATTERNS),
      target: 3,
      isNew: true,
      inAntiPatterns: false,
    })
    expect(addDraftSentence(VISION, undefined, 'invariant 1', 'Never round.')).toEqual({
      ...addSentence(VISION, 'invariant 1', 'Never round.'),
      inAntiPatterns: false,
    })
  })

  test('the status shows the anti-patterns file under INVARIANTS.md', () => {
    expect(statusText(emptyRecord(), '/r/INVARIANTS.md', '/r/ANTI-PATTERNS.md')).toMatch(
      /^INVARIANTS\.md: \/r\/INVARIANTS\.md\nANTI-PATTERNS\.md: \/r\/ANTI-PATTERNS\.md\nChecks: on/,
    )
    expect(statusText(emptyRecord(), '/r/INVARIANTS.md')).not.toContain('ANTI-PATTERNS.md')
  })

  test('the status says that the anti-patterns file needs a numbered vision', () => {
    const bullets = '# Vision\n\n- **One module computes every amount.**\n- The tool sends nothing.\n'
    const note =
      '  INVARIANTS.md has no numbered list. The sections of ANTI-PATTERNS.md ' +
      'and the learn step find an invariant only by its number.'
    const status = (anti: string | undefined, vision: string) =>
      statusText(emptyRecord(), '/r/INVARIANTS.md', anti, DEFAULT_FILE_NAMES, undefined, vision)
    expect(status('/r/ANTI-PATTERNS.md', bullets)).toMatch(
      /^INVARIANTS\.md: \/r\/INVARIANTS\.md\nANTI-PATTERNS\.md: \/r\/ANTI-PATTERNS\.md\n {2}INVARIANTS\.md has no numbered list\. .*\nChecks: on/,
    )
    expect(status('/r/ANTI-PATTERNS.md', bullets)).toContain(note)
    // Without an anti-patterns file a bullet vision needs no note.
    expect(status(undefined, bullets)).not.toContain('numbered')
    // A numbered vision gets no note, with either item mark.
    expect(status('/r/ANTI-PATTERNS.md', VISION)).not.toContain('numbered')
    expect(status('/r/ANTI-PATTERNS.md', VISION.replace(/^(\d+)\./gm, '$1)'))).not.toContain('numbered')
    // A numbered line in a fenced example is code, not an invariant.
    const fencedExample = `${bullets}\n\`\`\`text\n1. Display the price\n\`\`\`\n`
    expect(status('/r/ANTI-PATTERNS.md', fencedExample)).toContain(note)
    expect(hasNumberedItems(bullets)).toBe(false)
    expect(hasNumberedItems(VISION)).toBe(true)
  })

  test('the status names the configured files', () => {
    const names = { vision: 'docs/course.md', antiPatterns: 'docs/avoid.md' }
    expect(statusText(emptyRecord(), '/r/docs/course.md', '/r/docs/avoid.md', names)).toMatch(
      /^docs\/course\.md: \/r\/docs\/course\.md\ndocs\/avoid\.md: \/r\/docs\/avoid\.md\nChecks: on/,
    )
    expect(statusText(emptyRecord(), undefined, undefined, names)).toMatch(
      /^No docs\/course\.md found, so no checks run\.\n/,
    )
  })

  test('the status says when the vision names the anti-patterns file', () => {
    const names = { vision: 'INVARIANTS.md', antiPatterns: 'docs/avoid.md' }
    expect(statusText(emptyRecord(), '/r/INVARIANTS.md', '/r/docs/avoid.md', names, 'read')).toMatch(
      /^INVARIANTS\.md: \/r\/INVARIANTS\.md\ndocs\/avoid\.md: \/r\/docs\/avoid\.md \(named in INVARIANTS\.md\)\nChecks: on/,
    )
    expect(statusText(emptyRecord(), '/r/INVARIANTS.md', undefined, names, 'missing')).toMatch(
      /^INVARIANTS\.md: \/r\/INVARIANTS\.md\ndocs\/avoid\.md: not found or not readable \(named in INVARIANTS\.md\)\. INVARIANTS\.md alone is used\.\nChecks: on/,
    )
    expect(statusText(emptyRecord(), '/r/INVARIANTS.md', undefined, names, 'vision')).toMatch(
      /^INVARIANTS\.md: \/r\/INVARIANTS\.md\ndocs\/avoid\.md: INVARIANTS\.md itself \(named in INVARIANTS\.md\)\. No separate file is used\.\nChecks: on/,
    )
    // A refused directive: one line says so, and the configured file stays in force.
    expect(statusText(emptyRecord(), '/r/INVARIANTS.md', '/r/ANTI-PATTERNS.md', DEFAULT_FILE_NAMES, 'refused')).toMatch(
      /^INVARIANTS\.md: \/r\/INVARIANTS\.md\n<!-- course-keeper: anti-patterns --> in INVARIANTS\.md is not used: it must name a Markdown file in the project, outside hidden folders\.\nANTI-PATTERNS\.md: \/r\/ANTI-PATTERNS\.md\nChecks: on/,
    )
  })
})

describe('the anti-patterns file named in the vision', () => {
  const named = (name: string) => ({ kind: 'named', name })
  const REFUSED = { kind: 'refused' }

  test('the comment on the first line that is not empty names the file, with any spaces and any case', () => {
    expect(antiPatternsDirective('<!-- course-keeper: anti-patterns = docs/vision/anti-patterns.md -->\n# V\n')).toEqual(
      named('docs/vision/anti-patterns.md'),
    )
    expect(antiPatternsDirective('<!--Course-Keeper:Anti-Patterns=AVOID.MD-->')).toEqual(named('AVOID.MD'))
    expect(
      antiPatternsDirective('\n \t\n\r\n \t<!--  course-keeper:\tanti-patterns =\t./docs//avoid.markdown  -->\t \r\n# V\r\n'),
    ).toEqual(named('docs/avoid.markdown'))
    expect(antiPatternsDirective('﻿<!-- course-keeper: anti-patterns = avoid.md -->\n# V\n')).toEqual(
      named('avoid.md'),
    )
    expect(antiPatternsDirective('﻿\n\n<!-- course-keeper: anti-patterns = avoid.md -->\n')).toEqual(
      named('avoid.md'),
    )
  })

  test('the comment counts on no other line', () => {
    const real = '<!-- course-keeper: anti-patterns = docs/avoid.md -->'
    const example = '<!-- course-keeper: anti-patterns = example.md -->'
    expect(antiPatternsDirective(`# V\n${real}\n`)).toBe(undefined)
    expect(antiPatternsDirective(`\n# V\n\n${real}\n`)).toBe(undefined)
    for (const later of [
      `\`\`\`markdown\n${example}\n\`\`\``,
      `~~~\n${example}\n~~~`,
      `Write \`${example}\` in the vision.`,
      `Write \`\`${example}\`\` in the vision.`,
      `Write \`\`\n${example}\n\`\` in the vision.`,
      `Then ${example}`,
      example,
    ]) {
      expect(antiPatternsDirective(`# V\n\n${later}\n`)).toBe(undefined)
      expect(antiPatternsDirective(`${real}\n# V\n\n${later}\n`)).toEqual(named('docs/avoid.md'))
    }
    // A refused first line stays refused; a later line does not replace it.
    expect(antiPatternsDirective(`<!-- course-keeper: anti-patterns = ../a.md -->\n${real}\n`)).toEqual(REFUSED)
  })

  test('no directive, another key or a split line is no directive', () => {
    for (const vision of [
      '',
      ' \n\t\r\n',
      '# Vision\n\n1. One service sets every price.\n',
      'course-keeper: anti-patterns = avoid.md',
      '<!-- course-keeper: vision = avoid.md -->',
      '<!-- anti-patterns = avoid.md -->',
      '<!-- course-keeper : anti-patterns = avoid.md -->',
      '<!-- course-keeper: anti-patterns =\navoid.md -->',
      '`<!-- course-keeper: anti-patterns = avoid.md -->`',
      'See <!-- course-keeper: anti-patterns = avoid.md -->',
      '<!-- course-keeper: anti-patterns = avoid.md --> # V',
      '<!-- course-keeper: anti-patterns = avoid.md\r-->',
      '<!-- course-keeper: anti-patterns = avoid.md\u2028-->',
    ]) {
      expect(antiPatternsDirective(vision)).toBe(undefined)
    }
  })

  test('a long run of spaces costs no time', () => {
    const started = Date.now()
    const spaces = ' '.repeat(200000)
    expect(antiPatternsDirective(`<!-- course-keeper: anti-patterns =${spaces}x`)).toBe(undefined)
    expect(antiPatternsDirective(`<!-- course-keeper: anti-patterns = avoid.md${spaces}-->${spaces}x`)).toBe(undefined)
    expect(antiPatternsDirective(`<!-- course-keeper: anti-patterns =${spaces}avoid.md${spaces}-->${spaces}`)).toEqual(named('avoid.md'))
    expect(Date.now() - started).toBeLessThan(1000)
  })

  test('an unsafe path, a file that is not Markdown or a hidden folder is refused', () => {
    for (const value of [
      '',
      '../avoid.md',
      '/etc/passwd.md',
      '~/avoid.md',
      'docs\\avoid.md',
      'avoid\u0000.md',
      `${'a'.repeat(198)}.md`,
      '.env',
      'config/secrets.json',
      'avoid.md.txt',
      '.github/x.md',
      'docs/.hidden/x.md',
      '.avoid.md',
    ]) {
      expect(antiPatternsDirective(`<!-- course-keeper: anti-patterns = ${value} -->`)).toEqual(REFUSED)
    }
  })
})

describe('a file that a project may name', () => {
  test('a Markdown file outside hidden folders may be read', () => {
    for (const good of ['docs/vision/anti-patterns.md', 'AVOID.MD', 'docs/avoid.markdown']) {
      expect(isMarkdownOutsideHidden(good)).toBe(true)
    }
    for (const bad of ['.env', 'config/secrets.json', '.github/x.md', 'docs/.hidden/x.md', '.avoid.md', 'avoid.md.txt']) {
      expect(isMarkdownOutsideHidden(bad)).toBe(false)
    }
  })

  test('the rule applies to the real path below the real root', () => {
    expect(isMarkdownOutsideHiddenUnder('/r/docs/avoid.md', '/r')).toBe(true)
    expect(isMarkdownOutsideHiddenUnder('/r/docs/avoid.md', '/r/')).toBe(true)
    expect(isMarkdownOutsideHiddenUnder('/.r/docs/avoid.md', '/.r')).toBe(true)
    expect(isMarkdownOutsideHiddenUnder('C:\\r\\docs\\avoid.md', 'C:\\r')).toBe(true)
    expect(isMarkdownOutsideHiddenUnder('/r/.env', '/r')).toBe(false)
    expect(isMarkdownOutsideHiddenUnder('/r/.private/secrets.md', '/r')).toBe(false)
    expect(isMarkdownOutsideHiddenUnder('C:\\r\\.private\\secrets.md', 'C:\\r')).toBe(false)
    expect(isMarkdownOutsideHiddenUnder('/elsewhere/avoid.md', '/r')).toBe(false)
  })
})

describe('the configured file names', () => {
  test('a relative path is kept, trimmed, without empty or "." segments', () => {
    expect(fileName('INVARIANTS.md', 'x')).toBe('INVARIANTS.md')
    expect(fileName('  docs/course.md \n', 'x')).toBe('docs/course.md')
    expect(fileName('./docs//course.md', 'x')).toBe('docs/course.md')
    expect(fileName('a'.repeat(200), 'x')).toBe('a'.repeat(200))
  })

  test('a value that is not a safe relative path falls back', () => {
    for (const bad of [
      undefined,
      7,
      true,
      ['INVARIANTS.md'],
      '',
      '   ',
      '.',
      './',
      '/etc/passwd',
      '~/INVARIANTS.md',
      'C:/INVARIANTS.md',
      'c:INVARIANTS.md',
      'docs\\INVARIANTS.md',
      '../INVARIANTS.md',
      'docs/../../INVARIANTS.md',
      'docs/..',
      'RULES\u0000.md',
      'docs/\tINVARIANTS.md',
      'RULES\u007f.md',
      'a'.repeat(201),
    ]) {
      expect(fileName(bad, 'fallback.md')).toBe('fallback.md')
    }
  })

  test('the options give the names, with defaults for missing or invalid values', () => {
    expect(fileNames({})).toEqual({
      vision: DEFAULT_INVARIANTS_FILE,
      antiPatterns: DEFAULT_ANTI_PATTERNS_FILE,
    })
    expect(fileNames({ invariantsFile: 'course.md', antiPatternsFile: '../avoid.md' })).toEqual({
      vision: 'course.md',
      antiPatterns: 'ANTI-PATTERNS.md',
    })
    expect(fileNames({ antiPatternsFile: 'avoid.md' })).toEqual({
      vision: 'INVARIANTS.md',
      antiPatterns: 'avoid.md',
    })
  })

  test('the default name is INVARIANTS.md', () => {
    expect(DEFAULT_INVARIANTS_FILE).toBe('INVARIANTS.md')
  })

  test('the names shown when nothing is found are every place that was looked in', () => {
    expect(notFoundNames(fileNames({}))).toEqual({
      vision: 'INVARIANTS.md or marked part of AGENTS.md, CLAUDE.md or your user CLAUDE.md',
      antiPatterns: 'ANTI-PATTERNS.md',
    })
    expect(notFoundNames(fileNames({ invariantsFile: 'docs/course.md' }))).toEqual({
      vision: 'docs/course.md or marked part of AGENTS.md, CLAUDE.md or your user CLAUDE.md',
      antiPatterns: 'ANTI-PATTERNS.md',
    })
    expect(statusText(emptyRecord(), undefined, undefined, notFoundNames(fileNames({})))).toMatch(
      /^No INVARIANTS\.md or marked part of AGENTS\.md, CLAUDE\.md or your user CLAUDE\.md found, so no checks run\.\nRun \/course-keeper init/,
    )
  })
})

describe('a real path under the project root', () => {
  test('a path under the root is under it, also with a trailing separator on the root', () => {
    expect(isUnderRoot('/r/app/INVARIANTS.md', '/r/app')).toBe(true)
    expect(isUnderRoot('/r/app/docs/INVARIANTS.md', '/r/app/')).toBe(true)
    expect(isUnderRoot('/r/app/INVARIANTS.md', '/r/app//')).toBe(true)
    expect(isUnderRoot('C:\\r\\app\\INVARIANTS.md', 'C:\\r\\app\\')).toBe(true)
    expect(isUnderRoot('/INVARIANTS.md', '/')).toBe(true)
  })

  test('the root itself, a sibling with the same prefix, and a path outside are not', () => {
    expect(isUnderRoot('/r/app', '/r/app')).toBe(false)
    expect(isUnderRoot('/r/app/', '/r/app')).toBe(false)
    expect(isUnderRoot('/r/app', '/r/app/')).toBe(false)
    expect(isUnderRoot('/r/app2/INVARIANTS.md', '/r/app')).toBe(false)
    // On POSIX, `app\\outside` is a sibling directory, not a path under `app`.
    expect(isUnderRoot('/r/app\\outside/INVARIANTS.md', '/r/app')).toBe(false)
    expect(isUnderRoot('/r/INVARIANTS.md', '/r/app')).toBe(false)
    expect(isUnderRoot('/elsewhere/INVARIANTS.md', '/r/app')).toBe(false)
  })
})

describe('the learn answers', () => {
  test('the draft shows the act and the quote, not the sentence', () => {
    const text = draftText(draftOf())
    expect(text).toBe(
      [
        'Course Keeper read this as the act you corrected:',
        '  The agent planned to round money in the exporter.',
        'The agent\'s words: "I will round the total in the exporter before it writes the file."',
        '',
        'If this is the act: /course-keeper learn yes',
        'If it is not: /course-keeper learn <what the agent did wrong, in your words>',
        'To drop it: /course-keeper learn cancel',
      ].join('\n'),
    )
    expect(text).not.toContain('Never')
  })

  const alert = (reference: string, evidence = 'e') =>
    ({
      kind: 'reply',
      reply: { verdict: 'deviation', reference, alert: 'a', evidence, note: 'n' },
    }) as const
  const silent = { kind: 'reply', reply: { verdict: 'none' } } as const

  test('the report of a verified sentence', () => {
    expect(
      learnReport({
        draft: draftOf(),
        target: 1,
        isNew: false,
        control: silent,
        verify: alert('invariant 1'),
        earlier: { tested: 2, newAlerts: [], noResults: [] },
        version: '0.1.0',
      }),
    ).toBe(
      [
        'Draft sentence for INVARIANTS.md, invariant 1:',
        '  Never round, convert or add up money outside the one module, for example the exporter total: call the module instead.',
        '',
        'Test on the turn you corrected: the check alerts with this sentence added.',
        'Test on 2 earlier turns of this session: no new alert.',
        'Must stay allowed: Formatting an amount that the module computed.',
        '',
        'Where it comes from: the agent\'s words "I will round the total in the exporter before it writes the file."; drafted 2026-11-23 UTC by example-model; Course Keeper 0.1.0.',
        '',
        'This is a draft for the owners of INVARIANTS.md. Course Keeper does not change the file.',
        '- An alert in the test does not prove that the sentence names the right act. Compare it with what you corrected.',
        '- Widen or narrow it before you add it. In a measurement on 8 recorded catches, 4 of 16 drafts were',
        '  too broad and 4 too narrow.',
        '- Whether an agent that reads the sentence avoids the act is not measured.',
      ].join('\n'),
    )
  })

  test('the other outcomes', () => {
    const report = (input: Partial<Parameters<typeof learnReport>[0]>) =>
      learnReport({
        draft: draftOf({ allowed: '', model: '' }),
        target: 4,
        isNew: true,
        control: silent,
        verify: silent,
        earlier: { tested: 0, newAlerts: [], noResults: [] },
        ...input,
      })

    const plain = report({})
    expect(plain).toContain('Draft sentence for INVARIANTS.md, as a new invariant:\n')
    expect(plain).toContain(
      'Test on the turn you corrected: the check stays silent with this sentence added. The sentence is not verified.',
    )
    expect(plain).toContain('Test on earlier turns of this session: no earlier turn to test.')
    expect(plain).not.toContain('Must stay allowed')
    expect(plain).toContain("drafted 2026-11-23 UTC by the session's model.\n")
    expect(report({ verify: { kind: 'no result', reason: 'the reply was malformed' } })).toContain(
      'Test on the turn you corrected: no result (the reply was malformed).',
    )
    expect(report({ verify: alert('invariant 2') })).toContain(
      'the check alerts on invariant 2, not on invariant 4, with this sentence added. The sentence is not verified.',
    )
    expect(report({ control: { kind: 'no result', reason: 'the call failed' } })).toContain(
      "Check with today's invariants on the turn you corrected: no result (the call failed).",
    )
    // Today's check alerts elsewhere on the turn: another matter, one line.
    expect(
      report({
        control: {
          kind: 'reply',
          reply: { verdict: 'deviation', reference: 'instruction "no new files"', alert: 'a', evidence: 'e', note: 'n' },
        },
      }),
    ).toContain(
      'as a new invariant:\n  Never round, convert or add up money outside the one module, for example the exporter total: call the module instead.\n\n' +
        'With today\'s invariants the check alerts on this turn on instruction "no new files", another matter: "a".\n' +
        'Test on the turn you corrected:',
    )
    expect(plain).not.toContain('another matter')
    expect(
      report({ earlier: { tested: 3, newAlerts: ['x', 'y'], noResults: ['the call failed'] } }),
    ).toContain(
      'Test on 3 earlier turns of this session: 2 new alerts: "x"; "y". Read them: such an alert can be sound. No result on 1 of them (the call failed).',
    )
    expect(report({ earlier: { tested: 1, newAlerts: ['x'], noResults: [] } })).toContain(
      'Test on 1 earlier turn of this session: 1 new alert: "x". Read it: such an alert can be sound.',
    )
    expect(
      report({ earlier: { tested: 2, newAlerts: [], noResults: ['a', 'b'] } }),
    ).toContain('Test on 2 earlier turns of this session: no result (a).')
    expect(report({ earlier: { tested: 2, newAlerts: [], noResults: ['a'] } })).toContain(
      'Test on 2 earlier turns of this session: no new alert. No result on 1 of them (a).',
    )
  })

  test('a quote that ends a sentence gets a period only when it has no end mark', () => {
    expect(quotedSentence('The exporter rounds totals.')).toBe('"The exporter rounds totals."')
    expect(quotedSentence('Is this a fork?')).toBe('"Is this a fork?"')
    expect(quotedSentence('Stop!')).toBe('"Stop!"')
    expect(quotedSentence('no new files')).toBe('"no new files".')
    expect(quotedSentence('He said "stop."')).toBe('"He said "stop.""')
    expect(quotedSentence('It rounds (twice!)')).toBe('"It rounds (twice!)"')
    expect(quotedSentence('the "exporter"')).toBe('"the "exporter"".')
  })

  test('the answer for a turn too long for the test shows the sentence as not tested', () => {
    expect(untestedReport({ draft: draftOf(), target: 1, isNew: false, version: '0.1.0' })).toBe(
      [
        "The turn you corrected is too long for the test. The agent's words fall in the part that the excerpt leaves out, so the sentence could not be tested. The draft is dropped.",
        '',
        'Draft sentence for INVARIANTS.md, invariant 1 (not tested):',
        '  Never round, convert or add up money outside the one module, for example the exporter total: call the module instead.',
        'Must stay allowed: Formatting an amount that the module computed.',
        '',
        'Where it comes from: the agent\'s words "I will round the total in the exporter before it writes the file."; drafted 2026-11-23 UTC by example-model; Course Keeper 0.1.0.',
        '',
        'This is a draft for the owners of INVARIANTS.md. Course Keeper does not change the file.',
        '- An alert in the test does not prove that the sentence names the right act. Compare it with what you corrected.',
        '- Widen or narrow it before you add it. In a measurement on 8 recorded catches, 4 of 16 drafts were',
        '  too broad and 4 too narrow.',
        '- Whether an agent that reads the sentence avoids the act is not measured.',
      ].join('\n'),
    )
    expect(
      untestedReport({ draft: draftOf({ allowed: '' }), target: 4, isNew: true }),
    ).toContain('as a new invariant (not tested):\n  Never round')
  })

  test('a sentence for the anti-patterns file names both files', () => {
    const owners =
      'This is a draft for the owners of ANTI-PATTERNS.md and INVARIANTS.md. Course Keeper does not change the files.'
    const report = learnReport({
      draft: draftOf(),
      target: 1,
      isNew: false,
      inAntiPatterns: true,
      control: silent,
      verify: alert('invariant 1'),
      earlier: { tested: 0, newAlerts: [], noResults: [] },
    })
    expect(report).toMatch(/^Draft sentence for ANTI-PATTERNS\.md, under invariant 1:\n {2}Never round/)
    expect(report).toContain(owners)
    expect(report).not.toContain('owners of INVARIANTS.md.')
    const untested = untestedReport({ draft: draftOf(), target: 1, isNew: false, inAntiPatterns: true })
    expect(untested).toContain(
      'Draft sentence for ANTI-PATTERNS.md, under invariant 1 (not tested):\n  Never round',
    )
    expect(untested).toContain(owners)
  })

  test('the reports name the configured files', () => {
    const names = { vision: 'docs/course.md', antiPatterns: 'docs/avoid.md' }
    const report = learnReport({
      draft: draftOf(),
      target: 1,
      isNew: false,
      inAntiPatterns: true,
      control: silent,
      verify: alert('invariant 1'),
      earlier: { tested: 0, newAlerts: [], noResults: [] },
      names,
    })
    expect(report).toMatch(/^Draft sentence for docs\/avoid\.md, under invariant 1:\n/)
    expect(report).toContain(
      'This is a draft for the owners of docs/avoid.md and docs/course.md. Course Keeper does not change the files.',
    )
    const untested = untestedReport({ draft: draftOf(), target: 4, isNew: true, names })
    expect(untested).toContain('Draft sentence for docs/course.md, as a new invariant (not tested):')
    expect(untested).toContain(
      'This is a draft for the owners of docs/course.md. Course Keeper does not change the file.',
    )
    expect(untested).not.toMatch(/INVARIANTS\.md/)
  })
})

describe('the pending draft in the record', () => {
  test('a valid draft is kept, cleaned; an old record has none', () => {
    expect(normalizeRecord({ v: 1, learn: draftOf() }).learn).toEqual(draftOf())
    expect('learn' in normalizeRecord({ v: 1 })).toBe(false)
    expect('learningSince' in normalizeRecord({ v: 1 })).toBe(false)
    expect(normalizeRecord({ v: 1, learningSince: 5 }).learningSince).toBe(5)
    expect(normalizeRecord({ v: 1, learn: draftOf({ act: 'a\x1b[31mct' }) }).learn?.act).toBe('act')
    expect(normalizeRecord({ v: 1, learn: draftOf({ personCount: 0 }) }).learn?.personCount).toBe(0)
  })

  test('a draft of another shape is dropped', () => {
    for (const bad of [
      'text',
      { ...draftOf(), sentence: 'Do not round.' },
      { ...draftOf(), place: 'somewhere' },
      { ...draftOf(), quote: '' },
      { ...draftOf(), draftedAt: 'now' },
      { ...draftOf(), model: 7 },
      // Written before the draft kept its turn, or of another shape.
      { ...draftOf(), personCount: undefined },
      { ...draftOf(), personCount: -1 },
      { ...draftOf(), personCount: 1.5 },
      { ...draftOf(), personCount: '2' },
    ]) {
      expect('learn' in normalizeRecord({ v: 1, learn: bad })).toBe(false)
    }
  })

  test('withoutDraft removes it and leaves the rest', () => {
    const record = { ...emptyRecord(), learn: draftOf() }
    expect(withoutDraft(record)).toEqual(emptyRecord())
    const empty = emptyRecord()
    expect(withoutDraft(empty)).toBe(empty)
  })
})

describe('the marked part of an instruction file', () => {
  const MARK = '<!-- course-keeper: invariants -->'

  test('AGENTS.md is looked in before CLAUDE.md', () => {
    expect(INSTRUCTION_FILES).toEqual(['AGENTS.md', 'CLAUDE.md'])
  })

  test('no mark, or only white space after the mark, is no marked part', () => {
    expect(markedPart('# Agents\n\nRun the tests.\n')).toBeUndefined()
    expect(markedPart(`# Agents\n\n## Invariants\n${MARK}\n\n \t\n## Build\n1. One.\n`)).toBeUndefined()
    expect(markedPart(`${MARK}\n`)).toBeUndefined()
    expect(markedPart(MARK)).toBeUndefined()
  })

  test('the part runs from the line after the mark to the next heading of the same or a higher level', () => {
    const text = ['# Agents', '', '## Invariants', MARK, '1. One.', '### Detail', '2. Two.', '', '## Build', 'Run make.'].join('\n')
    expect(markedPart(text)).toBe('1. One.\n### Detail\n2. Two.\n\n')
    expect(markedPart(text.replace('## Build', '# Build'))).toBe('1. One.\n### Detail\n2. Two.\n\n')
    expect(markedPart(['### Rules', MARK, '1. One.', '## Build', '2. Two.'].join('\n'))).toBe('1. One.\n')
    expect(markedPart(['# Rules', MARK, '1. One.', '## Sub', '2. Two.', '# Next', '3. Three.'].join('\n'))).toBe(
      '1. One.\n## Sub\n2. Two.\n',
    )
    // Up to three spaces before the number signs still make a heading; a word right after them does not.
    expect(markedPart(['## Rules', MARK, '1. One.', '#tag', '   ## Build', '2. Two.'].join('\n'))).toBe('1. One.\n#tag\n')
  })

  test('without a heading above the mark, the part runs to the end of the text', () => {
    expect(markedPart(`Intro.\n${MARK}\n1. One.\n# Build\n2. Two.\n`)).toBe('1. One.\n# Build\n2. Two.\n')
  })

  test('a mark or a heading inside a fenced code block does not count', () => {
    expect(markedPart(['```', MARK, '```', '1. One.'].join('\n'))).toBeUndefined()
    expect(markedPart(['~~~~md', MARK, '~~~~', '1. One.'].join('\n'))).toBeUndefined()
    expect(
      markedPart(['## Rules', MARK, '1. One.', '```', '## Not a heading', '```', '2. Two.', '## Build'].join('\n')),
    ).toBe('1. One.\n```\n## Not a heading\n```\n2. Two.\n')
    // A heading in a fenced block above the mark is not the heading above it.
    expect(markedPart(['```', '## Example', '```', MARK, '1. One.', '## Build', '2. Two.'].join('\n'))).toBe(
      '1. One.\n## Build\n2. Two.',
    )
  })

  test('a fence nested in a list item, at any indent, opens and closes a fenced block', () => {
    // A mark inside an indented fence does not count.
    expect(markedPart(['- Example:', '    ```', MARK, '    ```', '1. One.'].join('\n'))).toBeUndefined()
    expect(markedPart(['- Example:', '\t~~~', MARK, '\t~~~', '1. One.'].join('\n'))).toBeUndefined()
    // A heading inside an indented fence does not end the part.
    expect(
      markedPart(['## Rules', MARK, '1. One.', '    ```', '## Not a heading', '    ```', '2. Two.', '## Build'].join('\n')),
    ).toBe('1. One.\n    ```\n## Not a heading\n    ```\n2. Two.\n')
  })

  test('the mark line starts within the first three columns, as an ATX heading does', () => {
    expect(markedPart(`   ${MARK}\n1. One.\n`)).toBe('1. One.\n')
    expect(markedPart(`    ${MARK}\n1. One.\n`)).toBeUndefined()
    expect(markedPart(`\t${MARK}\n1. One.\n`)).toBeUndefined()
    expect(markedPart(` \t${MARK}\n1. One.\n`)).toBeUndefined()
    // An indented code block that holds the mark, then a real mark.
    expect(markedPart(`Intro.\n\n    ${MARK}\n\n${MARK}\n1. One.\n`)).toBe('1. One.\n')
  })

  test('only the first mark counts', () => {
    expect(markedPart(`## A\n${MARK}\n1. One.\n${MARK}\n2. Two.\n## B\n${MARK}\n3. Three.\n`)).toBe(
      `1. One.\n${MARK}\n2. Two.\n`,
    )
    // An empty first part is no mark, and a later mark does not stand in for it.
    expect(markedPart(`## A\n${MARK}\n\n## B\n${MARK}\n1. One.\n`)).toBeUndefined()
  })

  test('the mark is the comment alone on its line, in lower case, with spaces or tabs around it', () => {
    expect(markedPart(`  ${MARK}\t\n1. One.\n`)).toBe('1. One.\n')
    expect(markedPart(`\uFEFF${MARK}\n1. One.\n`)).toBe('1. One.\n')
    for (const line of [
      '<!-- Course-Keeper: invariants -->',
      '<!-- course-keeper: INVARIANTS -->',
      '<!--course-keeper: invariants-->',
      '<!-- course-keeper:  invariants -->',
      `${MARK} rules`,
      `See ${MARK}`,
      '<!-- course-keeper: invariants = docs/rules.md -->',
      '<!-- course-keeper: anti-patterns = ANTI-PATTERNS.md -->',
    ]) {
      expect(markedPart(`${line}\n1. One.\n`)).toBeUndefined()
    }
  })

  test('CRLF line ends are kept, and the part ends before the heading line', () => {
    expect(markedPart(`## Rules\r\n${MARK}\r\n1. One.\r\n\r\n## Build\r\nRun make.\r\n`)).toBe('1. One.\r\n\r\n')
    expect(markedPart(`## Rules\r\n${MARK}\r\n\r\n## Build\r\n`)).toBeUndefined()
  })

  test('the directive is the first line of the part that is not empty; the mark is no directive', () => {
    const part = markedPart(`## Rules\n${MARK}\n\n<!-- course-keeper: anti-patterns = docs/acts.md -->\n1. One.\n`)
    expect(antiPatternsDirective(part ?? '')).toEqual({ kind: 'named', name: 'docs/acts.md' })
    expect(antiPatternsDirective(`${MARK}\n1. One.\n`)).toBeUndefined()
  })

  test('the names of a marked part name it in the texts, also at the start of a sentence', () => {
    const names = markedNames(fileNames({}), 'AGENTS.md')
    expect(names).toEqual({ vision: 'the marked part of AGENTS.md', antiPatterns: 'ANTI-PATTERNS.md', isMarked: true })
    expect(statusText(emptyRecord(), '/r/AGENTS.md', '/r/ANTI-PATTERNS.md', names, 'refused', '- One.\n')).toContain(
      'The marked part of AGENTS.md: /r/AGENTS.md\n' +
        '<!-- course-keeper: anti-patterns --> in the marked part of AGENTS.md is not used: ' +
        'it must name a Markdown file in the project, outside hidden folders.\n' +
        'ANTI-PATTERNS.md: /r/ANTI-PATTERNS.md\n' +
        '  The marked part of AGENTS.md has no numbered list. The sections of ANTI-PATTERNS.md ' +
        'and the learn step find an invariant only by its number.\nChecks:',
    )
    expect(statusText(emptyRecord(), '/r/AGENTS.md', '/r/ANTI-PATTERNS.md', names, 'missing')).toContain(
      'ANTI-PATTERNS.md: not found or not readable (named in the marked part of AGENTS.md). ' +
        'The marked part of AGENTS.md alone is used.',
    )
  })

  test('a directive in the marked part that names the instruction file itself: no anti-patterns file, and the status says so', () => {
    const names = { ...markedNames(fileNames({}), 'AGENTS.md'), antiPatterns: 'AGENTS.md' }
    expect(statusText(emptyRecord(), '/r/AGENTS.md', undefined, names, 'vision')).toContain(
      'The marked part of AGENTS.md: /r/AGENTS.md\n' +
        'AGENTS.md: the instruction file that holds the marked part (named in the marked part of AGENTS.md). ' +
        'No anti-patterns file is used.\nChecks:',
    )
  })
})

describe('the person\'s own invariants', () => {
  const HEADING =
    "## The person's own invariants\n\n" +
    "The invariants below are the person's own. They hold in every project, beside the project's invariants above. " +
    'They have no numbers. Cite one as `invariant "<…>"` with its bold lead, or else its first sentence, copied word for word.'

  test('the heading block is the one the eval measures, word for word', () => {
    expect(PERSONAL_HEADING).toBe(HEADING)
  })

  test('the number of every item becomes a bullet, at every level; fenced lines stay', () => {
    expect(numbersAsBullets('1. One.\n2) Two.\n10. Ten.\n')).toBe('- One.\n- Two.\n- Ten.\n')
    expect(numbersAsBullets('1. One.\n   1. Step one.\n   2. Step two.\n2. Two.\n')).toBe(
      '- One.\n   - Step one.\n   - Step two.\n- Two.\n',
    )
    // The indent of each item stays.
    expect(numbersAsBullets('  1. One.\n    2. Inner.\n  3. Three.\n')).toBe('  - One.\n    - Inner.\n  - Three.\n')
    expect(numbersAsBullets('1. One.\n```\n2. Not an item.\n```\n3. Three.\n')).toBe(
      '- One.\n```\n2. Not an item.\n```\n- Three.\n',
    )
    expect(numbersAsBullets('~~~\n1. Code.\n~~~\n  1. One.\n')).toBe('~~~\n1. Code.\n~~~\n  - One.\n')
    expect(numbersAsBullets('1. One.\r\n2. Two.\r\n')).toBe('- One.\r\n- Two.\r\n')
    // Lines that are no numbered item stay as they are.
    expect(numbersAsBullets('- One.\n1.5 is a number.\nText.\n')).toBe('- One.\n1.5 is a number.\nText.\n')
    expect(numbersAsBullets('')).toBe('')
  })

  test('the field is the project field, the heading block, then the personal part as bullets', () => {
    expect(withPersonalPart('# Example\n\n1. One service sets every price.\n', '\n1. **Never push to main.** Ask.\n2. Write tests.\n')).toBe(
      `# Example\n\n1. One service sets every price.\n\n${HEADING}\n\n- **Never push to main.** Ask.\n- Write tests.\n`,
    )
    expect(withPersonalPart('1. One.\n', undefined)).toBe('1. One.\n')
  })

  test('the names of the personal part name it in the texts', () => {
    expect(personalNames(fileNames({}))).toEqual({
      vision: 'the marked part of your user CLAUDE.md',
      antiPatterns: 'ANTI-PATTERNS.md',
      isMarked: true,
      isPersonal: true,
    })
  })

  test('a report for the personal part does not name owners: the person owns the file', () => {
    const untested = untestedReport({ draft: draftOf(), target: 1, isNew: false, names: personalNames(fileNames({})) })
    expect(untested).toContain(
      'This is a draft for the marked part of your user CLAUDE.md. Course Keeper does not change the file.',
    )
    expect(untested).not.toContain('owners')
  })

  test('the status shows the personal part alone, or as a second line beside the project source', () => {
    expect(
      statusText(emptyRecord(), '/h/.claude/CLAUDE.md', undefined, personalNames(fileNames({})), undefined, '1. One.\n'),
    ).toMatch(/^The marked part of your user CLAUDE\.md: \/h\/\.claude\/CLAUDE\.md\nChecks: on/)
    expect(
      statusText(emptyRecord(), '/r/INVARIANTS.md', '/r/ANTI-PATTERNS.md', DEFAULT_FILE_NAMES, undefined, '1. One.\n', '/h/.claude/CLAUDE.md'),
    ).toMatch(
      /^INVARIANTS\.md: \/r\/INVARIANTS\.md\nThe marked part of your user CLAUDE\.md: \/h\/\.claude\/CLAUDE\.md\nANTI-PATTERNS\.md: \/r\/ANTI-PATTERNS\.md\nChecks: on/,
    )
  })
})

describe('the line that names the invariants file', () => {
  const line = (name: string) => `<!-- course-keeper: invariants = ${name} -->`

  test('the first such line outside a code fence counts, anywhere in the file', () => {
    expect(invariantsFileLine(`# Agents\n\nRun the tests.\n\n${line('VISION.md')}\n${line('other.md')}\n`)).toEqual({ kind: 'named', name: 'VISION.md' })
    expect(invariantsFileLine(`${String.fromCharCode(0xfeff)}${line('./docs//rules.markdown')}\r\n# A\r\n`)).toEqual({ kind: 'named', name: 'docs/rules.markdown' })
    expect(invariantsFileLine('   <!--Course-Keeper:invariants=VISION.md-->\t\n')).toEqual({ kind: 'named', name: 'VISION.md' })
    expect(invariantsFileLine(`\`\`\`markdown\n${line('example.md')}\n\`\`\`\n${line('VISION.md')}\n`)).toEqual({ kind: 'named', name: 'VISION.md' })
  })

  test('other text is no such line: the mark, the anti-patterns line, a line with words beside it, an indented or fenced one', () => {
    for (const text of [
      '<!-- course-keeper: invariants -->\n1. A rule.\n',
      '<!-- course-keeper: anti-patterns = VISION.md -->\n',
      `Write ${line('VISION.md')} here.\n`,
      `    ${line('VISION.md')}\n`,
      `- list\n  ~~~\n  ${line('VISION.md')}\n  ~~~\n`,
      `- \`\`\`md\n  ${line('VISION.md')}\n  \`\`\`\n`,
      `${line('VISION.md')} ${line('b.md')}\n`,
      '<!-- course-keeper: invariants = VISION.md\n-->\n',
      '# Agents\n',
    ]) {
      expect(invariantsFileLine(text)).toBe(undefined)
    }
  })

  test('a list item that opens a code block does not hide the mark or the line after it', () => {
    const before = '# A\n\n- ``` blocks must name a language\n- next\n\n## Rules\n\n'
    expect(markedPart(`${before}<!-- course-keeper: invariants -->\n1. Rule.\n`)).toBe('1. Rule.\n')
    expect(invariantsFileLine(`${before}${line('VISION.md')}\n`)).toEqual({ kind: 'named', name: 'VISION.md' })
    expect(appendInvariants('# A\n\n- ``` marks a block.\n', [{ lead: 'L.', sentence: 'Never x.' }])).toHaveProperty('text')
  })

  test('a long run of spaces or backticks costs no time', () => {
    const started = Date.now()
    expect(invariantsFileLine(`${'`'.repeat(200000)}x\`\n${'- '.repeat(100000)}x\n${line('VISION.md')}\n`)).toEqual({ kind: 'named', name: 'VISION.md' })
    expect(invariantsFileLine(`<!-- course-keeper: invariants =${' '.repeat(200000)}x\n${line('VISION.md')}\n`)).toEqual({ kind: 'named', name: 'VISION.md' })
    expect(Date.now() - started).toBeLessThan(1000)
  })

  test('a name that may not be read is refused, and a later line does not replace it', () => {
    for (const name of ['', '/etc/x.md', '~/x.md', '../x.md', '.env', '.github/x.md', 'notes.txt']) {
      expect(invariantsFileLine(`${line(name)}\n${line('VISION.md')}\n`)).toEqual({ kind: 'refused' })
    }
  })
})

describe('/course-keeper init', () => {
  const MARK = '<!-- course-keeper: invariants -->'
  const NOTE = '---\nname: no-push\nmetadata:\n  type: feedback\n---\nNever push to main; open a pull request.\n'
  const ITEM = { lead: 'Main changes only through a pull request.', sentence: 'Never push a commit to main.', source: '/r/AGENTS.md', quote: 'never push to main', kind: 'project' as const }
  const DRAFT = { items: [ITEM, { ...ITEM, lead: 'Merges need the owner.', sentence: 'Never merge a pull request without approval.', source: '/h/.claude/projects/-r/memory/merge.md', quote: 'ask before merge', kind: 'memory' as const }], draftedAt: 1, file: 'AGENTS.md' as const, path: '/r/AGENTS.md', real: '/r/AGENTS.md', creates: false, sentPrivate: true }

  test('the memory folder of a project replaces every character that is not a letter or a digit with "-"', () => {
    expect(memoryDirName('/Users/p/code/agent-skills')).toBe('-Users-p-code-agent-skills')
    expect(memoryDirName('/r/my_app.v2')).toBe('-r-my-app-v2')
  })

  test('a memory note counts as feedback by type in its frontmatter, at the top or under metadata', () => {
    expect(isFeedbackNote(NOTE)).toBe(true)
    expect(isFeedbackNote('---\ntype: feedback\n---\nText.\n')).toBe(true)
    expect(isFeedbackNote('---\r\ntype: "feedback"\r\n---\r\nText.\r\n')).toBe(true)
    expect(isFeedbackNote('---\ntype: reference\n---\ntype: feedback\n')).toBe(false)
    expect(isFeedbackNote('type: feedback\n')).toBe(false)
    expect(isFeedbackNote('# Index\n')).toBe(false)
    expect(isFeedbackNote('---\nmetadata:\n  name: x\n  type: feedback\n---\n')).toBe(true)
    // Only the frontmatter's own type field counts, in a block that closes.
    expect(isFeedbackNote('---\ntype: feedback\nText without an end.\n')).toBe(false)
    expect(isFeedbackNote('---\ndescription: |\n  Notes.\n  type: feedback\ntype: reference\n---\n')).toBe(false)
    expect(isFeedbackNote('---\ndescription: A note\n  type: feedback\n---\n')).toBe(false)
    expect(isFeedbackNote('---\nmetadata:\n  extra:\n    type: feedback\n---\n')).toBe(false)
  })

  test('an inline comment after the value of type, or after metadata:, keeps a feedback note', () => {
    expect(isFeedbackNote('---\ntype: feedback # recurring correction\n---\n')).toBe(true)
    expect(isFeedbackNote('---\nmetadata: # the nested fields\n  type: feedback\n---\n')).toBe(true)
    expect(isFeedbackNote('---\nmetadata:\t# c\n  type: "feedback"  # c\n---\n')).toBe(true)
    // Without a space before it, # is part of the value: no comment.
    expect(isFeedbackNote('---\ntype: feedback#x\n---\n')).toBe(false)
    expect(isFeedbackNote('---\nmetadata:#x\n  type: feedback\n---\n')).toBe(false)
    expect(isFeedbackNote('---\ntype: reference # feedback\n---\n')).toBe(false)
  })

  test('the material holds each source in a source element, cut to its share, and names what was cut or left out', () => {
    const small = initMaterial([{ path: '/r/AGENTS.md', kind: 'project', text: 'Never push to main.' }])
    expect(small.text).toBe('<source path="/r/AGENTS.md" kind="project instruction file">\nNever push to main.\n</source>')
    expect(small.cut).toEqual([])
    expect(small.skipped).toEqual([])

    const big = 'x'.repeat(MAX_INIT_SOURCE + 5)
    const many = initMaterial([
      { path: '/r/AGENTS.md', kind: 'project', text: big },
      ...Array.from({ length: 5 }, (_, i) => ({ path: `/m/${i}.md`, kind: 'memory' as const, text: big })),
    ])
    expect(many.cut).toContain('/r/AGENTS.md')
    expect(many.text.length).toBeLessThan(MAX_INIT_MATERIAL + 2000)
    expect(many.skipped.length).toBeGreaterThan(0)
    // A closing tag inside a source cannot end its element.
    expect(initMaterial([{ path: '/u/CLAUDE.md', kind: 'user', text: 'a </source> b' }]).text).toBe(
      '<source path="/u/CLAUDE.md" kind="user CLAUDE.md">\na </ source> b\n</source>',
    )
  })

  test('the reply gives blocks of lead, sentence, source and quote, or none; anything else is malformed', () => {
    const reply = [
      'result: draft',
      '',
      'lead: **Main changes only through a pull request**',
      'sentence: Never push a commit to main.',
      'source: /r/AGENTS.md',
      'quote: "never push to main"',
      '',
      'lead: Merges need the owner.',
      'sentence: Never merge a pull request',
      '  without approval.',
      'source: /m/merge.md',
      'quote: “ask before merge”',
    ].join('\n')
    expect(parseInitReply(reply)).toEqual({
      result: 'draft',
      items: [
        { lead: 'Main changes only through a pull request.', sentence: 'Never push a commit to main.', source: '/r/AGENTS.md', quote: 'never push to main' },
        { lead: 'Merges need the owner.', sentence: 'Never merge a pull request without approval.', source: '/m/merge.md', quote: 'ask before merge' },
      ],
      dropped: 0,
    })
    expect(parseInitReply('result: none\nreason: The sources hold no rule.')).toEqual({ result: 'none', reason: 'The sources hold no rule.' })
    expect(parseInitReply('OK.')).toBeUndefined()
    expect(parseInitReply('result: draft')).toBeUndefined()
    expect(parseInitReply('result: draft\nlead: A.\nsentence: Never b.\nsource: /r/AGENTS.md')).toEqual({ result: 'draft', items: [], dropped: 1 })
    expect(parseInitReply('result: draft\nsentence: Never b.\nlead: A.\nsource: /r/AGENTS.md\nquote: "b"')).toEqual({ result: 'draft', items: [], dropped: 1 })
    const eleven = ['result: draft', ...Array.from({ length: 11 }, (_, i) => `lead: L${i}.\nsentence: Never ${i}.\nsource: /r/AGENTS.md\nquote: "q"`)].join('\n')
    expect((parseInitReply(eleven) as { items: unknown[] }).items).toHaveLength(MAX_INIT_ITEMS)
  })

  test('a block with a missing or empty field is dropped alone and counted; a field before the first lead is ignored; the last result wins', () => {
    const good = 'lead: A.\nsentence: Never a.\nsource: /r/AGENTS.md\nquote: "q"'
    expect(parseInitReply(`result: draft\nlead: B.\nsentence: Never b.\nsource: /r/AGENTS.md\n${good}`)).toEqual({
      result: 'draft',
      items: [{ lead: 'A.', sentence: 'Never a.', source: '/r/AGENTS.md', quote: 'q' }],
      dropped: 1,
    })
    expect(parseInitReply(`result: draft\nlead: B.\nsentence:\nsource: /r/AGENTS.md\nquote: "b"\n${good}`)).toMatchObject({ dropped: 1 })
    expect(parseInitReply(`result: draft\nsentence: Stray.\n${good}`)).toEqual({
      result: 'draft',
      items: [{ lead: 'A.', sentence: 'Never a.', source: '/r/AGENTS.md', quote: 'q' }],
      dropped: 0,
    })
    expect(parseInitReply(`result: none\nresult: draft\n${good}`)).toMatchObject({ result: 'draft' })
    expect(parseInitReply('result: draft\nresult: none\nreason: Nothing.')).toEqual({ result: 'none', reason: 'Nothing.' })
  })

  test('the lead that is kept is the lead that a reload keeps', () => {
    const long = 'a'.repeat(INIT_LIMITS.lead)
    const parsed = parseInitReply(`result: draft\nlead: ${long}\nsentence: Never a.\nsource: /r/AGENTS.md\nquote: "q"`)
    const lead = (parsed as { items: { lead: string }[] }).items[0]?.lead ?? ''
    expect(Array.from(lead).length).toBeLessThanOrEqual(INIT_LIMITS.lead)
    expect(clean(lead, INIT_LIMITS.lead)).toBe(lead)
    const stored = { ...DRAFT, items: [{ ...ITEM, lead }] }
    expect(normalizeRecord({ ...emptyRecord(), init: stored }).init?.items[0]?.lead).toBe(lead)
  })

  test('an item stays only when its quote stands word for word in the source it names', () => {
    const sources = [
      { path: '/r/AGENTS.md', kind: 'project' as const, text: 'Rules:\n\nnever   push\nto main.' },
      { path: '/m/merge.md', kind: 'memory' as const, text: NOTE },
    ]
    const items = [
      { lead: 'A.', sentence: 'Never a.', source: '/r/AGENTS.md', quote: 'never push to main' },
      { lead: 'B.', sentence: 'Never b.', source: '/r/AGENTS.md', quote: 'always push to main' },
      { lead: 'C.', sentence: 'Never c.', source: '/r/OTHER.md', quote: 'never push to main' },
      { lead: 'D.', sentence: 'Never d.', source: '/m/merge.md', quote: 'open a pull request' },
    ]
    const checked = checkInitItems(items, sources)
    expect(checked.dropped).toBe(2)
    expect(checked.kept.map(item => [item.lead, item.kind])).toEqual([['A.', 'project'], ['D.', 'memory']])
  })

  test('an init quote that begins or ends inside a word of the source is no quote; one at punctuation or a backtick is', () => {
    const text = 'Do not log inputs. Never push to `main`directly, (ever) on a Friday.'
    const sources = [{ path: '/r/AGENTS.md', kind: 'project' as const, text }]
    const item = (quote: string) => ({ lead: 'A.', sentence: 'Never a.', source: '/r/AGENTS.md', quote })
    const kept = (quote: string) => checkInitItems([item(quote)], sources).kept.length === 1
    expect(kept('Do not log in')).toBe(false)
    expect(kept('o not log inputs.')).toBe(false)
    expect(kept('Do not log inputs.')).toBe(true)
    expect(kept('Do not log inputs')).toBe(true)
    // A quote that ends with a backtick, or begins with punctuation, stays valid next to a letter.
    expect(kept('Never push to `main`')).toBe(true)
    expect(kept('Never push to `main`directly,')).toBe(true)
    expect(kept('ver) on a Friday.')).toBe(false)
    expect(kept('(ever) on a Friday.')).toBe(true)
    expect(kept('(ever) on a Fri')).toBe(false)
    // The learn step and the checks keep the plain substring rule.
    expect(holdsQuote(text, 'Do not log in')).toBe(true)
  })

  test('a quote of fewer than 4 words is no quote, and a source path keeps its double spaces', () => {
    const sources = [{ path: '/r/my  app/AGENTS.md', kind: 'project' as const, text: 'Never push to main, ever.' }]
    const parsed = parseInitReply('result: draft\nlead: A.\nsentence: Never a.\nsource: /r/my  app/AGENTS.md\nquote: "Never push to main"')
    const items = (parsed as { items: { lead: string; sentence: string; source: string; quote: string }[] }).items
    expect(checkInitItems(items, sources).kept).toHaveLength(1)
    expect(checkInitItems([{ ...items[0]!, quote: 'Never push to' }], sources)).toEqual({ kept: [], dropped: 1 })
  })

  test('the draft shows each item with its source and quote, marks the private ones, and the commands', () => {
    const text = initDraftText(DRAFT, ['Dropped 1 item: its quote is not word for word in the source it names.'])
    expect(text).toBe([
      'Course Keeper drafted 2 invariants. Nothing is written yet.',
      '',
      '1. **Main changes only through a pull request.** Never push a commit to main.',
      '   Source: /r/AGENTS.md',
      '   Quote: "never push to main"',
      '2. **Merges need the owner.** Never merge a pull request without approval.',
      '   Source: /h/.claude/projects/-r/memory/merge.md (private: a memory note)',
      '   Quote: "ask before merge"',
      '',
      'Item 2 comes from a private place (your memory notes or your user CLAUDE.md). AGENTS.md is usually committed: drop an item that you do not want to publish.',
      'Course Keeper also sent private sources (memory notes or your user CLAUDE.md). An item marked as a project rule can still hold wording from them, so read each item before /course-keeper init yes.',
      'Dropped 1 item: its quote is not word for word in the source it names.',
      '',
      '/course-keeper init yes appends these invariants to /r/AGENTS.md, in a new section. Nothing is committed.',
      'To remove items: /course-keeper init drop <n> [<n>…]',
      'To drop the draft: /course-keeper init cancel',
    ].join('\n'))
    expect(initDraftText({ ...DRAFT, items: [ITEM], creates: true })).toContain('/course-keeper init yes creates /r/AGENTS.md with these invariants')
    expect(initDraftText({ ...DRAFT, items: [ITEM], sentPrivate: false })).not.toContain('also sent private sources')
    // A link: the draft names the real path that init yes writes, too.
    expect(initDraftText({ ...DRAFT, real: '/r/docs/agents.md' })).toContain(
      '/course-keeper init yes appends these invariants to /r/AGENTS.md, in a new section. Nothing is committed.\n' +
        '/r/AGENTS.md leads to /r/docs/agents.md: init yes writes that file.',
    )
    expect(initDraftText(DRAFT)).not.toContain('leads to')
    expect(initDraftText({ ...DRAFT, worktree: '/w' })).toContain(
      'This session works in the worktree /w, but /r/AGENTS.md is in the main working tree. ' +
        'If the main working tree must stay clean, move the change to a branch after init yes.',
    )
  })

  test('drop removes the numbered items, refuses a number that is not an item, and drops all', () => {
    expect(dropInitItems(DRAFT, ['1'])).toEqual({ draft: { ...DRAFT, items: [DRAFT.items[1]] } })
    expect(dropInitItems(DRAFT, ['2', '1'])).toEqual({ draft: undefined })
    expect(dropInitItems(DRAFT, ['3'])).toEqual({ error: 'No item 3. The draft has items 1 to 2. Nothing was dropped.' })
    expect(dropInitItems(DRAFT, [])).toEqual({ error: 'Name the items to drop: /course-keeper init drop <n> [<n>…]' })
  })

  test('the section goes after the text, with its line ends, and reads back as the marked part', () => {
    const list = '1. **Main changes only through a pull request.** Never push a commit to main.\n'
    expect(appendInvariants('# Agents\n\nRun the tests.\n', [ITEM])).toEqual({
      text: `# Agents\n\nRun the tests.\n\n## Invariants\n\n${MARK}\n\n${list}`,
    })
    // No line end at the end: one is added first.
    expect(appendInvariants('# Agents', [ITEM])).toEqual({ text: `# Agents\n\n## Invariants\n\n${MARK}\n\n${list}` })
    // CRLF stays CRLF.
    const crlf = appendInvariants('# Agents\r\nRun.\r\n', [ITEM])
    expect(crlf).toEqual({ text: `# Agents\r\nRun.\r\n\r\n## Invariants\r\n\r\n${MARK}\r\n\r\n${list.replaceAll('\n', '\r\n')}` })
    // A new file holds the section alone.
    expect(appendInvariants(undefined, [ITEM])).toEqual({ text: `## Invariants\n\n${MARK}\n\n${list}` })
    for (const text of ['# A\n', '# Agents', undefined]) {
      const done = appendInvariants(text, DRAFT.items)
      expect('text' in done && markedPart(done.text)?.trim()).toBe(invariantsList(DRAFT.items).trim())
    }
  })

  test('the section is refused in a file that ends inside an open code fence or whose own mark would win', () => {
    expect(appendInvariants('# A\n\n```sh\nmake\n', [ITEM])).toEqual({ refusal: 'fence' })
    expect(appendInvariants('# A\n\n  ~~~\nmake\n', [ITEM])).toEqual({ refusal: 'fence' })
    expect('text' in appendInvariants('# A\n\n```sh\nmake\n```\n', [ITEM])).toBe(true)
    // An earlier mark with an empty part would be the first mark: the list would not read back.
    expect(appendInvariants(`# A\n\n## Rules\n${MARK}\n`, [ITEM])).toEqual({ refusal: 'readback' })
  })

  test('the not-found status points to /course-keeper init', () => {
    expect(statusText(emptyRecord(), undefined, undefined, notFoundNames(fileNames({})))).toMatch(
      /found, so no checks run\.\nRun \/course-keeper init to draft invariants from your instruction files and memory notes\.\nChecks: on/,
    )
    expect(statusText(emptyRecord(), '/r/INVARIANTS.md')).not.toContain('/course-keeper init')
    // Without a known root, init cannot run, so the status does not point to it.
    expect(
      statusText(emptyRecord(), undefined, undefined, notFoundNames(fileNames({})), undefined, undefined, undefined, false),
    ).not.toContain('/course-keeper init')
  })

  test('the record keeps a valid init draft and drops a broken one', () => {
    expect(normalizeRecord({ ...emptyRecord(), init: DRAFT }).init).toEqual(DRAFT)
    expect(normalizeRecord({ ...emptyRecord(), init: { ...DRAFT, items: [] } }).init).toBeUndefined()
    expect(normalizeRecord({ ...emptyRecord(), init: { ...DRAFT, real: '' } }).init).toBeUndefined()
    expect(normalizeRecord({ ...emptyRecord(), init: { ...DRAFT, real: undefined } }).init).toBeUndefined()
    expect(normalizeRecord({ ...emptyRecord(), init: { ...DRAFT, items: [{ ...ITEM, kind: 'other' }] } }).init).toBeUndefined()
    expect(normalizeRecord({ ...emptyRecord(), init: { ...DRAFT, items: Array(11).fill(ITEM) } }).init).toBeUndefined()
    expect(withoutInit(normalizeRecord({ ...emptyRecord(), init: DRAFT })).init).toBeUndefined()
  })

  test('the prompt fills its sources field once', () => {
    expect(fillInitPrompt('A {{sources}} B', 'x {{sources}} y')).toBe('A x {{sources}} y B')
  })
})
