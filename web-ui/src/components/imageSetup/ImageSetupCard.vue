<template>
  <div class="card image-setup-card">
    <h3>图片生成服务</h3>
    <section class="image-setup-group" aria-labelledby="image-setup-connections">
      <h4 id="image-setup-connections">连接</h4>
      <div class="image-setup-chips">
        <linshe-button
          v-for="connection in setup.connections" :key="connection.id" variant="chip" size="sm"
          :title="connection.kind === 'comfyui' ? connection.url : `NovelAI · ${connection.url || 'image.novelai.net'}`"
          @click="editConnection(connection)"
        >
          <span class="image-setup-chip-label">{{ connection.name }}</span>
          <span v-if="connection.name !== KIND_LABELS[connection.kind]" class="image-setup-kind">{{ KIND_LABELS[connection.kind] }}</span>
        </linshe-button>
        <linshe-button variant="chip" size="sm" @click="newConnection('comfyui')">+ ComfyUI</linshe-button>
        <linshe-button variant="chip" size="sm" @click="newConnection('novelai')">+ NovelAI</linshe-button>
      </div>
    </section>
    <section class="image-setup-group" aria-labelledby="image-setup-profiles">
      <h4 id="image-setup-profiles">配置</h4>
      <div class="image-setup-chips">
        <linshe-button
          v-for="profile in setup.profiles" :key="profile.id" variant="chip" size="sm"
          :active="profile.id === setup.bindings?.default" :aria-pressed="profile.id === setup.bindings?.default"
          :title="profileTitle(profile)"
          @click="editProfile(profile)"
        >
          <span class="image-setup-chip-label">{{ profile.name }}</span>
          <span class="image-setup-kind">{{ KIND_LABELS[profile.kind] }}</span>
        </linshe-button>
        <linshe-button variant="chip" size="sm" @click="newProfile('comfyui')">+ ComfyUI 配置</linshe-button>
        <linshe-button v-if="hasNovelai" variant="chip" size="sm" @click="newProfile('novelai')">+ NovelAI 配置</linshe-button>
      </div>
    </section>
    <div class="image-setup-status" role="status">
      <span :class="['image-setup-dot', imageService.connected ? 'on' : imageService.connected === false ? 'off' : '']" aria-hidden="true"></span>
      <span>默认 · {{ defaultProfile?.name || '未选择' }}</span>
      <span v-if="imageService.connected === false" class="image-setup-status-detail">{{ imageService.message || '未连接' }}</span>
    </div>
    <div class="image-setup-actions">
      <linshe-button variant="secondary" aria-haspopup="dialog" @click="routingOpen = true">按用途分配</linshe-button>
      <linshe-button v-if="hasNovelai" variant="link" size="sm" @click="emit('show-relay')">NovelAI 推荐中转站</linshe-button>
    </div>

    <ImageConnectionModal v-model="connectionOpen" :connection="editingConnection" :kind="editingKind" @saved="apply" />
    <ImageProfileModal
      v-model="profileOpen" :profile="editingProfile" :kind="editingKind"
      :connections="setup.connections" :workflows="workflows"
      @saved="apply" @reset-workflows="emit('reset-workflows')"
    />
    <ImageRoutingModal v-model="routingOpen" :setup="setup" @saved="apply" />
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { getImageSetup, getWorkflows } from '../../api/index.js'
import { useImageServiceStatus } from '../../stores/imageService.js'
import LinsheButton from '../ui/LinsheButton.vue'
import ImageConnectionModal from './ImageConnectionModal.vue'
import ImageProfileModal from './ImageProfileModal.vue'
import ImageRoutingModal from './ImageRoutingModal.vue'
import { KIND_LABELS } from './novelaiOptions.js'

const emit = defineEmits(['changed', 'show-relay', 'reset-workflows'])
const imageService = useImageServiceStatus()
const setup = ref({ connections: [], profiles: [], bindings: { default: '', purposes: {}, comfyFallback: '' }, purposes: [] })
const workflows = ref([])
const connectionOpen = ref(false)
const profileOpen = ref(false)
const routingOpen = ref(false)
const editingConnection = ref(null)
const editingProfile = ref(null)
const editingKind = ref('comfyui')

const hasNovelai = computed(() => setup.value.connections.some(c => c.kind === 'novelai'))
const defaultProfile = computed(() => setup.value.profiles.find(p => p.id === setup.value.bindings?.default))

function profileTitle(profile) {
  if (profile.kind === 'novelai') return `${profile.name} · ${profile.model}`
  return `${profile.name} · ${profile.workflow}`
}

function apply(next) {
  if (!next) return
  setup.value = next
  emit('changed', next)
}

async function reload() {
  apply(await getImageSetup())
}

async function loadWorkflows() {
  try {
    const data = await getWorkflows()
    workflows.value = (data.workflows || []).filter(w => !w.filename.startsWith('放大细化工作流'))
  } catch {
    workflows.value = []
  }
}

function editConnection(connection) {
  editingConnection.value = connection
  connectionOpen.value = true
}

function newConnection(kind) {
  editingConnection.value = null
  editingKind.value = kind
  connectionOpen.value = true
}

function editProfile(profile) {
  editingProfile.value = profile
  loadWorkflows()
  profileOpen.value = true
}

function newProfile(kind) {
  editingProfile.value = null
  editingKind.value = kind
  loadWorkflows()
  profileOpen.value = true
}

function openRouting() {
  routingOpen.value = true
}

onMounted(() => {
  reload().catch(() => {})
  loadWorkflows()
})

defineExpose({ reload, editConnection, openRouting, setup })
</script>

<style scoped>
.image-setup-card { gap: 8px; }
.image-setup-card h3 { font-size: 15px; color: var(--text-bright); margin-bottom: 12px; font-weight: 600; }
.image-setup-actions { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; margin-top: auto; }
.image-setup-group { display: grid; gap: 6px; min-width: 0; margin-bottom: 6px; }
.image-setup-group h4 { margin: 0; color: var(--text-secondary); font-size: var(--fs-xs); font-weight: 600; }
.image-setup-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; }
.image-setup-chip-label { min-width: 0; overflow-wrap: anywhere; white-space: normal; text-align: left; }
.image-setup-kind { margin-inline-start: 6px; color: var(--text-secondary); font-size: 11px; font-weight: 500; }
.image-setup-status { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin: 8px 0; font-size: 13px; }
.image-setup-status-detail { color: var(--text-secondary); font-size: 11px; }
.image-setup-dot { width: 9px; height: 9px; border-radius: 50%; background: var(--border-strong); }
.image-setup-dot.on { background: var(--success); }
.image-setup-dot.off { background: var(--danger); }
</style>
