# 生图模型家族与配置

## 连接、配置和用途分配

生图设置分为连接、配置和用途分配三层。三层连同 `revision` 一起保存在 `system_settings` 的 `image_setup_v1` 键下，是一个 JSON 对象。代码位于 `agent-core/src/services/imageSetup.js`。

### 连接

连接指定出图服务的地址和访问方式。

- ComfyUI 连接为 `{id, kind:'comfyui', name, url, tlsVerify}`。可以添加多个连接，各自安装不同的模型。系统始终保留至少一个 ComfyUI 连接。
- NovelAI 连接为 `{id, kind:'novelai', name, apiFormat: official|native|relay, url, proxyUrl, apiKey}`。

连接被非内置配置引用时不能删除。

### 配置

配置指定在连接上运行的工作流或模型及其参数。

- ComfyUI 配置为 `{id, kind, name, connectionId, workflow, family: auto|tag_hybrid|prose|layout_json, params}`。
- NovelAI 配置为 `{id, kind, name, connectionId, model, artist, width, height, steps, sampler, noiseSchedule, guidance, qualityPrompt, negativePrompt}`。

内置配置 `turbo`、`base` 和 `moss` 始终存在，分别使用 `制图工作流.json`、`制图工作流-pro.json` 和 `制图工作流-moss.json`。内置配置的名称和工作流固定，可以修改连接、家族和参数。内置配置以及仍被用途分配引用的配置不能删除。

### 用途分配

用途分配为 `{default, purposes: {purpose: profileId}, comfyFallback}`。用途定义在 `agent-core/src/services/imagePurposes.js`。

| 用途 | 界面名称 | 上级用途 |
| --- | --- | --- |
| `chat` | 私聊 | |
| `group` | 群聊 | |
| `moments` | 朋友圈 | |
| `newspaper` | 日报 | `moments` |
| `diary` | 日记 | `moments` |
| `media` | 媒体 | `moments` |
| `events` | 奇遇 | |
| `schedule` | 日程 | |
| `mailbox` | 信箱 | |
| `town` | 小镇素材 | |

用途未单独分配时，先查上级用途，再使用 `default`。`comfyFallback` 必须指向 ComfyUI 配置。照相馆、HiresFix 源图、要求使用 ComfyUI 的游戏图片、编辑后重新生成以及头像，在选中 NovelAI 配置时改用这个备用配置。

## 请求如何选择配置

`resolveProfile` 按 `purpose ?? workflowScene ?? scene` 取路由键。没有 `purpose` 且显式传入 `workflowScene: null` 时，用途分配走 `default`。

1. 优先使用 `opts.profileId`。冻结的批次或快照以此重放当时记录的配置。
2. 未指定 `opts.profileId` 时，依次查当前用途和上级用途的分配，最后使用 `default`。
3. 请求带有 `requireComfy` 且选中 NovelAI 配置时，改用 `comfyFallback`。
4. 解析结果为 ComfyUI 时，再应用角色的 `characters.custom_workflow`。该字段保存 ComfyUI 配置 id。旧的工作流文件名仍可使用，并在被替换配置的连接上运行。

生图提示词按解析出的家族使用规则，附加规则也放在静态 system 层。思考强度仍为 `low`，没有新增 LLM 调用。

## 提示词家族

家族定义在 `agent-core/src/services/imageModels.js` 的 `IMAGE_FAMILIES`，规则正文在 `builtinRules.js`。家族决定静态 system 层的提示词规则、输出格式和处理开关的默认值。

- **`tag_hybrid`。** Anima 和 NovelAI 沿用原有规则，直接返回 `IMAGE_PROMPT_RULE` 对象，规则正文逐字节保持一致。所有处理开关默认开启。
- **`prose`。** 使用 `PROSE_IMAGE_PROMPT_RULE`，输出最多 1500 字符的英文自然语言描述。知名角色写成 `Hu Tao from Genshin Impact`，并补充外观。画面中要出现的文字用双引号包住，注明位置、大小、颜色和样式。所有处理开关默认关闭。
- **`layout_json`。** 使用 `LAYOUT_IMAGE_PROMPT_RULE`，要求 LLM 只返回一个 JSON 对象。所有处理开关默认关闭。不会自动识别，需在工作流的 `.profile.json` 中指定 `family`。

