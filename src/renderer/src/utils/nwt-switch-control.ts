import { computed, ref, type ComputedRef, type Ref } from 'vue'
import type { NwtControlState, NwtEnableIssue, NwtResult } from '../../../shared/nwt'

export interface NwtSwitchApi {
  getNwtControl(): Promise<NwtControlState>
  checkNwtAvailability(): Promise<NwtResult>
  setNwtEnabled(enabled: boolean): Promise<NwtResult>
  onNwtControlChanged(listener: () => void): () => void
}

export interface NwtSwitchControl {
  state: Ref<NwtControlState>
  checking: Ref<boolean>
  mutating: Ref<boolean>
  blocked: Ref<boolean>
  failure: Ref<NwtEnableIssue | null>
  busy: ComputedRef<boolean>
  switchDisabled: ComputedRef<boolean>
  start(): Promise<void>
  stop(): void
  refresh(): Promise<void>
  preflight(): Promise<void>
  setEnabled(value: boolean): Promise<void>
}

const issueResults = new Set<NwtEnableIssue>([
  'client-running', 'udp-9011-busy', 'udp-9012-busy', 'udp-2425-busy', 'tcp-2425-busy',
  'native-ports-busy', 'check-unavailable', 'compat-start-failed', 'compat-save-failed'
])

function asIssue(result: NwtResult): NwtEnableIssue {
  return issueResults.has(result as NwtEnableIssue) ? result as NwtEnableIssue : 'compat-start-failed'
}

export function createNwtSwitchControl(
  api: NwtSwitchApi,
  onBusy: (busy: boolean) => void = () => {}
): NwtSwitchControl {
  const state = ref<NwtControlState>({ running: false, mode: 'native', issue: null })
  const checking = ref(false)
  const mutating = ref(false)
  const initializing = ref(false)
  const blocked = ref(false)
  const failure = ref<NwtEnableIssue | null>(null)
  let active = false
  let readId = 0
  let actionId = 0
  let off: (() => void) | undefined

  const busy = computed(() => initializing.value || checking.value || mutating.value)
  const switchDisabled = computed(() => busy.value || (!state.value.running && blocked.value))

  function applySnapshot(next: NwtControlState, clearLocal: boolean): void {
    state.value = next
    if (next.running || next.issue) {
      blocked.value = !!next.issue
      failure.value = null
    } else if (clearLocal || !failure.value) {
      blocked.value = false
      failure.value = null
    }
  }

  async function refresh(clearLocal = false): Promise<void> {
    const id = ++readId
    try {
      const next = await api.getNwtControl()
      if (active && id === readId) applySnapshot(next, clearLocal)
    } catch {
      if (active && id === readId) {
        blocked.value = true
        failure.value = 'check-unavailable'
      }
    }
  }

  function remember(result: NwtResult): void {
    if (result === 'ok') {
      blocked.value = false
      failure.value = null
    } else {
      blocked.value = true
      failure.value = asIssue(result)
    }
  }

  async function start(): Promise<void> {
    if (active) return
    active = true
    checking.value = false
    mutating.value = false
    initializing.value = true
    off = api.onNwtControlChanged(() => void refresh(true))
    await refresh()
    if (!active) return
    initializing.value = false
    if (!state.value.running) void preflight()
  }

  function stop(): void {
    active = false
    readId++
    actionId++
    off?.()
    off = undefined
    checking.value = false
    mutating.value = false
    initializing.value = false
    onBusy(false)
  }

  async function preflight(): Promise<void> {
    if (!active || busy.value || state.value.running) return
    const action = ++actionId
    checking.value = true
    let result: NwtResult = 'check-unavailable'
    try {
      result = await api.checkNwtAvailability()
    } catch {
      result = 'check-unavailable'
    } finally {
      if (active && action === actionId) checking.value = false
    }
    if (!active || action !== actionId) return
    remember(result)
    await refresh()
  }

  async function setEnabled(value: boolean): Promise<void> {
    if (!active || busy.value || value === state.value.running || (!state.value.running && blocked.value && value)) return
    const action = ++actionId
    mutating.value = true
    onBusy(true)
    let result: NwtResult = 'compat-start-failed'
    try {
      result = await api.setNwtEnabled(value)
    } catch {
      result = 'compat-start-failed'
    } finally {
      if (active && action === actionId) {
        mutating.value = false
        onBusy(false)
      }
    }
    if (!active || action !== actionId) return
    remember(result)
    await refresh()
  }

  return { state, checking, mutating, blocked, failure, busy, switchDisabled, start, stop, refresh: () => refresh(), preflight, setEnabled }
}
