// The values Course Keeper keeps in `$.state`, one record per session id.
// Old records can hold other shapes: the module validates every read
// (normalizeRecord in hooks/logic.ts).

/**
 * The person's answer to an alert. `intended` is the stored value of the
 * button "False alarm". Older versions also stored a replacement as an
 * answer. The reader moves those alerts back to the queue.
 */
export type CourseKeeperAnswer =
  | 'intended'
  | 'told the agent'
  | 'dismissed'
  | 'replaced by a newer alert'

/** One alert raised by a check, with the person's answer once given. */
export type CourseKeeperAlert = {
  /**
   * `invariant <number>`, `invariant "<the invariant's own words>"` (a vision
   * that does not number its invariants) or `instruction "<the person's words>"`.
   */
  reference: string
  /**
   * The title of the cited invariant, read from the vision when the check
   * made the alert. Absent when the vision gave none, for an instruction,
   * and in a record written before this field existed.
   */
  title?: string
  /** One sentence: what the session does, and what that contradicts. */
  alert: string
  /**
   * What the invariant or the instruction asks the agent to do instead, in
   * a few words. Absent when the check gave none, and in a record written
   * before this field existed.
   */
  instead?: string
  /** A short quote from the agent's text or action. */
  evidence: string
  /** The text for the agent, sent only when the person asks. */
  note: string
  /** When the check raised the alert, in milliseconds since the epoch. */
  shownAt: number
  /** Null while the alert is on screen or waiting for its turn. */
  answer: CourseKeeperAnswer | null
}

/** The result of the last check, or why it did not run. */
export type CourseKeeperCheck = {
  at: number
  outcome: string
}

/**
 * A draft sentence for the invariants file that `/course-keeper learn` made and that
 * waits for the person's `/course-keeper learn yes`.
 */
export type CourseKeeperDraft = {
  /** The agent's words that show the act; found in the agent's replies. */
  quote: string
  /** One plain sentence: what the agent did. */
  act: string
  /** The forms the act can take, as the draft listed them. */
  forms: string
  /** The draft's variant of the act. */
  variant: string
  /** `invariant <number>` or `new`. */
  place: string
  /** The sentence; it starts with "Never". */
  sentence: string
  /** One sound act close to the forbidden one that the sentence allows. */
  allowed: string
  /** When the draft was made, in milliseconds since the epoch. */
  draftedAt: number
  /** The session's model when the draft was made, as `/model` shows it. */
  model: string
  /**
   * The number of person messages up to and including the first row of the
   * failing turn; 0 for the rows before the first person message.
   * `/course-keeper learn yes` tests the turn that starts at this person
   * message, so a later reply that repeats the quote does not move the turn.
   * A stored draft without a whole number here of 0 or more is dropped.
   */
  personCount: number
}

/** One draft invariant of `/course-keeper init`. */
export type CourseKeeperInitItem = {
  /** The bold lead: the rule as a short statement. */
  lead: string
  /** The sentence after the lead, which names the act to avoid. */
  sentence: string
  /** The path of the source file, as the material named it. */
  source: string
  /** Words of the source that state the rule; found word for word in it. */
  quote: string
  /**
   * The kind of the source: the project's AGENTS.md or CLAUDE.md, a feedback
   * memory note, or the person's user CLAUDE.md. The last two are private.
   */
  kind: 'project' | 'memory' | 'user'
}

/** The draft of `/course-keeper init`: at most 10 items. */
export type CourseKeeperInitDraft = {
  items: CourseKeeperInitItem[]
  /** When the draft was made, in milliseconds since the epoch. */
  draftedAt: number
  /** The file that `init yes` would write when the draft was made. */
  file: 'AGENTS.md' | 'CLAUDE.md'
  /** That file's full path, as the draft shows it. */
  path: string
  /**
   * Where `init yes` writes, every link followed: the file's real path, or
   * for a new file its path under the real path of the root. The draft names
   * it when it differs from `path`.
   */
  real: string
  /** True when that file did not exist then, so `init yes` would create it. */
  creates: boolean
  /** True when a private source (a memory note or the user CLAUDE.md) was sent. */
  sentPrivate: boolean
  /**
   * The session's own worktree when it works in another worktree than the
   * main working tree, where the file is. Absent otherwise.
   */
  worktree?: string
}

/** Everything Course Keeper keeps for one session. */
export type CourseKeeperSession = {
  /** The record's shape version. */
  v: 1
  /** True once a person has typed a prompt in the session. */
  hasPerson: boolean
  /** True after `/course-keeper off`. */
  isOff: boolean
  /** The session's standing instructions, oldest first. */
  instructions: string[]
  /**
   * Standing instructions the person removed with `/course-keeper forget`,
   * oldest first; the check is told not to enforce them. Absent in a record
   * written before this field existed.
   */
  withdrawn?: string[]
  /** Alerts shown earlier in the session, with the person's answers. */
  alerts: CourseKeeperAlert[]
  /** The alert shown now, if any. */
  current: CourseKeeperAlert | null
  /** Unanswered alerts behind the current one, oldest first. */
  queue: CourseKeeperAlert[]
  /** When the current note's send started. A worker can stop before it finishes. */
  sendingSince?: number
  /** True while the person has opened the note with Details. */
  showDetails: boolean
  /**
   * True after the first press of "False alarm": the row asks the person to
   * press it again. Absent or false otherwise, and in a record written
   * before this field existed.
   */
  confirmFalseAlarm?: boolean
  lastCheck: CourseKeeperCheck | null
  /**
   * When the check in flight started, in milliseconds since the epoch; null
   * when none runs. Kept here, not in a module variable, so that a hot
   * reload does not let a second check start beside the first.
   */
  checkingSince: number | null
  /**
   * When the learn step in flight started, in milliseconds since the epoch.
   * Absent or null when none runs, and in a record written before it existed.
   */
  learningSince?: number | null
  /**
   * When the init draft step in flight started, in milliseconds since the
   * epoch. Absent or null when none runs, and in a record written before it existed.
   */
  initSince?: number | null
  /**
   * The draft that waits for `/course-keeper learn yes`. Absent when there is
   * none, and in a record written before it existed.
   */
  learn?: CourseKeeperDraft
  /**
   * The draft invariants that wait for `/course-keeper init yes`. Absent when
   * there is none, and in a record written before it existed.
   */
  init?: CourseKeeperInitDraft
}

declare module 'claude-code' {
  interface PluginState {
    'course-keeper': {
      session: StateFamily<CourseKeeperSession>
      /** The id of the session whose record this conversation last wrote. */
      holder: string
    }
  }
}