`layout_json` 的 LLM 输出为 `{caption, items:[{label, caption, text?, box:[x0,y0,x1,y1]}]}`。`box` 以左上角为原点，坐标范围为 0–1000。`compileLayoutPrompt` 按实际出图尺寸将其转换为 `{summary:{caption}, items:[{label, caption, text?, bbox:[y0,x0,y1,x1]}], bbox_coord_space:"abs_centralized", bbox_format:"yxyx"}`，再序列化写入 `画面描述`。转换后的 `bbox` 以画布中心为原点，单位为绝对像素。

## 工作流文件和参数

工作流放在 Git 忽略的 `workflow/` 目录。可以为工作流添加 `workflow/<name>.profile.json`，其中 `<name>` 是工作流文件名去掉 `.json` 后的部分。

- `family` 可选 `tag_hybrid`、`prose`、`layout_json`。ComfyUI 配置中的 `family` 只要不是 `auto`，就优先于 `.profile.json` 和自动识别。两处都未指定家族时，含有 `type` 为 `moss_image` 的 `CLIPLoader` 的工作流识别为 `prose`，其余识别为 `tag_hybrid`。
- `pipeline` 按字段覆盖家族默认值。`ragTags`、`countTags`、`escapeParens` 分别控制 RAG 标签追加、人数标签重写和括号转义。`lora` 控制运行时 LoRA 节点和触发词注入，图内已有的 LoRA 仍照常加载。`hires` 控制高清修复，关闭后对该图发起 HiresFix 会返回错误。
- `size` 的 `multiple` 和 `minMegapixels` 分别指定宽高对齐倍数和最小像素面积。`prose` 默认按原宽高比调整，将宽高对齐到 16 的倍数，并保证总面积至少为 1 MP，例如将 `1000x700` 调整为 `1216x864`。
- `rule` 是附加规则文本，接在静态 system 层的家族规则之后。

MOSS-Image 海报工作流可以使用以下配置。

```json
{"family":"layout_json","size":{"multiple":16,"minMegapixels":1},"rule":"Posters only."}
```

节点仍按 `画面描述`、`画师串`、`图片的宽`、`图片的长`、`质量提示词`、`负面提示词` 和 `lora触发词` 这些标题绑定。对应节点存在时就会填值。没有 `画师串` 节点的工作流会忽略画师串。`.profile.json` 已移除 `style` 和 `defaults`，`pipeline` 也已移除 `globalPrompts`。原先按工作流保存的风格文本和自动追加的 `In the style of {artist}.` 均已移除。

将节点标题设为 `参数:<name>` 即可声明工作流参数，也支持全角冒号。节点第一个控件的值是默认值，参数类型由该值和节点类型推断，可为 `text`、`multiline`、`int`、`float` 或 `bool`。配置编辑器会显示对应的字段。配置将设定值保存在 `params.<name>`，构建工作流时写入节点的第一个控件。代码位于 `agent-core/src/services/workflowParams.js`。

`GET /api/workflows` 列出所有工作流文件，并返回各文件的 `family`、`builtin` 和 `params`。

## ComfyUI 连接的运行方式

`comfyClient.js` 为每个 ComfyUI 连接分别缓存 `object_info`。地址与 `speechComfyUrl()` 相同的连接通过 GPU 队列与 TTS 轮流执行，其余连接直接提交。

生成的工作流记录 `extra.linsheConnectionId`，供重新生成和 HiresFix 使用原出图连接。`imageServiceHealth.js` 按本地回环 ComfyUI 连接分别跟踪健康状态，远程连接直接尝试请求。

## 旧设置迁移

启动时如果缺少 `image_setup_v1`，`agent-core/src/services/imageSetupMigration.js` 会执行一次迁移。旧设置键保留。

- `COMFYUI_URL` 和 TLS 设置迁移为 `comfyui` 连接。
- `novelai_profiles` 中每条已保存的 NovelAI 设置迁移为一个配置，当前启用的配置采用正在生效的字段。端点和密钥相同的配置共用一个 NovelAI 连接。若没有已保存的 NovelAI 设置，但生图提供方是 NovelAI 或已保存密钥，则创建 `ip_novelai` 配置。
- 工作流模式决定主要的 ComfyUI 配置。`turbo` 和 `base` 使用相应的内置配置，`custom` 为对应文件新建配置。自定义文件缺失时使用 `turbo`。
- 生图提供方为 ComfyUI 时，混合模式中与主要 ComfyUI 配置不同的场景选项迁移为用途分配。按用途保存的工作流路由也迁移为用途分配。角色保存的工作流文件名迁移为配置 id。
- 生图提供方为 NovelAI 时，`default` 指向当前启用的 NovelAI 配置，原有的混合场景映射不迁移。其他情况下，`default` 指向主要的 ComfyUI 配置。`comfyFallback` 始终指向主要的 ComfyUI 配置。

