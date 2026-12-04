<template>
  <linshe-modal v-model="open" :title="title" :close-disabled="busy">
    <div class="image-editor">
      <label class="image-editor-label" for="image-profile-name">名称</label>
      <linshe-input id="image-profile-name" v-model="draft.name" :disabled="builtin" placeholder="例如：插画风、写实" maxlength="40" />
      <label class="image-editor-label" for="image-profile-connection">连接</label>
      <linshe-select id="image-profile-connection" v-model="draft.connectionId" :options="connectionOptions" aria-label="使用的连接" />

      <template v-if="kind === 'comfyui'">
        <label class="image-editor-label" for="image-profile-workflow">工作流</label>
        <linshe-select
          id="image-profile-workflow" v-model="draft.workflow" :options="workflowOptions" :disabled="builtin"
          searchable placeholder="选择 workflow 目录里的工作流" aria-label="工作流"
        />
        <label class="image-editor-label" for="image-profile-family">提示词写法</label>
        <linshe-select id="image-profile-family" v-model="draft.family" :options="familyOptions" aria-label="提示词写法" />

        <Transition name="image-editor-fade" mode="out-in">
          <section v-if="declaredParams.length" :key="draft.workflow" class="image-editor-section" aria-label="工作流参数">
            <h4 class="image-editor-section-title">工作流参数</h4>
            <template v-for="param in declaredParams" :key="param.name">
              <div v-if="param.type === 'bool'" class="image-editor-switch">
                <span>{{ param.name }}</span>
                <linshe-switch v-model="draft.params[param.name]" :aria-label="param.name" />
              </div>
              <template v-else>
                <label class="image-editor-label" :for="`image-param-${param.name}`">{{ param.name }}</label>
                <linshe-input
                  :id="`image-param-${param.name}`"
                  v-model="draft.params[param.name]"
                  :type="param.type === 'multiline' ? 'textarea' : param.type === 'text' ? 'text' : 'number'"
                  :rows="param.type === 'multiline' ? 3 : undefined"
                  :step="param.type === 'float' ? 'any' : undefined"
                  :placeholder="String(param.default ?? '')"
                />
              </template>
            </template>
          </section>
        </Transition>

        <section v-if="isAnima" class="image-editor-section" aria-label="Anima 模型下载">
          <div class="image-editor-links">
            <span>Anima-turbo：</span>
            <a href="https://civitai.com/api/download/models/3108589?fileId=2988553" target="_blank" rel="noopener">Civitai</a>
            <a href="https://pan.quark.cn/s/8ee40c22ccc6?pwd=SWwE" target="_blank" rel="noopener">网盘</a>
          </div>
          <div class="image-editor-links">
            <span>Anima-base：</span>
            <a href="https://civitai.com/api/download/models/2945208?fileId=2824391" target="_blank" rel="noopener">Civitai</a>
            <a href="https://pan.quark.cn/s/8ee40c22ccc6?pwd=SWwE" target="_blank" rel="noopener">网盘</a>
          </div>
        </section>

        <section class="image-editor-section">
          <linshe-button variant="link" size="sm" :aria-expanded="contractOpen" aria-controls="image-profile-contract" @click="contractOpen = !contractOpen">
            节点约定
          </linshe-button>
          <CollapseTransition :show="contractOpen">
            <ul id="image-profile-contract" class="image-editor-contract">
              <li v-for="row in NODE_CONTRACT" :key="row.node"><strong>{{ row.node }}</strong><span>{{ row.desc }}</span></li>
            </ul>
          </CollapseTransition>
        </section>
      </template>

      <template v-else>
        <label class="image-editor-label" for="image-profile-model">模型</label>
        <div class="image-editor-inline">
          <linshe-select id="image-profile-model" v-model="draft.model" :options="modelOptions" searchable allow-free-input placeholder="选择或输入绘图模型" />
          <linshe-button variant="secondary" :loading="modelsLoading" @click="fetchModels">获取模型</linshe-button>
        </div>
        <p v-if="modelHint" class="image-editor-hint">{{ modelHint }}</p>
        <label class="image-editor-label" for="image-profile-quality">质量提示词</label>
        <linshe-input id="image-profile-quality" v-model="draft.qualityPrompt" />
        <label class="image-editor-label" for="image-profile-artist">画师串</label>
        <linshe-input id="image-profile-artist" v-model="draft.artist" placeholder="例如：@ebora" />
        <label class="image-editor-label" for="image-profile-negative">反向提示词</label>
        <linshe-input id="image-profile-negative" v-model="draft.negativePrompt" type="textarea" :rows="3" />
        <div class="image-editor-row">
          <div>
            <label class="image-editor-label" for="image-profile-width">宽度</label>
            <linshe-input id="image-profile-width" v-model.number="draft.width" type="number" min="64" max="4096" step="64" />
          </div>
          <div>
            <label class="image-editor-label" for="image-profile-height">高度</label>
            <linshe-input id="image-profile-height" v-model.number="draft.height" type="number" min="64" max="4096" step="64" />
          </div>
        </div>
        <div class="image-editor-presets" role="group" aria-label="分辨率预设">
          <linshe-button
            v-for="preset in NOVELAI_RESOLUTION_PRESETS" :key="preset.label" variant="chip" size="sm"
            :active="draft.width === preset.width && draft.height === preset.height"
            @click="draft.width = preset.width; draft.height = preset.height"
          >
            {{ preset.label }}
          </linshe-button>
        </div>
        <div class="image-editor-row">
          <div>
            <label class="image-editor-label" for="image-profile-sampler">采样器</label>
            <linshe-select id="image-profile-sampler" v-model="draft.sampler" :options="NOVELAI_SAMPLERS" aria-label="采样器" />
          </div>
          <div>
            <label class="image-editor-label" for="image-profile-noise">噪声调度</label>
            <linshe-select id="image-profile-noise" v-model="draft.noiseSchedule" :options="NOVELAI_NOISE_SCHEDULES" aria-label="噪声调度" />
          </div>
        </div>
        <div class="image-editor-slider-head">
          <label class="image-editor-label" for="image-profile-steps">步数</label>
          <span>{{ draft.steps }}</span>
        </div>
        <linshe-slider id="image-profile-steps" v-model="draft.steps" :min="1" :max="50" :step="1" aria-label="步数" />
        <div class="image-editor-slider-head">
          <label class="image-editor-label" for="image-profile-guidance">引导强度</label>
          <span>{{ Number(draft.guidance).toFixed(1) }}</span>
        </div>
        <linshe-slider id="image-profile-guidance" v-model="draft.guidance" :min="0" :max="10" :step="0.1" aria-label="引导强度" />
      </template>

      <p v-if="error" class="image-editor-error" role="alert">{{ error }}</p>
    </div>
    <template #footer>
      <div class="image-editor-footer">
        <linshe-button v-if="profile && !builtin" variant="link" tone="danger" :disabled="busy" @click="remove">删除配置</linshe-button>
        <linshe-button v-else-if="builtin" variant="link" tone="danger" :disabled="busy" @click="emit('reset-workflows')">重置内置工作流</linshe-button>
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
import { deleteImageProfile, saveImageProfile, testImageConnection } from '../../api/index.js'
import CollapseTransition from '../CollapseTransition.vue'
import LinsheButton from '../ui/LinsheButton.vue'
import LinsheInput from '../ui/LinsheInput.vue'
import LinsheModal from '../ui/LinsheModal.vue'
import LinsheSelect from '../ui/LinsheSelect.vue'
import LinsheSlider from '../ui/LinsheSlider.vue'
import LinsheSwitch from '../ui/LinsheSwitch.vue'
import {
  KIND_LABELS, NOVELAI_BUILTIN_MODELS, NOVELAI_NOISE_SCHEDULES, NOVELAI_PROFILE_DEFAULTS, NOVELAI_RESOLUTION_PRESETS, NOVELAI_SAMPLERS,
} from './novelaiOptions.js'
import './imageEditor.css'

