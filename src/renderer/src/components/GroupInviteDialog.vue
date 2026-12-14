<script setup lang="ts">
import { tr } from '../utils/i18n'
import { computed, ref } from 'vue'
import { NButton } from 'naive-ui'
import type { GroupView } from '../../../shared/ipc'
import { GROUP_MAX_MEMBERS } from '../../../shared/protocol'
import { useGroupsStore } from '../stores/groups'
import { usePeersStore } from '../stores/peers'
import { containTab, useRecipientDialog } from '../utils/recipient-dialog'
import RecipientPicker from './RecipientPicker.vue'

const props = defineProps<{ group: GroupView }>()
const emit = defineEmits<{ close: [] }>()

const peersStore = usePeersStore()
const groupsStore = useGroupsStore()
const selectedIds = ref<string[]>([])
const inviting = ref(false)
const error = ref('')
const pickerRef = ref<InstanceType<typeof RecipientPicker> | null>(null)
const dialogRef = useRecipientDialog(() => pickerRef.value?.focusSearch(), requestClose, inviting)

const remaining = computed(() => Math.max(0, GROUP_MAX_MEMBERS - props.group.members.length))
const canInvite = computed(
  () =>
    props.group.amMember &&
    selectedIds.value.length > 0 &&
    selectedIds.value.length <= remaining.value &&
    !inviting.value
)

function updateSelection(ids: string[]): void {
  selectedIds.value = ids
  error.value = ''
}

function requestClose(): void {
  if (!inviting.value) emit('close')
}

async function invite(): Promise<void> {
  if (!canInvite.value) return
  error.value = ''
  inviting.value = true
  try {
    const updated = await window.pantry.updateGroup(props.group.groupId, {
      kind: 'invite',
      memberIds: [...selectedIds.value]
    })
    if (!updated) {
      error.value = tr('添加失败，请稍后重试')
      return
    }
    groupsStore.byId[updated.groupId] = updated
    emit('close')
  } catch {
    error.value = tr('添加失败，请稍后重试')
  } finally {
    inviting.value = false
  }
}

</script>

<template>
  <Teleport to="body">
    <div class="mask dialog-mask recipient-mask" @mousedown.self="requestClose">
      <section
        ref="dialogRef"
        class="dialog dialog-panel recipient-panel"
        @keydown.tab="containTab"
        role="dialog"
        aria-modal="true"
        aria-labelledby="group-invite-dialog-title"
        aria-describedby="group-invite-destination"
        tabindex="-1"
        @mousedown.stop
      >
        <header class="head">
          <h3 id="group-invite-dialog-title">{{ tr('添加群成员') }}</h3>
          <span id="group-invite-destination" class="destination" :title="group.name">{{ group.name }}</span>
        </header>

        <RecipientPicker
          ref="pickerRef"
          :people="peersStore.peers"
          :disabled="inviting || !group.amMember"
          :selected-ids="selectedIds"
          :excluded-ids="group.members"
          :max-pick="remaining"
          :search-aria-label="tr('搜索可添加的群成员')"
          :empty-text="peersStore.peers.length ? tr('所有联系人都已在群内') : undefined"
          @update:selected-ids="updateSelection"
        />

        <div class="foot">
          <span class="status error" aria-live="polite">{{ error || (!remaining ? tr('已满员') : '') }}</span>
          <NButton secondary :disabled="inviting" @click="requestClose">{{ tr('取消') }}</NButton>
          <NButton
            type="primary"
            :disabled="!canInvite"
            :loading="inviting"
            @click="invite"
          >
            {{ inviting ? tr('添加中') : tr('添加') }}
          </NButton>
        </div>
      </section>
    </div>
  </Teleport>
</template>
