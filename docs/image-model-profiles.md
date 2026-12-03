# 生图模型家族与配置

## 目标

同一个游戏实例可以通过 ComfyUI 使用多个生图模型，并按用途选择工作流。默认沿用现有工作流模式和生图提供方。日报、日记和媒体配图可以分别配置，也可以跟随朋友圈。

同一提示词家族的新模型只需把工作流放入 `workflow/`，按需添加配置，再在设置中选择用途。新的提示词契约和处理逻辑由家族代码实现。

## 提示词家族

家族定义在 `agent-core/src/services/imageModels.js` 的 `IMAGE_FAMILIES`，规则正文在 `builtinRules.js`。家族决定静态 system 层的提示词规则、输出格式和处理开关的默认值。

- **`tag_hybrid`。** Anima 和 NovelAI 沿用原有规则，直接返回 `IMAGE_PROMPT_RULE` 对象，规则正文逐字节保持一致。所有处理开关默认开启。
- **`prose`。** 使用 `PROSE_IMAGE_PROMPT_RULE`，输出最多 1500 字符的英文自然语言描述。知名角色写成 `Hu Tao from Genshin Impact`，并补充外观。画面中要出现的文字用双引号包住，注明位置、大小、颜色和样式。所有处理开关默认关闭。
- **`layout_json`。** 使用 `LAYOUT_IMAGE_PROMPT_RULE`，要求 LLM 只返回一个 JSON 对象。所有处理开关默认关闭。不会自动识别，需在工作流的 `.profile.json` 中指定 `family`。

`layout_json` 的 LLM 输出为 `{caption, items:[{label, caption, text?, box:[x0,y0,x1,y1]}]}`。`box` 以左上角为原点，坐标范围为 0–1000。`compileLayoutPrompt` 按实际出图尺寸将其转换为 `{summary:{caption}, items:[{label, caption, text?, bbox:[y0,x0,y1,x1]}], bbox_coord_space:"abs_centralized", bbox_format:"yxyx"}`，再序列化写入 `画面描述`。转换后的 `bbox` 以画布中心为原点，单位为绝对像素。

## 模型配置

工作流文件本身就是模型配置，放在 Git 忽略的 `workflow/` 目录。可在同目录添加 `workflow/<name>.profile.json`，其中 `<name>` 是工作流文件名去掉 `.json` 后的部分。未指定 `family` 时，图中存在 `type` 为 `moss_image` 的 `CLIPLoader` 节点就识别为 `prose`，其余识别为 `tag_hybrid`。

`.profile.json` 的字段均可省略。

- `family` 覆盖自动识别，可选 `tag_hybrid`、`prose`、`layout_json`。
- `pipeline` 按字段覆盖家族默认值。`ragTags`、`countTags`、`escapeParens` 分别控制 RAG 标签追加、人数标签重写和括号转义。`lora`、`hires`、`globalPrompts` 分别控制运行时 LoRA 注入、高清修复和全局提示词注入。六个字段均为布尔值。
- `defaults` 支持 `artist`、`quality`、`negative` 三个字符串，仅在 `globalPrompts` 为 `false` 时生效，分别写入 `画师串`、`质量提示词`、`负面提示词`。
- `size` 支持 `multiple` 和 `minMegapixels`，分别指定宽高对齐倍数和最小像素面积。
- `rule` 是附加规则文本，接在静态 system 层的家族规则之后。

MOSS-Image 海报工作流的配置示例：

```json
{"family":"layout_json","size":{"multiple":16,"minMegapixels":1},"rule":"Posters only."}
```

配置按文件修改时间（mtime）缓存，编辑后无需重启。工作流列表会过滤 `*.profile.json`。节点仍按现有标题绑定：`画师串`、`质量提示词`、`负面提示词`、`图片的宽`、`图片的长`、`画面描述`、`lora触发词`。

`globalPrompts` 关闭时，保留图内的画师串、质量词和负面词，除非 `defaults` 为对应节点指定了值。`lora` 关闭时，应用跳过运行时 LoRA 节点和触发词注入，图内已有的 LoRA 正常加载。`hires` 关闭时，对该图发起 HiresFix 会返回错误。

`prose` 默认按原宽高比调整尺寸，将宽高对齐到 16 的倍数，并保证总面积至少为 1 MP，例如 `1000x700` 调整为 `1216x864`。

## 用途路由

用途列表维护在 `agent-core/src/services/imagePurposes.js`，包括 `chat`、`group`、`moments`、`events`、`schedule`、`mailbox`、`newspaper`、`diary` 和 `media`。`newspaper`、`diary`、`media` 未单独配置路由时继承 `moments` 的路由。

`config.workflow.routes` 将用途映射到 `turbo`、`base` 或 `workflow/` 下的 `.json` 工作流文件名，保存为设置项 `workflow_routes`。通过 `PUT /api/config/workflow-routes` 提交 `{routes}`，用途对应的值为 `''` 或 `null` 时删除该路由。设置界面的「工作流模式」弹窗提供按用途选择的下拉列表，包括「跟随模式」「跟随朋友圈」、`turbo`、`base` 和自定义工作流。

优先级为角色 `custom_workflow` > 用途路由 > 工作流模式。路由在 `turbo`、`base`、`hybrid`、`custom` 四种模式下均生效。显式路由命中时，即使生图提供方设为 NovelAI，也会使用 ComfyUI。`workflowScene: null` 的请求跳过用途路由。

