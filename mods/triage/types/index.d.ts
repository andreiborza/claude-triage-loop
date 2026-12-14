/** One check of the triage view. */
export type Check = {
  /** When the check ended, in milliseconds since the epoch. */
  at: number
  /** The new issues with an SLA, as Linear identifiers. */
  fresh: string[]
  /** Why the check failed, or an empty string. */
  error: string
}

declare module 'claude-code' {
  interface PluginState {
    triage: {
      isOn: boolean
      checks: Shaped<Check[]>
      /** When the timer runs the next check, in milliseconds since the epoch. */
      nextAt: number
    }
  }
}
