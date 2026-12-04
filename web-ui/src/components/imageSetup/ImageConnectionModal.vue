<template>
  <linshe-modal v-model="open" :title="title" :close-disabled="busy">
    <div class="image-editor">
      <label class="image-editor-label" for="image-connection-name">名称</label>
      <linshe-input id="image-connection-name" v-model="draft.name" :placeholder="KIND_LABELS[kind]" maxlength="40" />

      <template v-if="kind === 'comfyui'">
        <label class="image-editor-label" for="image-connection-url">地址</label>
        <linshe-input id="image-connection-url" v-model="draft.url" placeholder="http://localhost:8188" />
        <div class="image-editor-switch">
          <span>跳过 TLS 证书验证</span>
          <linshe-switch v-model="skipTls" aria-label="跳过 TLS 证书验证" />
        </div>
      </template>

      <template v-else>
        <label class="image-editor-label" for="image-connection-format">连接方式</label>
        <linshe-select id="image-connection-format" v-model="draft.apiFormat" :options="NOVELAI_API_FORMATS" aria-label="NovelAI 连接方式" />
        <label class="image-editor-label" for="image-connection-url">接口地址</label>
        <linshe-input
          id="image-connection-url"
          :model-value="draft.apiFormat === 'official' ? 'https://image.novelai.net' : draft.url"
          :disabled="draft.apiFormat === 'official'"
          placeholder="支持域名、版本路径或完整生图地址"
          @update:model-value="draft.url = $event"
        />
        <Transition name="image-editor-fade" mode="out-in">
          <p :key="draft.apiFormat" class="image-editor-hint">{{ formatHint }}</p>
        </Transition>
        <label class="image-editor-label" for="image-connection-proxy">代理地址</label>
        <linshe-input id="image-connection-proxy" v-model="draft.proxyUrl" placeholder="留空读取后端 HTTP_PROXY，未设置则直连" />
        <label class="image-editor-label" for="image-connection-key">API Key</label>
        <linshe-input
          id="image-connection-key"
          v-model="apiKey"
          type="password"
          autocomplete="new-password"
          :placeholder="hasSavedKey ? `已保存 ${connection?.apiKeyPreview || ''}，留空保持不变` : '输入 API Key'"
          @input="clearKey = false"
        />
        <div v-if="hasSavedKey && !apiKey" class="image-editor-key-row">
          <linshe-button variant="link" size="sm" @click="clearKey = true">清除密钥</linshe-button>
        </div>
      </template>

      <div class="image-editor-status" role="status">
        <span :class="['image-editor-dot', health?.connected ? 'on' : health ? 'off' : '']" aria-hidden="true"></span>
        <span>{{ health?.connected ? '已连接' : health ? '未连接' : '尚未验证' }}</span>
        <span v-if="health?.error || health?.message" class="image-editor-status-detail">{{ health.error || health.message }}</span>
        <linshe-button variant="link" size="sm" :loading="testing" @click="test">测试连接</linshe-button>
      </div>
      <p v-if="error" class="image-editor-error" role="alert">{{ error }}</p>
    </div>
    <template #footer>
      <div class="image-editor-footer">
        <linshe-button v-if="connection" variant="link" tone="danger" :disabled="busy" @click="remove">删除连接</linshe-button>
        <div class="image-editor-footer-actions">
          <linshe-button variant="secondary" :disabled="busy" @click="open = false">取消</linshe-button>
          <linshe-button variant="primary" :loading="saving" :disabled="busy && !saving" @click="save">保存</linshe-button>
        </div>
      </div>
    </template>
  </linshe-modal>
</template>

<script setup>
import { computed, inject, reactive, ref, watch } from 'vue'
import { deleteImageConnection, saveImageConnection, testImageConnection } from '../../api/index.js'
import LinsheButton from '../ui/LinsheButton.vue'
import LinsheInput from '../ui/LinsheInput.vue'
import LinsheModal from '../ui/LinsheModal.vue'
import LinsheSelect from '../ui/LinsheSelect.vue'
import LinsheSwitch from '../ui/LinsheSwitch.vue'
import { KIND_LABELS, NOVELAI_API_FORMATS } from './novelaiOptions.js'
import './imageEditor.css'

const open = defineModel({ type: Boolean })
const props = defineProps({
  connection: { type: Object, default: null },
  kind: { type: String, default: 'comfyui' },
})
const emit = defineEmits(['saved'])
const confirm = inject('confirm', null)

const draft = reactive({ name: '', url: '', apiFormat: 'relay', proxyUrl: '' })
const skipTls = ref(false)
const apiKey = ref('')
const clearKey = ref(false)
const health = ref(null)
const testing = ref(false)
const saving = ref(false)
const deleting = ref(false)
const error = ref('')

const kind = computed(() => props.connection?.kind || props.kind)
const title = computed(() => props.connection ? `编辑连接 · ${props.connection.name}` : `新增 ${KIND_LABELS[kind.value]} 连接`)
const busy = computed(() => saving.value || deleting.value)
const hasSavedKey = computed(() => Boolean(props.connection?.hasApiKey) && !clearKey.value)
const formatHint = computed(() => ({
  relay: 'OpenAI 兼容中转使用 /v1/images/generations。',
  native: '原生中转使用 /ai/generate-image，请填写该站点发放的 Key。',
  official: '官方直连使用 NovelAI 账户设置中的 Persistent API Token。',
})[draft.apiFormat])

watch(open, value => {
  if (!value) return
  const c = props.connection || {}
  Object.assign(draft, {
    name: c.name || '',
    url: c.url || (kind.value === 'comfyui' ? 'http://localhost:8188' : ''),
    apiFormat: c.apiFormat || 'relay',
    proxyUrl: c.proxyUrl || '',
  })
  skipTls.value = c.tlsVerify === false
  apiKey.value = ''
  clearKey.value = false
  health.value = null
  error.value = ''
})

function payload() {
  const body = { id: props.connection?.id, kind: kind.value, name: draft.name.trim() }
  if (kind.value === 'comfyui') return { ...body, url: draft.url.trim(), tlsVerify: !skipTls.value }
  return {
    ...body, apiFormat: draft.apiFormat, url: draft.url.trim(), proxyUrl: draft.proxyUrl.trim(),
    ...(apiKey.value.trim() ? { apiKey: apiKey.value.trim() } : {}),
    ...(clearKey.value ? { clearApiKey: true } : {}),
  }
}

async function test() {
  testing.value = true
  try { health.value = await testImageConnection(payload()) } finally { testing.value = false }
}

async function save() {
  saving.value = true
  error.value = ''
  try {
    const result = await saveImageConnection(payload())
    emit('saved', result.setup)
    open.value = false
  } catch (err) {
    error.value = err.message || '保存失败'
  } finally {
    saving.value = false
  }
}

async function remove() {
  const message = `删除连接「${props.connection.name}」？`
  const ok = confirm ? await confirm({ title: '删除连接', message, okText: '删除', cancelText: '取消' }) : window.confirm(message)
  if (!ok) return
  deleting.value = true
  error.value = ''
  try {
    const result = await deleteImageConnection(props.connection.id)
    emit('saved', result.setup)
    open.value = false
  } catch (err) {
    error.value = err.message || '删除失败'
  } finally {
    deleting.value = false
  }
}
</script>
