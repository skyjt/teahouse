<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { NButton, NInput } from 'naive-ui'
import type { NwtPeer } from '../../../shared/nwt'
import { containTab } from '../utils/recipient-dialog'
import RecipientPicker from './RecipientPicker.vue'
import PantryIcon from './PantryIcon.vue'
import { nwtErrors } from '../utils/nwt-feedback'
import { tr } from '../utils/i18n'

const props = defineProps<{ peers: NwtPeer[] }>()
const emit = defineEmits<{ close: []; created: [id: string] }>()
const dialog = ref<HTMLDialogElement | null>(null)
const nameInput = ref<InstanceType<typeof NInput> | null>(null)
const name = ref('')
const selected = ref<string[]>([])
const limit = 32
const busy = ref(false)
const error = ref('')
const candidates = computed(() => props.peers.filter((p): p is NwtPeer & { uid: string } =>
  !!p.uid && p.online && p.supportsGroup === true))
const canSend = computed(() => !busy.value && !!name.value.trim() && selected.value.length > 0)

onMounted(() => { dialog.value?.showModal(); nameInput.value?.focus() })

function updateSelection(ids: string[]): void {
  selected.value = ids
  error.value = ''
}
function close(): void { if (!busy.value) emit('close') }
async function create(): Promise<void> {
  if (!canSend.value) return
  busy.value = true
  error.value = ''
  try {
    const id = crypto.randomUUID().replace(/-/g, '')
    const result = await window.pantry.createNwtGroup(name.value.trim(), [...selected.value], id)
    if (result === 'ok') emit('created', id)
    else error.value = nwtErrors[result]
  } catch { error.value = nwtErrors.network }
  finally { busy.value = false }
}
</script>
<template>
  <Teleport to="body">
    <dialog ref="dialog" class="nwt-create" aria-modal="true" aria-labelledby="nwt-create-title"
      @cancel.prevent="close" @click="event => { if (event.target === dialog) close() }">
      <form class="sheet dialog-panel recipient-panel" @submit.prevent="create" @keydown.tab="containTab">
        <header class="head">
          <h3 id="nwt-create-title">{{ tr('新建内网通群') }}</h3>
          <button type="button" class="icon-control" :disabled="busy" :aria-label="tr('关闭')" @click="close">
            <PantryIcon name="x" />
          </button>
        </header>
        <NInput ref="nameInput" v-model:value="name" :input-props="{ id: 'nwt-create-name', 'aria-label': tr('群名称') }"
          maxlength="64" :disabled="busy" :placeholder="tr('输入群名称')" />
        <RecipientPicker
          :people="candidates"
          :selected-ids="selected"
          :max-pick="limit"
          :disabled="busy"
          search-id="nwt-member-search"
          :search-hint="tr('搜索昵称、首字母或 IP')"
          :search-aria-label="tr('邀请联系人')"
          :empty-text="tr('等待支持群聊的内网通联系人上线。')"
          @update:selected-ids="updateSelection"
          @pruned="error = '有联系人已离线，已从邀请名单中移除。'"
        />
        <footer class="foot">
          <span class="status error" role="alert">{{ tr(error) }}</span>
          <NButton secondary :disabled="busy" @click="close">{{ tr('取消') }}</NButton>
          <NButton attr-type="submit" type="primary" :loading="busy" :disabled="!canSend">{{ tr('发送群邀请') }}</NButton>
        </footer>
      </form>
    </dialog>
  </Teleport>
</template>

<style scoped>
.nwt-create { position: fixed; inset: 0; margin: auto; padding: 0; overflow: visible; border: 0; background: transparent; }
.nwt-create::backdrop { background: var(--scrim); }
.sheet { margin: 0; }
.sheet > .n-input { flex: none; }
</style>
