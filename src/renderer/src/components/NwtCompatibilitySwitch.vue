<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { NSwitch } from 'naive-ui'
import type { NwtMode, NwtResult } from '../../../shared/nwt'
import { nwtErrors } from '../utils/nwt-feedback'
import { createNwtSwitchControl } from '../utils/nwt-switch-control'
import { tr } from '../utils/i18n'

const props = defineProps<{ surface: 'setup' | 'settings' }>()
const emit = defineEmits<{ busy: [value: boolean] }>()
const control = createNwtSwitchControl(window.pantry, value => emit('busy', value))
const modeBusy = ref(false)
const modeError = ref('')
const descriptionId = `nwt-compat-${props.surface}-description`
const feedbackId = `nwt-compat-${props.surface}-feedback`
const status = computed(() => {
  if (modeBusy.value || control.mutating.value) return tr('正在切换…')
  if (control.checking.value) return tr('检测中…')
  return control.state.value.running ? tr('已开启') : tr('已关闭')
})
const message = computed(() =>
  (control.state.value.issue ? nwtErrors[control.state.value.issue] : control.failure.value ? nwtErrors[control.failure.value] : '') ||
  modeError.value
)
const describedBy = computed(() => `${descriptionId} ${feedbackId}`)
const controlsDisabled = computed(() => control.switchDisabled.value || modeBusy.value)

function modeFailure(result: NwtResult): string {
  return result === 'ok' ? '' : nwtErrors[result as Exclude<NwtResult, 'ok'>] ?? nwtErrors.network
}

function retryAvailability(): Promise<void> {
  modeError.value = ''
  return control.preflight()
}

function toggleEnabled(value: boolean): Promise<void> {
  modeError.value = ''
  return control.setEnabled(value)
}

async function changeMode(event: Event): Promise<void> {
  const select = event.target as HTMLSelectElement
  const mode = select.value as NwtMode
  if (modeBusy.value || control.busy.value || (mode !== 'native' && mode !== 'ipmsg') || mode === control.state.value.mode) {
    select.value = control.state.value.mode
    return
  }
  modeBusy.value = true
  modeError.value = ''
  let localError = ''
  let result: NwtResult = 'network'
  try {
    result = await window.pantry.setNwtMode(mode)
    if (result !== 'ok') localError = modeFailure(result)
  } catch {
    result = 'network'
    localError = nwtErrors.network
  } finally {
    await control.refresh()
    select.value = control.state.value.mode
    const represented = result !== 'ok' && (control.state.value.issue === result || control.failure.value === result)
    modeError.value = represented ? '' : localError
    modeBusy.value = false
  }
  if (result === 'ok' && !control.state.value.running) await control.preflight()
}

onMounted(() => void control.start())
onUnmounted(() => control.stop())
</script>

<template>
  <div class="compat-switch">
    <div class="compat-row">
      <div class="compat-copy">
        <strong>{{ tr('内网通兼容') }}</strong>
        <small :id="descriptionId">{{ tr('发现局域网内的内网通用户，与他们聊天或传文件。') }}</small>
      </div>
      <div class="compat-control">
        <span class="compat-state" role="status">{{ status }}</span>
        <NSwitch
          :value="control.state.value.running"
          :disabled="controlsDisabled"
          :loading="control.busy.value || modeBusy"
          :aria-label="tr('内网通兼容')"
          :aria-describedby="describedBy"
          @update:value="toggleEnabled"
        />
      </div>
    </div>
    <div v-show="message || control.blocked.value" :id="feedbackId" class="compat-feedback" role="status" aria-live="polite">
      <span v-if="message">{{ tr(message) }}</span>
      <button v-if="control.blocked.value && !control.state.value.running" type="button" class="recheck" :disabled="control.busy.value || modeBusy" @click="retryAvailability">
        {{ tr('重新检测') }}
      </button>
    </div>
    <details v-if="surface === 'settings' && control.state.value.nativeAvailable" class="protocol-options">
      <summary>{{ tr('协议选项') }}</summary>
      <label class="protocol-field">
        <span>{{ tr('互通协议') }}</span>
        <select
          :value="control.state.value.mode"
          :disabled="control.busy.value || modeBusy"
          :aria-label="tr('互通协议')"
          @change="changeMode"
        >
          <option value="native">{{ tr('内网通原生协议') }}</option>
          <option value="ipmsg">{{ tr('飞鸽/飞秋互通') }}</option>
        </select>
      </label>
      <small v-if="control.state.value.running" class="protocol-hint">{{ tr('更换协议会暂时断开内网通会话。') }}</small>
    </details>
  </div>
</template>

<style scoped>
.compat-switch { min-width: 0; }
.compat-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-width: 0; }
.compat-copy { display: flex; flex-direction: column; gap: 4px; min-width: 0; text-align: left; }
.compat-copy strong { color: var(--text-1); font-size: 14px; font-weight: 600; }
.compat-copy small { color: var(--text-2); font-size: 12px; line-height: 1.5; }
.compat-control { display: flex; align-items: center; gap: 10px; flex: none; }
.compat-state { color: var(--text-2); font-size: 12px; white-space: nowrap; }
.compat-feedback { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 8px; padding: 8px 10px; border-radius: var(--radius-control); background: var(--danger-surface); color: var(--danger); font-size: 12px; line-height: 1.5; text-align: left; }
.recheck { flex: none; border: 1px solid var(--control-edge); border-radius: var(--radius-control); background: var(--bg-window); color: var(--text-1); min-height: 28px; padding: 3px 10px; cursor: pointer; }
.recheck:hover:enabled { background: var(--primary-weak); }
.recheck:disabled { color: var(--text-3); cursor: default; }
.protocol-options { margin-top: 10px; color: var(--text-2); font-size: 12px; text-align: left; }
.protocol-options summary { min-height: 24px; line-height: 24px; cursor: pointer; font-size: 12px; font-weight: 400; }
.protocol-field { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 8px; }
.protocol-field select { max-width: 220px; border: 1px solid var(--line); border-radius: var(--radius-control); background: var(--bg-input); color: var(--text-1); min-height: 28px; padding: 3px 8px; }
.protocol-hint { display: block; margin-top: 6px; color: var(--text-2); }
:global(.compat-step) .compat-switch { margin-bottom: 12px; }
@media (max-width: 520px) {
  .compat-row { align-items: flex-start; gap: 10px; }
  .compat-control { flex-direction: column; align-items: flex-end; gap: 4px; }
}
</style>
