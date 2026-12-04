export const NOVELAI_API_FORMATS = [
  { value: 'official', label: 'NovelAI 官方' },
  { value: 'native', label: 'NovelAI 原生协议中转' },
  { value: 'relay', label: 'OpenAI 兼容中转' },
]

export const NOVELAI_BUILTIN_MODELS = ['nai-diffusion-5-full', 'nai-diffusion-4-5-full', 'nai-diffusion-4-5-curated', 'nai-diffusion-4-full', 'nai-diffusion-4-curated-preview', 'nai-diffusion-3', 'nai-diffusion-furry-3']
  .map(value => ({ value, label: value }))

export const NOVELAI_RESOLUTION_PRESETS = [
  { label: '512×512', width: 512, height: 512 },
  { label: '832×1216', width: 832, height: 1216 },
  { label: '1216×832', width: 1216, height: 832 },
  { label: '1024×1024', width: 1024, height: 1024 },
  { label: '1024×1536', width: 1024, height: 1536 },
  { label: '1536×1024', width: 1536, height: 1024 },
]

export const NOVELAI_SAMPLERS = [
  { value: 'k_euler', label: 'Euler' },
  { value: 'k_euler_ancestral', label: 'Euler Ancestral' },
  { value: 'k_dpm_2', label: 'DPM 2' },
  { value: 'k_dpm_2_ancestral', label: 'DPM 2 Ancestral' },
  { value: 'k_dpmpp_2m', label: 'DPM++ 2M' },
  { value: 'k_dpmpp_2m_sde', label: 'DPM++ 2M SDE' },
  { value: 'k_dpmpp_2s_ancestral', label: 'DPM++ 2S Ancestral' },
  { value: 'k_dpmpp_sde', label: 'DPM++ SDE' },
  { value: 'ddim', label: 'DDIM' },
  { value: 'ddim_v3', label: 'DDIM V3' },
]

export const NOVELAI_NOISE_SCHEDULES = [
  { value: 'native', label: 'Native' },
  { value: 'karras', label: 'Karras' },
  { value: 'exponential', label: 'Exponential' },
  { value: 'polyexponential', label: 'Polyexponential' },
]

export const NOVELAI_PROFILE_DEFAULTS = {
  model: 'nai-diffusion-4-5-full',
  artist: '@ebora',
  width: 1216,
  height: 832,
  steps: 28,
  sampler: 'k_euler_ancestral',
  noiseSchedule: 'karras',
  guidance: 5,
  qualityPrompt: 'masterpiece, best quality, score_9, score_8, highres, absurdres, year 2025',
  negativePrompt: 'lowres, bad_anatomy, bad_hands, text, error, missing_fingers, extra_digit, fewer_digits, cropped, worst_quality, low_quality, normal_quality, jpeg_artifacts, signature, watermark, username, blurry, bad_feet, fused_fingers, too_many_fingers, long_neck, cross-eyed, mutated_hands, polar_lowres, bad_body, bad_proportions, gross_proportions, text, error, missing_fingers, missing_arms, missing_legs, extra_digit, extra_arms, extra_leg, extra_foot',
}

export const KIND_LABELS = { comfyui: 'ComfyUI', novelai: 'NovelAI' }