const NODE_CONTRACT = [
  { node: '画面描述', desc: '本次生成的画面描述，优先替换含「请输入画面描述」的输入' },
  { node: '画师串', desc: '角色、场景或全局的画师串' },
  { node: '图片的宽', desc: '目标宽度' },
  { node: '图片的长', desc: '目标高度' },
  { node: '质量提示词', desc: '质量提示词，留空保留工作流默认' },
  { node: '负面提示词', desc: '负面提示词，留空保留工作流默认；缺少时写入 KSampler 负面输入的文本节点' },
  { node: 'lora触发词', desc: '已启用 LoRA 的触发词；LoRA 本身自动串入 LoraLoaderModelOnly 链' },
  { node: '参数:名称', desc: '在这里显示为可填写的参数，按节点第一个输入的类型给出文本、数字或开关' },
]

const open = defineModel({ type: Boolean })
const props = defineProps({
  profile: { type: Object, default: null },
  kind: { type: String, default: 'comfyui' },
  connections: { type: Array, required: true },
  workflows: { type: Array, required: true },
})
const emit = defineEmits(['saved', 'reset-workflows'])
const confirm = inject('confirm', null)

const draft = reactive({ params: {} })
const contractOpen = ref(false)
const models = ref([])
const modelsLoading = ref(false)
const modelHint = ref('')
const saving = ref(false)
const deleting = ref(false)
const error = ref('')

