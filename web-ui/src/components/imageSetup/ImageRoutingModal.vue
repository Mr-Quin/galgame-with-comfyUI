<template>
  <linshe-modal
    v-model="open" title="按用途分配制图配置" wide
    :close-disabled="saving" :suspended="confirming" :before-close="canDiscard"
  >
    <div class="image-routing">
      <div class="image-routing-defaults">
        <label class="image-routing-default">
          <span>默认</span>
          <linshe-select v-model="draft.default" :options="profileOptions" :disabled="saving" aria-label="默认配置" />
        </label>
        <label class="image-routing-default">
          <span>ComfyUI 备用</span>
          <linshe-select v-model="draft.comfyFallback" :options="comfyOptions" :disabled="saving" aria-label="需要 ComfyUI 时使用的配置" />
        </label>
      </div>
      <div class="image-routing-cards">
        <div v-for="purpose in setup.purposes" :key="purpose.id" class="image-routing-card" :class="{ assigned: draft.purposes[purpose.id] }">
          <span>{{ purpose.name }}</span>
          <linshe-select
            :model-value="draft.purposes[purpose.id] || ''" :options="inheritOptions(purpose)" :disabled="saving" size="sm"
            :aria-label="`${purpose.name}使用的配置`" @update:model-value="setPurpose(purpose.id, $event)"
          />
        </div>
      </div>
      <p v-if="error" class="image-routing-error" role="alert">{{ error }}</p>
    </div>
    <template #footer>
      <linshe-button variant="secondary" :disabled="saving || confirming" @click="cancel">取消</linshe-button>
      <linshe-button variant="primary" :disabled="!dirty || confirming" :loading="saving" @click="save">保存分配</linshe-button>
    </template>
  </linshe-modal>
</template>

<script setup>
import { computed, inject, reactive, ref, watch } from 'vue'
import { saveImageBindings } from '../../api/index.js'
import LinsheButton from '../ui/LinsheButton.vue'
import LinsheModal from '../ui/LinsheModal.vue'
import LinsheSelect from '../ui/LinsheSelect.vue'
import { KIND_LABELS } from './novelaiOptions.js'

const open = defineModel({ type: Boolean })
const props = defineProps({ setup: { type: Object, required: true } })
const emit = defineEmits(['saved'])
const confirm = inject('confirm', null)

const draft = reactive({ default: '', comfyFallback: '', purposes: {} })
const saving = ref(false)
const confirming = ref(false)
const error = ref('')

const label = profile => `${profile.name} · ${KIND_LABELS[profile.kind]}`
const profileOptions = computed(() => props.setup.profiles.map(p => ({ value: p.id, label: label(p) })))
const comfyOptions = computed(() => props.setup.profiles.filter(p => p.kind === 'comfyui').map(p => ({ value: p.id, label: p.name })))
const nameOf = id => props.setup.profiles.find(p => p.id === id)?.name || '未选择'
const dirty = computed(() => {
  const saved = props.setup.bindings
  const keys = new Set([...Object.keys(saved.purposes || {}), ...Object.keys(draft.purposes)])
  return draft.default !== saved.default || draft.comfyFallback !== saved.comfyFallback
    || [...keys].some(key => (draft.purposes[key] || '') !== (saved.purposes?.[key] || ''))
})

watch(open, value => {
  if (!value) return
  const { bindings } = props.setup
  draft.default = bindings.default
  draft.comfyFallback = bindings.comfyFallback
  draft.purposes = { ...(bindings.purposes || {}) }
  error.value = ''
})

function inherited(purposeId) {
  for (let id = purposeId; id; id = props.setup.purposes.find(p => p.id === id)?.parent) {
    if (id !== purposeId && draft.purposes[id]) return { source: props.setup.purposes.find(p => p.id === id).name, id: draft.purposes[id] }
  }
  return { source: '默认', id: draft.default }
}

function inheritOptions(purpose) {
  const { source, id } = inherited(purpose.id)
  return [{ value: '', label: `跟随${source} · ${nameOf(id)}` }, ...profileOptions.value]
}

function setPurpose(id, value) {
  if (value) draft.purposes[id] = value
  else delete draft.purposes[id]
}

async function canDiscard() {
  if (saving.value || confirming.value) return false
  if (!dirty.value) return true
  confirming.value = true
  try {
    const message = '关闭后会放弃本次分配修改。'
    return confirm ? await confirm({ title: '放弃分配修改？', message, okText: '放弃修改', cancelText: '继续编辑' }) : window.confirm(message)
  } finally {
    confirming.value = false
  }
}

async function cancel() {
  if (await canDiscard()) open.value = false
}

async function save() {
  saving.value = true
  error.value = ''
  try {
    const result = await saveImageBindings({ default: draft.default, comfyFallback: draft.comfyFallback, purposes: { ...draft.purposes } })
    emit('saved', result.setup)
    open.value = false
  } catch (err) {
    error.value = err.message || '保存失败'
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
.image-routing { container-type: inline-size; display: grid; gap: 14px; padding: 14px 18px; color: var(--text-primary); }
.image-routing-defaults { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 20px; padding-bottom: 14px; border-bottom: 1px solid var(--border); }
.image-routing-default { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 10px; min-width: 0; font-size: var(--fs-md); font-weight: 600; }
.image-routing-cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.image-routing-card { display: grid; grid-template-columns: minmax(0, 0.7fr) minmax(0, 1.3fr); align-items: center; gap: 10px; min-width: 0; padding: 10px 14px; background: color-mix(in srgb, var(--bg-secondary) 68%, var(--bg-sunken)); border: 1px solid var(--border); border-radius: var(--radius-md); font-size: var(--fs-base); transition: border-color 300ms var(--ease-standard); }
.image-routing-card.assigned { border-color: color-mix(in srgb, var(--accent) 64%, var(--border)); }
.image-routing-error { margin: 0; color: var(--danger); font-size: var(--fs-sm); line-height: 1.6; }
@container (max-width: 560px) {
  .image-routing { padding: 10px; }
  .image-routing-defaults, .image-routing-cards { grid-template-columns: minmax(0, 1fr); gap: 8px; }
}
@media (prefers-reduced-motion: reduce) {
  .image-routing-card { transition: none; }
}
</style>