首次运行的 `autoDetectAnimaModel` 检测到只安装了 base 模型时，会把指向 `turbo` 的分配改为 `base`。原先混合模式下，`workflowScene: null` 会复用上一次使用的工作流。现在没有 `purpose` 时使用默认配置。

旧设置读取方仍可以读取 `config.comfyui.url`、`config.comfyui.tlsVerify` 和 `config.comfyui.imageProvider`。前两项取第一个 ComfyUI 连接的值，生图提供方取默认配置的类型。

## API 和设置界面

| 接口 | 用途 |
| --- | --- |
| `GET /api/image-setup` | 读取生图设置。 |
| `POST /api/image-setup/connections` | 创建连接，带 `id` 时更新。NovelAI 密钥只写，传空值会保留已保存的密钥，`clearApiKey: true` 会清除密钥。 |
| `DELETE /api/image-setup/connections/:id` | 删除连接。 |
| `POST /api/image-setup/connections/test` | 按表单中的值测试连接，需要时补入已保存的密钥。 |
| `POST /api/image-setup/profiles` | 保存配置。 |
| `DELETE /api/image-setup/profiles/:id` | 删除配置。 |
| `PUT /api/image-setup/bindings` | 保存用途分配。 |

`/api/config/workflow-*`、`/api/config/novelai/profiles*` 和 `/api/images/provider-health` 已移除。`PUT /api/config/comfy` 只接收各场景的画师串、尺寸以及质量提示词和负面提示词覆盖项。连接地址和 NovelAI 字段通过生图设置接口保存。

「图片生成服务」卡片分组显示连接和配置，默认配置会高亮。点击对应项可打开编辑器。「按用途分配」弹窗提供默认配置、ComfyUI 备用配置和每个用途的下拉框。各用途可选择「跟随…」。

原「工作流模式」弹窗已移除。「重置内置工作流」位于内置配置编辑器，编辑器同时显示节点标题约定和 Anima 下载链接。角色详情弹窗的工作流选择器列出 ComfyUI 配置。

## MOSS-Image

内置配置 `moss` 使用 `制图工作流-moss.json`，与 Anima 模板一样从 `agent-core/src/services/workflowTemplates.js` 恢复到 `workflow/`。可以在用途下拉列表中选择 `moss`。模型文件名须与所选 ComfyUI 连接中安装的文件一致，有差异时直接编辑工作流文件。

| 部位 | 配置 |
| --- | --- |
| 模型 | `UNETLoader` 加载 `moss_image_sft_int8_convrot.safetensors`，`LoraLoaderModelOnly` 加载 `moss_sft_8step_dmd_latest.safetensors`。 |
| 文本编码 | `CLIPLoader` 使用 `type: moss_image`，文件为 `qwen3.5_9b_int8_convrot.safetensors`。 |
| VAE 与潜空间 | `flux2-vae_small`、`EmptyFlux2LatentImage`。 |
| 采样 | `KSampler`，8 步，CFG 1.5，`euler` / `simple`，使用短负面词。 |
| 尺寸 | 宽高须为 16 的倍数。官方建议总面积 1M、1.5M 或 2M 像素。 |