const kind = computed(() => props.profile?.kind || props.kind)
const builtin = computed(() => Boolean(props.profile?.builtin))
const busy = computed(() => saving.value || deleting.value)
const title = computed(() => props.profile ? `编辑配置 · ${props.profile.name}` : `新增 ${KIND_LABELS[kind.value]} 配置`)
const connectionOptions = computed(() => props.connections
  .filter(c => c.kind === kind.value)
  .map(c => ({ value: c.id, label: c.name })))
const workflowOptions = computed(() => {
  const options = props.workflows.map(w => ({ value: w.filename, label: w.label }))
  if (draft.workflow && !options.some(o => o.value === draft.workflow)) {
    options.push({ value: draft.workflow, label: `${draft.workflow.replace(/\.json$/i, '')}（缺失）` })
  }
  return options
})
const familyOptions = [
  { value: 'auto', label: '自动识别' },
  { value: 'tag_hybrid', label: '标签' },
  { value: 'prose', label: '自然语言' },
  { value: 'layout_json', label: '布局 JSON' },
]
const declaredParams = computed(() => props.workflows.find(w => w.filename === draft.workflow)?.params || [])
const isAnima = computed(() => ['turbo', 'base'].includes(props.profile?.id))
const modelOptions = computed(() => {
  const list = models.value.length ? models.value : NOVELAI_BUILTIN_MODELS
  return draft.model && !list.some(o => o.value === draft.model) ? [{ value: draft.model, label: draft.model }, ...list] : list
})

watch(open, value => {
  if (!value) return
  const p = props.profile || {}
  const firstConnection = connectionOptions.value[0]?.value || ''
  const base = { name: p.name || '', connectionId: p.connectionId || firstConnection }
  if (kind.value === 'comfyui') {
    Object.assign(draft, base, { workflow: p.workflow || '', family: p.family || 'auto', params: { ...(p.params || {}) } })
    fillSwitchDefaults()
  } else {
    Object.assign(draft, base, NOVELAI_PROFILE_DEFAULTS, p.kind === 'novelai' ? p : {}, { name: base.name, connectionId: base.connectionId })
  }
  contractOpen.value = false
  models.value = []
  modelHint.value = ''
  error.value = ''
})

function fillSwitchDefaults() {
  for (const param of declaredParams.value) {
    if (param.type === 'bool' && typeof draft.params?.[param.name] !== 'boolean') draft.params[param.name] = Boolean(param.default)
  }
}
watch(declaredParams, fillSwitchDefaults)

async function fetchModels() {
  modelsLoading.value = true
  modelHint.value = ''
  try {
    const result = await testImageConnection({ id: draft.connectionId, kind: 'novelai', model: draft.model })
    models.value = (result.models || []).map(value => ({ value, label: value }))
    if (!result.connected) modelHint.value = result.error || result.message || '连接失败'
    else if (!models.value.length) modelHint.value = '服务端没有公开模型列表，可以直接填写模型名。'
  } finally {
    modelsLoading.value = false
  }
}

function payload() {
  const body = { id: props.profile?.id, kind: kind.value, name: draft.name.trim(), connectionId: draft.connectionId }
  if (kind.value === 'comfyui') {
    const params = {}
    for (const { name } of declaredParams.value) {
      const value = draft.params[name]
      if (value !== undefined && value !== '') params[name] = value
    }
    return { ...body, workflow: draft.workflow, family: draft.family, params }
  }
  const { model, artist, qualityPrompt, negativePrompt, width, height, steps, sampler, noiseSchedule, guidance } = draft
  return { ...body, model, artist, qualityPrompt, negativePrompt, width, height, steps, sampler, noiseSchedule, guidance }
}

async function save() {
  saving.value = true
  error.value = ''
  try {
    const result = await saveImageProfile(payload())
    emit('saved', result.setup)
    open.value = false
  } catch (err) {
    error.value = err.message || '保存失败'
  } finally {
    saving.value = false
  }
}

async function remove() {
  const message = `删除配置「${props.profile.name}」？`
  const ok = confirm ? await confirm({ title: '删除配置', message, okText: '删除', cancelText: '取消' }) : window.confirm(message)
  if (!ok) return
  deleting.value = true
  error.value = ''
  try {
    const result = await deleteImageProfile(props.profile.id)
    emit('saved', result.setup)
    open.value = false
  } catch (err) {
    error.value = err.message || '删除失败'
  } finally {
    deleting.value = false
  }
}
</script>