路由默认是 `{}`，沿用现有 `mode`、`scene` 和 `customTemplate` 设置，无需迁移。

## 提示词与工作流解析

调用点在请求 LLM 前通过 `getImagePromptRule(purpose, {customWorkflow})` 获取规则。`generateImage` 通过 `resolveImageRoute` 按相同的路由逻辑选择工作流和家族，应用对应的尺寸、处理开关和输出转换。规则及附加文本放在静态 system 层。没有新增 LLM 调用，生图提示词的思考强度仍为 `low`。

空路由配置下的兼容性验证覆盖不同模式、场景、LoRA 和覆盖配置，共捕获 286 份 ComfyUI / NovelAI 请求载荷，改动前后逐字节一致。

## MOSS-Image

内置模板 `制图工作流-moss.json` 与 Anima 模板一样从 `agent-core/src/services/workflowTemplates.js` 恢复到 `workflow/`。可以在用途下拉列表中选择该工作流。模型文件名须与 ComfyUI 安装中的文件一致，有差异时直接编辑工作流文件。

| 部位 | 配置 |
| --- | --- |
| 模型 | `UNETLoader` 加载 `moss_image_sft_int8_convrot.safetensors`，`LoraLoaderModelOnly` 加载 `moss_sft_8step_dmd_latest.safetensors`。 |
| 文本编码 | `CLIPLoader` 使用 `type: moss_image`，文件为 `qwen3.5_9b_int8_convrot.safetensors`。 |
| VAE 与潜空间 | `flux2-vae_small`、`EmptyFlux2LatentImage`。 |
| 采样 | `KSampler`，8 步，CFG 1.5，`euler` / `simple`，使用短负面词。 |
| 尺寸 | 宽高须为 16 的倍数。官方建议总面积 1M、1.5M 或 2M 像素。 |

模板通过 `CLIPLoader` 自动识别为 `prose`。官方建议用英文写详细的自然语言描述，用双引号包住需要出现在画面里的原文，并描述其位置、大小和颜色。需要精确换行时，直接在引号内写换行。常见角色可以按名字描述，自创角色仍需提供外观。图内固定的 8 步 DMD LoRA 随工作流加载。 [OpenMOSS 用户指南](https://github.com/OpenMOSS/MOSS-Image/blob/main/USERGUIDE.md)

OpenMOSS 已公开实验性的布局格式，顶层包含 `summary` 和 `items`，每项使用 `label`、`caption`、`text` 和 `bbox` 描述区域。模型输入使用 `bbox_format: "yxyx"` 和 `bbox_coord_space: "abs_centralized"`，以画布中心为原点，按 `[y_min, x_min, y_max, x_max]` 写绝对像素坐标。应用已接入格式转换，实际布局效果仍待出图验证。 [OpenMOSS 布局规范](https://github.com/OpenMOSS/MOSS-Image/blob/main/USERGUIDE.md)

## 代码与配置的边界

Krita AI Diffusion 用 Python 的 `Arch` 枚举维护架构及其文本编码器、潜空间节点和能力，含 `anima`、`krea2` 等 18 种具体架构。内置和用户目录中的 Styles JSON 保存 checkpoint、LoRA、含 `{prompt}` 的 `style_prompt`、负面词、采样预设、步数、CFG 和分辨率，采样预设独立维护。自定义图通过专用节点标记参数。 [架构定义](https://raw.githubusercontent.com/Acly/krita-ai-diffusion/main/ai_diffusion/backend/resources.py) · [Styles 实现](https://raw.githubusercontent.com/Acly/krita-ai-diffusion/main/ai_diffusion/style.py) · [自定义图](https://docs.interstice.cloud/custom-graph)

Krita 的图构建器覆盖局部重绘、区域控制、实时模式和放大。本项目的文生图和可选高清修复使用现成图与标题绑定。代码维护通用 ComfyUI 和 NovelAI 传输、处理步骤、提示词家族与解析器，以及用途列表。工作流保存模型文件和采样参数，`.profile.json` 补充家族、处理开关、提示词默认值、尺寸约束和附加规则。

## 待验证的取舍

- **实际出图。** 目前没有可访问且装有 MOSS-Image 权重的 ComfyUI 实例，尚未验证 MOSS-Image 实际出图。文字可读性、布局坐标和人物复现都需要用样图确认。
- **显存切换。** MOSS-Image 的 5B 模型和 9B 文本编码器与 Anima、IndexTTS 共用 GPU，交错任务可能反复卸载和加载模型。`gpuQueue` 目前不区分家族。可先用低频封面观察切换开销，结合 `speechGpuPolicy.js` 看等待时间，再评估是否按家族合并任务。 [OpenMOSS 模型说明](https://github.com/OpenMOSS/MOSS-Image)
- **角色一致性。** 项目当前没有供 MOSS-Image 使用的角色 LoRA，也没有按角色配置身份策略的字段。`prose` 通过名字和外观描述人物。依赖角色 LoRA 的任务继续使用 Anima，居民封面是否切换以样图的外观复现效果为准。
- **规则质量。** `.profile.json` 中的 `rule` 会影响该工作流的整批图。当前没有试运行预览，`image_tasks` 也未记录模型配置或有效规则哈希。用同一画面需求抽查产物，比较 `prose` 对文字位置的控制与 `layout_json` 的坐标效果。
- **照相馆能力。** `photoStudioCapability` 仍通过正则匹配 `anima_(base|turbo)`。扩展照相馆支持的模型前，需要确认新工作流满足对应的能力要求。