模板通过 `CLIPLoader` 自动识别为 `prose`。官方建议用英文写详细的自然语言描述，用双引号包住需要出现在画面里的原文，并描述其位置、大小和颜色。需要精确换行时，直接在引号内写换行。常见角色可以按名字描述，自创角色仍需提供外观。图内固定的 8 步 DMD LoRA 随工作流加载。 [OpenMOSS 用户指南](https://github.com/OpenMOSS/MOSS-Image/blob/main/USERGUIDE.md)

模板用标题为 `参数:风格` 的 `PrimitiveString` 节点声明风格，默认值为空。`StringConcatenate` 在 `CLIPTextEncode` 之前将 `画面描述` 和风格文本用一个空格拼接。可以在 `moss` 配置中填写 `In the style of Honkai: Star Rail official art.`。拼接发生在工作流内，保存的 `promptRefined` 不含这段文字，也没有新增 LLM 调用。

OpenMOSS 已公开实验性的布局格式，顶层包含 `summary` 和 `items`，每项使用 `label`、`caption`、`text` 和 `bbox` 描述区域。模型输入使用 `bbox_format: "yxyx"` 和 `bbox_coord_space: "abs_centralized"`，以画布中心为原点，按 `[y_min, x_min, y_max, x_max]` 写绝对像素坐标。应用已接入格式转换，实际布局效果仍待出图验证。 [OpenMOSS 布局规范](https://github.com/OpenMOSS/MOSS-Image/blob/main/USERGUIDE.md)

## 代码与配置的边界

Krita AI Diffusion 用 Python 的 `Arch` 枚举维护架构及其文本编码器、潜空间节点和能力，含 `anima`、`krea2` 等 18 种具体架构。内置和用户目录中的 Styles JSON 保存 checkpoint、LoRA、含 `{prompt}` 的 `style_prompt`、负面词、采样预设、步数、CFG 和分辨率，采样预设独立维护。自定义图通过专用节点标记参数。 [架构定义](https://raw.githubusercontent.com/Acly/krita-ai-diffusion/main/ai_diffusion/backend/resources.py) · [Styles 实现](https://raw.githubusercontent.com/Acly/krita-ai-diffusion/main/ai_diffusion/style.py) · [自定义图](https://docs.interstice.cloud/custom-graph)

Krita 的图构建器覆盖局部重绘、区域控制、实时模式和放大。本项目的文生图和可选高清修复使用现成图与标题绑定。代码维护 ComfyUI 和 NovelAI 传输、配置解析、处理步骤、提示词家族与解析器，以及用途列表。工作流保存模型文件和采样参数，也可以用节点标题声明可编辑参数。`.profile.json` 补充家族、处理开关、尺寸约束和附加规则。生图设置保存服务连接、配置和用途分配。

## 待验证的取舍

- **实际出图。** 2026-12-03，在装有 MOSS-Image 权重的 ComfyUI 实例上使用 8 步 DMD 模板，重绘了近期 12 个奇遇、朋友圈和日报场景，角色可辨认，未出现此前只在 Anima 出图中见到的仿游戏标志水印。固定种子后，`Art style: Honkai: Star Rail, official art.` 几乎没有改变画面，`In the style of Honkai: Star Rail official art.` 让线条略清晰一些。LLM 写的风格描述改变更明显，但其中的颜色词也影响了无关场景，例如让报摊泛紫，因此未采用。日报提示词要求用报刊速写风格，出图仍偏绘画，8 步蒸馏可能限制了仅靠文本调整风格的幅度。文字渲染和 `layout_json` 坐标仍待验证。
- **显存切换。** MOSS-Image 的 5B 模型和 9B 文本编码器与 Anima、IndexTTS 共用 GPU 时，交错任务可能反复卸载和加载模型。`gpuQueue` 目前不区分家族。可先用低频封面观察切换开销，结合 `speechGpuPolicy.js` 看等待时间，再评估是否按家族合并任务。 [OpenMOSS 模型说明](https://github.com/OpenMOSS/MOSS-Image)
- **全局设置和远程连接。** 连接和配置在整个实例内共用。远程 ComfyUI 连接没有各自独立的队列。每个连接的 `object_info` 在首次使用时获取。
- **角色一致性。** 项目当前没有供 MOSS-Image 使用的角色 LoRA，也没有按角色配置身份策略的字段。`prose` 通过名字和外观描述人物。依赖角色 LoRA 的任务继续使用 Anima，居民封面是否切换以样图的外观复现效果为准。
- **规则质量。** `.profile.json` 中的 `rule` 会影响该工作流的整批图。当前没有试运行预览，`image_tasks` 也未记录模型配置或有效规则哈希。用同一画面需求抽查产物，比较 `prose` 对文字位置的控制与 `layout_json` 的坐标效果。
- **照相馆能力。** 照相馆通过 `requireComfy` 解析 ComfyUI 配置，`photoStudioCapability` 仍在工作流文本中匹配 `anima_(base|turbo)`。扩展照相馆支持的模型前，需要确认新工作流满足对应的能力要求。