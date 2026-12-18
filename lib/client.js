// dsh-synthmedia client module: the「SynthMedia」settings card on the Plugins
// page (plugins.item / plugins.row.config / plugins.bundle.config seats — the
// exact mechanism @mars.liu/dsh-cybernetics uses) plus a「媒体服务」
// conversation tab that reaches the server half through the /synthmedia
// command transport for live data (real profile set, system detection,
// download progress).
//
// Settings-card information architecture (phase two, single card, one column,
// fixed section order):
//   ① Overview    — read-only status strip + parse warnings (no actions);
//   ② Sources     — provider CARDS (collapsible <details>, DSH model-settings
//                    style): a) each DSH subscription provider card embeds its
//                    own model checkboxes (enabledDshResources) + fetch/manual
//                    add; b) each provider profile card (built-in preset or
//                    custom) embeds an available-model checkbox list written
//                    into customProfiles (built-ins as partial overrides that
//                    preserve the preset's protocol fields), connection fields
//                    and a protocol-extras JSON surface (multi-API combos);
//   ③ Priority    — one global ordered list (up/down/top → providerOrder);
//                   display order + per-modality DEFAULT only, never an
//                   automatic fallback;
//   ④ Ecosystems  — h3 + seedance cards, everything else collapsed under
//                   「未支持（仍可显式调用）」; display only;
//   ⑤ Toolchain   — ffmpeg/imagemagick/gimp/blender checkboxes → enabledTools,
//                   probe status + one-line install hint;
//   ⑥ Advanced    — outputDir/dataDir/providersPatchPath/defaultTimeoutMs,
//                   collapsed.
// Consistency: one Section component (title + one-line desc + optional
// action + content), one Row component (name + mono meta + status badge +
// right-aligned actions), and ONE write model: local draft overrides → a
// single「保存并生效」button commits ONLY the dirty fields as one mutate
// batch (host ConfigForm first, the plugin's own remote.settings.mutate —
// directMutate — as the independent fallback when no ConfigForm exists).
//
// Hand-written ModuleLoader wrapper, same format the host bundler emits and
// the same convention dsh-cybernetics ships (its lib/client.js is also
// hand-written). The registration id MUST equal the package manifest name:
// the client-modules boot graph keys rows by the manifest name and silently
// skips rows registered under any other id.
//
// The page data (built-in presets snapshot + DSH providers snapshot) is baked
// in at build time by scripts/build-client.mjs; the session tab always reads
// LIVE data from /synthmedia instead.
/* global window */
window.__ModuleLoader__.load({
	id: 'dsh-synthmedia',
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
		const react = require('react');
		const jsx = require('react/jsx-runtime');

		const PAGE_DATA = /*__PAGE_DATA__*/ {"builtins":[{"id":"local-h3","protocol":"videogen-task-api","baseUrl":"http://127.0.0.1:8791","models":["minimax-h3"],"modalities":["video"],"authEnv":"SYNTHMEDIA_LOCAL_H3_AUTH","online":false,"protocolVerified":true,"liveVerified":false,"blockRealSubmit":false},{"id":"local-h3-sidecar","protocol":"openai-video-compatible","baseUrl":"http://127.0.0.1:8000","models":["minimax-h3"],"modalities":["video"],"authEnv":"SYNTHMEDIA_LOCAL_H3_AUTH","online":false,"protocolVerified":true,"liveVerified":false,"blockRealSubmit":false},{"id":"local-qwen-image","protocol":"sd-cli-image","baseUrl":"http://127.0.0.1","models":["qwen-image"],"modalities":["image"],"online":false,"protocolVerified":true,"liveVerified":true,"blockRealSubmit":false},{"id":"local-qwen-image-uncensored","protocol":"sd-cli-image","baseUrl":"http://127.0.0.1","models":["qwen-image-2.1-uncensored"],"modalities":["image"],"online":false,"protocolVerified":true,"liveVerified":true,"blockRealSubmit":false},{"id":"local-qwen-image-uncensored-turbo4","protocol":"sd-cli-image","baseUrl":"http://127.0.0.1","models":["qwen-image-2.1-uncensored-turbo4"],"modalities":["image"],"online":false,"protocolVerified":true,"liveVerified":true,"blockRealSubmit":false},{"id":"local-qwen-image-uncensored-turbo8","protocol":"sd-cli-image","baseUrl":"http://127.0.0.1","models":["qwen-image-2.1-uncensored-turbo8"],"modalities":["image"],"online":false,"protocolVerified":true,"liveVerified":true,"blockRealSubmit":false},{"id":"local-h3-sakura","protocol":"sd-cli-video","baseUrl":"http://127.0.0.1","models":["sakura-minimax-h3-uncensored-q4km","sakura-minimax-h3-uncensored-q5km","sakura-minimax-h3-uncensored-q6k","sakura-minimax-h3-uncensored-q8"],"modalities":["video"],"online":false,"protocolVerified":true,"liveVerified":false,"blockRealSubmit":false},{"id":"zgci-h3","protocol":"openai-video-compatible","baseUrl":"https://hub.zgci.org","models":["minimax-h3"],"modalities":["video"],"authEnv":"SYNTHMEDIA_ZGCI_API_KEY","online":true,"protocolVerified":true,"liveVerified":true,"blockRealSubmit":false},{"id":"minimax-official","protocol":"minimax-video-compatible","baseUrl":"https://api.minimax.io","models":["MiniMax-H3","MiniMax-H3-Highspeed","MiniMax-H3-Lite","MiniMax-H3-Max"],"modalities":["video"],"authEnv":"MINIMAX_API_KEY","online":true,"protocolVerified":true,"liveVerified":false,"blockRealSubmit":false},{"id":"minimax-relay","protocol":"minimax-video-compatible","baseUrl":"https://minimax-relay.invalid","models":["MiniMax-H3","MiniMax-H3-Highspeed","MiniMax-H3-Lite","MiniMax-H3-Max"],"modalities":["video"],"authEnv":"SYNTHMEDIA_MINIMAX_RELAY_API_KEY","online":true,"protocolVerified":false,"liveVerified":false,"blockRealSubmit":true},{"id":"bza-seedance","protocol":"volcengine-ark-compatible","baseUrl":"https://llm.inner.bza.edu.cn/plan/v3","models":["doubao-seedance-2.0","doubao-seedance-2.0-fast","doubao-seedance-2.0-mini","doubao-seedance-2.5"],"modalities":["video"],"authEnv":"SYNTHMEDIA_BZA_API_KEY","online":true,"protocolVerified":true,"liveVerified":true,"blockRealSubmit":false},{"id":"bza-seedream","protocol":"volcengine-ark-compatible","baseUrl":"https://llm.inner.bza.edu.cn/plan/v3","models":["doubao-seedream-5.0-flash","doubao-seedream-5.0-pro"],"modalities":["image"],"authEnv":"SYNTHMEDIA_BZA_API_KEY","online":true,"protocolVerified":true,"liveVerified":true,"blockRealSubmit":false},{"id":"bza-seed-tts","protocol":"volcengine-ark-compatible","baseUrl":"https://llm.inner.bza.edu.cn/plan/v3","models":["doubao-seed-tts-2.0"],"modalities":["audio"],"authEnv":"SYNTHMEDIA_BZA_API_KEY","online":true,"protocolVerified":false,"liveVerified":false,"blockRealSubmit":true},{"id":"bza-hub-tts","protocol":"openai-audio-speech-compatible","baseUrl":"https://llm.inner.bza.edu.cn/hub","models":["cosy-voice"],"modalities":["audio"],"authEnv":"SYNTHMEDIA_ZGCI_API_KEY","online":true,"protocolVerified":true,"liveVerified":true,"blockRealSubmit":false},{"id":"dashscope-wan-video","protocol":"dashscope-wan-compatible","baseUrl":"https://dashscope.aliyuncs.com","models":["wan2.6-t2v","wan2.5-t2v-preview","wan2.2-t2v-plus","wanx2.1-t2v-turbo","wanx2.1-t2v-plus"],"modalities":["video"],"authEnv":"SYNTHMEDIA_DASHSCOPE_API_KEY","online":true,"protocolVerified":false,"liveVerified":false,"blockRealSubmit":true},{"id":"dashscope-wanx-image","protocol":"dashscope-wan-compatible","baseUrl":"https://dashscope.aliyuncs.com","models":["wanx2.1-t2i-turbo","wanx2.1-t2i-plus"],"modalities":["image"],"authEnv":"SYNTHMEDIA_DASHSCOPE_API_KEY","online":true,"protocolVerified":false,"liveVerified":false,"blockRealSubmit":true},{"id":"gemini-imagen","protocol":"google-genmedia-compatible","baseUrl":"https://generativelanguage.googleapis.com","models":["imagen-4.0-generate-001","imagen-4.0-fast-generate-001"],"modalities":["image"],"authEnv":"SYNTHMEDIA_GEMINI_API_KEY","online":true,"protocolVerified":false,"liveVerified":false,"blockRealSubmit":true},{"id":"gemini-veo","protocol":"google-genmedia-compatible","baseUrl":"https://generativelanguage.googleapis.com","models":["veo-3.1-generate-preview","veo-3.1-fast-generate-preview"],"modalities":["video"],"authEnv":"SYNTHMEDIA_GEMINI_API_KEY","online":true,"protocolVerified":false,"liveVerified":false,"blockRealSubmit":true},{"id":"openai-images","protocol":"openai-images-compatible","baseUrl":"https://api.openai.com","models":["gpt-image-1","gpt-image-1-mini"],"modalities":["image"],"authEnv":"SYNTHMEDIA_OPENAI_API_KEY","online":true,"protocolVerified":false,"liveVerified":false,"blockRealSubmit":true}],"providers":[{"id":"zai-coding-cn","displayName":"GLM (智谱)","models":[{"id":"glm-4.5-air","ecosystem":"unsupported"},{"id":"glm-4.7","ecosystem":"unsupported"},{"id":"glm-5-turbo","ecosystem":"unsupported"},{"id":"glm-5.1","ecosystem":"unsupported"},{"id":"glm-5.2","ecosystem":"unsupported"},{"id":"glm-5v-turbo","ecosystem":"unsupported"},{"id":"glm-5.3","ecosystem":"unsupported"},{"id":"glm-5.3-flash","ecosystem":"unsupported"},{"id":"glm-5.3-highspeed","ecosystem":"unsupported"},{"id":"glm-5.4","ecosystem":"unsupported"}]},{"id":"kimi","displayName":"Kimi Code","baseURL":"https://api.kimi.com/coding/v1","models":[{"id":"k3","ecosystem":"unsupported"},{"id":"k3-256k","ecosystem":"unsupported"},{"id":"kimi-for-coding","ecosystem":"unsupported"},{"id":"kimi-for-coding-highspeed","ecosystem":"unsupported"}]},{"id":"ollama","displayName":"Ollama (本地)","baseURL":"http://localhost:11434/v1","models":[{"id":"qwen3.8:latest","ecosystem":"unsupported"},{"id":"qwen3-vl:latest","ecosystem":"unsupported"}]},{"id":"zgcai-hub","displayName":"ZGCAI Model Hub (院内)","baseURL":"https://llm.inner.bza.edu.cn/hub","models":[{"id":"claude-opus-5-5","ecosystem":"unsupported"},{"id":"claude-sonnet-5-5","ecosystem":"unsupported"},{"id":"claude-haiku-5-5","ecosystem":"unsupported"},{"id":"gpt-6.1-sol","ecosystem":"unsupported"},{"id":"gpt-6.1-terra","ecosystem":"unsupported"},{"id":"gpt-6-luna","ecosystem":"unsupported"},{"id":"devin/swe-2-1","ecosystem":"unsupported"},{"id":"devin/swe-2-flash","ecosystem":"unsupported"},{"id":"deepseek-v4.1-flash","ecosystem":"unsupported"},{"id":"minimax-m4","ecosystem":"unsupported"}]},{"id":"ihainan-swe","displayName":"ihainan swe","baseURL":"https://magpie.ihainan.me","models":[{"id":"devin/swe-2-1","ecosystem":"unsupported"},{"id":"devin/swe-2-flash","ecosystem":"unsupported"}]},{"id":"minimax-cn","displayName":"MiniMax","baseURL":"https://api.minimax.cn/anthropic","models":[{"id":"MiniMax-M4","ecosystem":"unsupported"},{"id":"MiniMax-M3.1-Flash","ecosystem":"unsupported"},{"id":"MiniMax-M3","ecosystem":"unsupported"},{"id":"DeepSeek-Flash","ecosystem":"unsupported"}]},{"id":"freeai","displayName":"FreeAI","baseURL":"https://www.freeai.com/api/v1","models":[{"id":"auto/coding:free","ecosystem":"unsupported"},{"id":"auto/chat:free","ecosystem":"unsupported"},{"id":"auto/reasoning:free","ecosystem":"unsupported"}]}],"generatedAt":"2026-12-18T10:06:58.110Z"};

		//#region locale dictionaries (zh is the key-set source of truth)
		const NS = 'synthmedia';
		const zh = {
			'settings.title': 'SynthMedia 媒体生成',
			'settings.description': '六节式配置页：概览 / 资源来源 / 优先级 / 生态 / 工具链 / 高级。修改先入草稿，由「保存并生效」一次性提交；凭据只保存环境变量名，永不保存密钥值。',
			'settings.cardLabel': 'SynthMedia 配置',
			'settings.summaryReady': '{n} 个 ProviderProfile 生效中',
			'settings.unavailable': '设置通道不可用（宿主未提供该插件的 ConfigForm）。重启宿主后重试。',
			'settings.saving': '保存中…',
			'settings.saveFailed': '保存失败，请重试。',
			'settings.saved': '已保存并生效。',
			'settings.save': '保存并生效',
			'settings.saveDirty': '有 {n} 项未保存的修改，离开页面前请保存。',
			'section.overview': '概览',
			'section.overviewDesc': '当前生效配置一览（纯状态，无操作）。',
			'section.sources': '资源来源',
			'section.sourcesDesc': 'DSH 订阅账户资源勾选与自建影像 Provider 管理；修改先入草稿，统一由「保存并生效」提交。',
			'section.priority': '优先级',
			'section.priorityDesc': '生成时仍需显式指定 backend；此顺序只决定各模态「默认」profile 与展示顺序，不会自动 fallback。靠前优先。',
			'section.ecosystems': '生态',
			'section.ecosystemsDesc': '当前先支持 H3 与 Seedance 两个生态；其余生态不参与默认路由，仍可通过显式 backend id 调用。',
			'section.toolchain': '工具链',
			'section.toolchainDesc': '勾选后插件才探测并使用对应本地工具；未勾选的不探测（与后端一致）。',
			'section.advanced': '高级',
			'section.advancedDesc': '目录、补丁路径与超时；改动保存后随插件重载生效。',
			'overview.profiles': '生效 Profile',
			'overview.defaults': '各模态默认',
			'overview.noDefault': '（无）',
			'overview.h3': '离线 H3 判定',
			'overview.h3Unknown': '未检测（到会话「媒体服务」页运行检测获取）',
			'overview.toolsReady': '工具链就绪',
			'overview.warnings': '解析告警',
			'sources.dsh': 'DSH 订阅账户',
			'sources.dshDesc': '勾选要暴露给 SynthMedia 的媒体资源（写入 enabledDshResources，元素形如 "providerId::modelId"）。仅 H3 / Seedance 生态可勾选，其余整行置灰「暂不支持」；勾选后点「应用勾选」生成自定义 Profile 草稿。',
			'sources.custom': '自建 Provider（影像专用）',
			'sources.customDesc': '新建 SynthMedia 专用 Profile（id、协议、baseURL、凭据环境变量名、模型 id、模态、在线开关）；写入 customProfiles。凭据只保存环境变量名。',
			'badge.protocol': '协议✓', 'badge.noProtocol': '协议✗', 'badge.live': '实测✓', 'badge.noLive': '实测✗',
			'badge.blocked': '已封锁', 'badge.offline': '离线', 'badge.online': '在线',
			'badge.supported': '支持', 'badge.unsupported': '暂不支持', 'badge.default': '默认', 'badge.custom': 'custom', 'badge.overridden': '已覆盖',
			'import.apply': '应用勾选（生成 Profile 草稿）',
			'import.authEnv': '凭据环境变量名',
			'import.none': '（构建时未发现 DSH providers 数据；可在会话「媒体服务」页用 /synthmedia providers 查看实时清单）',
			'import.unsupported': '暂不支持',
			'import.manualHint': 'DSH providers 只声明 LLM 聊天模型；打开配置页时会尝试 GET {baseURL}/v1/models 动态拉取真实模型清单（可选 Bearer token，仅内存），拉取失败回退为按 baseURL 匹配内置 preset 推荐媒体模型，也可手动补充模型 id。',
			'import.manualPlaceholder': '手动补充模型 id',
			'import.manualAdd': '补充',
			'import.appliedDraft': '已生成 {n} 个自定义 Profile 草稿，点「保存并生效」后提交。',
			'import.tokenLabel': 'Bearer token（可选，仅本次内存使用，不保存）',
			'import.tokenPlaceholder': '留空 = 匿名拉取',
			'import.fetch': '拉取模型', 'import.fetching': '拉取中…',
			'import.fetchOk': '已拉取 {n} 个模型',
			'import.fetchFailed': '动态拉取失败（网络/CORS/鉴权），已回退为内置 preset 建议。',
			'import.unsupportedHeader': '暂不支持（非媒体 LLM / 未支持生态，均不可勾选）',
			'priority.top': '置顶', 'priority.up': '上移', 'priority.down': '下移',
			'priority.default': '默认',
			'priority.rank': '优先级第 {n} 位',
			'priority.empty': '暂无 Profile。',
			'eco.h3': 'MiniMax H3', 'eco.seedance': '火山 Seedance',
			'eco.families.h3': '模型家族：minimax-h3（video）',
			'eco.families.seedance': '模型家族：doubao-seedance（video）/ doubao-seedream（image）/ seed-tts（audio）',
			'eco.profiles': '当前 Profile 数',
			'eco.defaultHit': '默认命中：是',
			'eco.defaultMiss': '默认命中：否',
			'eco.unsupportedHeader': '未支持（仍可显式调用）',
			'tool.installed': '已装', 'tool.missing': '未装',
			'tool.notProbed': '未勾选（不探测）',
			'custom.add': '添加', 'custom.update': '保存修改', 'custom.delete': '删除', 'custom.edit': '编辑',
			'custom.confirmDelete': '确认删除？',
			'custom.revert': '还原为内置默认',
			'custom.deleted': '{id} 已从草稿移除，点「保存并生效」后提交。',
			'custom.savedDraft': '{id} 已写入草稿，点「保存并生效」后提交。',
			'custom.test': '测试连接', 'custom.testing': '测试中…',
			'custom.testOk': '可达 · {n} 个模型',
			'custom.testFail': '不可达（网络/CORS/鉴权）',
			'custom.field.id': 'Profile id', 'custom.field.protocol': '协议',
			'custom.field.baseUrl': 'Base URL', 'custom.field.authEnv': '凭据环境变量名',
			'custom.field.models': '模型 id（逗号分隔）', 'custom.field.modalities': '模态（逗号分隔 video/image/audio）',
			'custom.field.online': '在线（可发起真实调用）',
			'custom.invalid': '表单校验失败：{msg}',
			'custom.empty': '暂无自定义 Profile。',
			'custom.field.extras': '协议扩展字段（JSON）',
			'provider.models': '可用模型',
			'provider.enabledCount': '已启用 {n}/{m}',
			'provider.settings': '连接设置',
			'provider.extrasHint': '协议扩展字段（JSON 对象）：paths / tts / extraBody / queryParams / headers / timeoutMs / pollIntervalMs / defaultDurationSeconds / syncEndpoint / submitEncoding / secondsAsString / cancelMethod —— 不同协议、多 API 组合在此按需扩展。认证类 header（Authorization / X-Api-Key / api-key 等）不接受静态值——凭据只能走 authEnv（环境变量名）+ authHeader。',
			'provider.extrasInvalid': '扩展字段不是合法 JSON 对象：{msg}',
			'provider.overrideNote': '内置 Profile：勾选/取消模型生成 partial 覆盖草稿（保留协议默认字段），点「保存并生效」提交。',
			'provider.customNote': '自定义 Profile：勾选结果直接写入该 Profile 的模型列表。',
			'prof.manualPlaceholder': '补充该 Provider 的模型 id',
			// Legacy-shape migration notice: shown when a stored partial override
			// still carries explicit connection fields (the pre-dirty-tracking
			// write shape). Informational only — never auto-rewrites; the user
			// decides per entry (revert → re-toggle, or keep it when the fields
			// are intentional overrides).
			'legacy.title': '检测到旧形态覆盖条目（{n} 个）',
			'legacy.body': '以下 partial 覆盖显式携带了连接字段（baseUrl / protocol / online 等）：{ids}。这类字段会把构建时的取值固化进配置——若运维通过 backends[]/env 定制了 baseUrl 或协议演进，固化值会掩盖它。新版编辑器只在字段被实际修改时才写入（字段级 dirty-tracking），纯模型勾选保持稀疏。建议逐条评估：若连接字段不是有意定制，请对该 Provider 点「还原为内置默认」后重新勾选模型；若是有意定制（如自建网关地址），可保留。此提示不阻止使用，也不会自动改写配置。',
			'advanced.outputDir': 'outputDir',
			'advanced.dataDir': 'dataDir',
			'advanced.providersPatchPath': 'providersPatchPath',
			'advanced.defaultTimeoutMs': 'defaultTimeoutMs（毫秒）',
			'corrupt': '存储的自定义配置有问题：{msg}',
			'view.tab': '媒体服务',
			'view.description': '实时 Profile 数据、系统资源检测与离线 H3 下载。',
			'view.needsSession': '此视图需要会话命令通道（remote.commands）。',
			'view.detect': '检测系统资源', 'view.detecting': '检测中…',
			'view.refresh': '刷新数据', 'view.loading': '加载中…',
			'view.profiles': '实时 Profile 列表', 'view.dl': '离线 H3 模型下载',
			'view.dlStart': '开始下载', 'view.dlCancel': '取消', 'view.dlUrlPending': 'URL 待填（编辑插件数据目录 downloads.json 后可用）',
			'view.dlRunning': '下载中…每 3 秒自动刷新',
			'view.verdict': '离线 H3 可行性',
			'view.verdictFull': '充足', 'view.verdictTight': '勉强', 'view.verdictNo': '不足',
			// 「工作台」conversation tab (direct GUI submit, no agent round-trip).
			'wb.tab': '工作台',
			'wb.description': '选图像/视频模型、填提示词与参数，直接提交生成并在本页查看进度与产物（任务归属当前会话）。',
			'wb.degraded': '工作台接口不可用：宿主未注入页面令牌，或新路由尚未注册。请重启 DSH 宿主并硬刷新浏览器后重试。',
			'wb.loading': '加载模型清单…',
			'wb.loadError': '模型清单读取失败：',
			'wb.reload': '重新加载清单',
			'wb.modality': '模态',
			'wb.modality.image': '图像',
			'wb.modality.video': '视频',
			'wb.backend': '后端 / Provider',
			'wb.model': '模型',
			'wb.prompt': '提示词（必填）',
			'wb.promptPlaceholder': '主体 + 风格 + 光线 + 构图…',
			'wb.negativePrompt': '负面提示词（可选）',
			'wb.size': '尺寸 / 分辨率',
			'wb.sizeHint': '建议值来自模型能力；也可填像素尺寸（如 1280x720）。',
			'wb.duration': '时长（秒）',
			'wb.durationHint': '按模型能力限制；留空用后端默认。',
			'wb.seed': '随机种子（可选）',
			'wb.submit': '生成',
			'wb.submitting': '提交中…',
			'wb.submitted': '已提交任务',
			'wb.recent': '本会话最近提交',
			'wb.submitError': '提交失败：',
			'wb.tokenStale': '页面授权令牌已过期（dsh web 重启后会轮换）。请点击右侧按钮刷新页面后重试。',
			'wb.refreshPage': '刷新页面',
			'wb.promptRequired': '请先填写提示词。',
			'wb.pickModel': '请选择后端与模型。',
			'wb.noModels': '该模态下没有可用模型（请到配置页启用 Provider/模型）。',
			'wb.submitBlocked': '该后端未通过提交闸（协议未验证或已封锁真实提交），只能查看，不能提交。',
			'wb.notes': '模型说明',
			'wb.status': '状态',
			'wb.progress': '进度',
			'wb.elapsed': '耗时',
			'wb.refreshJob': '刷新状态',
			'wb.cancel': '取消任务',
			'wb.cancelling': '取消中…',
			'wb.cancelled': '已请求取消。',
			'wb.pollError': '任务状态读取失败：',
			'wb.jobMissing': '任务未出现在本会话的任务列表里（可能尚未落盘或已被清理）。',
			'wb.artifacts': '产物',
			'wb.download': '下载',
			'wb.open': '新窗口打开',
			'wb.noArtifactRoute': '宿主未提供产物路由，无法内联预览；请到任务列表复制路径。',
			'wb.costNote': '真实提交按模型计费；视频建议先用短时长 / 720p 试跑。',
			'wb.default': '默认',
			'wb.rank': '优先级第 {n} 位',
			'wb.eco': '生态',
			'wb.outputDir': '输出目录（可选）',
			'wb.outputDirPlaceholder': '留空使用默认输出目录',
			'wb.outputDirHint': '默认目录：',
			'wb.outputDirActual': '实际输出目录',
			'wb.refImages': '参考图（可选）',
			'wb.refHint': '仅 JPEG / PNG / WebP，最多 {n} 张；参考图只保存在内存里，刷新页面后需重新选择。',
			'wb.refAdd': '选择图片',
			'wb.refRemove': '移除',
			'wb.refUnsupported': '该模型不支持参考图（仍可正常文生图 / 文生视频）。',
			'wb.framesTitle': '首尾帧（可选）',
			'wb.firstFrame': '首帧图（可选）',
			'wb.lastFrame': '尾帧图（可选）',
			'wb.framesHint': '可只填首帧、只填尾帧，或同时填两张；图片仅在内存中提交，不上传第三方存储。',
			'wb.framesUnsupported': '该模型不支持首尾帧（仍可正常文生视频）。',
			'wb.frameRemove': '移除',
			'wb.frameBadType': '首尾帧仅支持 JPEG / PNG / WebP 图片。',
			'wb.frameTooLarge': '首尾帧图片过大，请换小一点的文件。',
			'wb.frameReadError': '读取首尾帧图片失败。',
			'wb.refLimit': '参考图最多 {n} 张。',
			'wb.refBadType': '仅支持 JPEG / PNG / WebP 图片。',
			'wb.refTooLarge': '图片过大，请换一张较小的图片。',
			'wb.refReadError': '读取图片失败，请重试。',
			'wb.cleanup': '清理产物',
			'wb.cleanupPlanning': '正在统计…',
			'wb.cleanupTitle': '确认清理产物',
			'wb.cleanupPlan': '{jobs} 个任务 / {files} 个文件 / 约 {size}',
			'wb.cleanupScope': '范围',
			'wb.cleanupScopeAll': '全部历史（含其它会话）',
			'wb.cleanupScopeSession': '本会话',
			'wb.cleanupScopeJob': '当前任务',
			'wb.cleanupIrreversible': '此操作不可撤销；需要保留的产物请先下载保存。',
			'wb.cleanupDeleteRecords': '保留任务记录（只删产物文件）',
			'wb.cleanupPlanRecords': '将删除 {n} 条任务记录（含 job.json 与索引指针）',
			'wb.cleanupPlanKeepRecords': '仅删除产物文件，任务记录会保留',
			'wb.cleanupConfirm': '确认清理（{n} 个任务）',
			'wb.cleanupCancel': '取消',
			'wb.cleanupRunning': '清理中…',
			'wb.cleanupError': '清理失败：',
			'wb.cleanupDone': '已清理 {files} 个文件，共 {size}',
			'wb.cleanupDoneRecords': '已删除 {records} 条任务记录',
			'wb.cleanupSkipped': '跳过 {n} 项：{reasons}',
			'wb.cleanupNone': '没有可清理的任务。',
			'wb.cleanupNoJob': '当前没有选中的任务。',
			'wb.cleanupRouteUnavailable': '清理接口不可用：宿主尚未加载新路由，请重启 DSH 宿主并硬刷新浏览器后重试',
			'jobs.title': '生成任务',
			'tab.description': '当前会话正在生成的媒体任务：进度、耗时、错误与产物。',
			'jobs.empty': '当前会话没有生成任务。用 synthmedia_generate 工具发起生成后，这里会显示进度（页签可见时自动刷新）。',
			'jobs.refresh': '刷新',
			'jobs.more': '加载更早的任务',
			'jobs.error': '任务列表读取失败：',
			'jobs.running': '运行中', 'jobs.done': '已完成',
			'jobs.artifacts': '产物',
			'jobs.cancel': '取消', 'jobs.cancelling': '取消中…',
			'jobs.cancelled': '已请求取消。',
			'jobs.revealed': '已在文件管理器中打开。',
			'jobs.copied': '已复制到剪贴板。',
			'jobs.copyFailed': '复制失败（浏览器不支持剪贴板），路径：',
			'jobs.menu.download': '下载文件',
			'jobs.menu.copyRel': '复制相对路径',
			'jobs.menu.copyAbs': '复制绝对路径',
			'jobs.menu.reveal': '打开所在目录',
			'jobs.menu.preview': '在 Sidebar 预览',
			'jobs.noDownload': '宿主未提供下载通道，下载已隐藏。',
			'jobs.noPreview': 'Sidebar 预览不可用（better-sidebar 未启用），已复制绝对路径。',
			'jobs.noTransport': '页签读不到命令通道（ctx.remote.commands 不在该 Sidebar 上下文里）。请刷新页面重试；也可以在对话页的「媒体服务」查看任务。',
			'jobs.timeout': '任务列表读取超时（命令通道无响应）。',
			'jobs.elapsed': '耗时',
			'jobs.close': '关闭',
		};
		const en = {
			'settings.title': 'SynthMedia media generation',
			'settings.description': 'Six-section settings page: Overview / Sources / Priority / Ecosystems / Toolchain / Advanced. Edits stay in a local draft; one「Save & apply」button commits them. Credentials are stored as env-var NAMES only, never values.',
			'settings.cardLabel': 'SynthMedia settings',
			'settings.summaryReady': '{n} provider profile(s) effective',
			'settings.unavailable': 'Settings transport unavailable (host does not serve this plugin ConfigForm yet). Restart the host and retry.',
			'settings.saving': 'Saving…',
			'settings.saveFailed': 'Save failed, please retry.',
			'settings.saved': 'Saved and applied.',
			'settings.save': 'Save & apply',
			'settings.saveDirty': '{n} unsaved change(s) — save before leaving this page.',
			'section.overview': 'Overview',
			'section.overviewDesc': 'Read-only snapshot of the effective configuration (status only, no actions).',
			'section.sources': 'Sources',
			'section.sourcesDesc': 'DSH subscription resources and self-built media providers; edits stay in the draft and are committed by「Save & apply」.',
			'section.priority': 'Priority',
			'section.priorityDesc': 'Generation still takes an explicit backend; this order only picks each modality\'s DEFAULT profile and the display order — never an automatic fallback. Earlier wins.',
			'section.ecosystems': 'Ecosystems',
			'section.ecosystemsDesc': 'Currently H3 and Seedance are supported; other ecosystems never become the default but remain callable via an explicit backend id.',
			'section.toolchain': 'Toolchain',
			'section.toolchainDesc': 'Only checked tools are probed and used by the plugin; unchecked ones are never probed (matches the backend).',
			'section.advanced': 'Advanced',
			'section.advancedDesc': 'Directories, patch path and timeout; saved changes take effect with the plugin reload.',
			'overview.profiles': 'Effective profiles',
			'overview.defaults': 'Default per modality',
			'overview.noDefault': '(none)',
			'overview.h3': 'Offline H3 verdict',
			'overview.h3Unknown': 'Not detected (run detection on the「Media」session tab)',
			'overview.toolsReady': 'Toolchain ready',
			'overview.warnings': 'Parse warnings',
			'sources.dsh': 'DSH subscription account',
			'sources.dshDesc': 'Check media resources to expose to SynthMedia (writes enabledDshResources, entries shaped "providerId::modelId"). Only H3 / Seedance ecosystems are checkable; everything else is greyed out; then press「Apply selection」to generate custom-profile drafts.',
			'sources.custom': 'Self-built provider (media only)',
			'sources.customDesc': 'Create SynthMedia-specific profiles (id, protocol, baseURL, credential env-var name, model ids, modalities, online switch); writes customProfiles. Credentials are stored as env-var names only.',
			'badge.protocol': 'proto✓', 'badge.noProtocol': 'proto✗', 'badge.live': 'live✓', 'badge.noLive': 'live✗',
			'badge.blocked': 'blocked', 'badge.offline': 'offline', 'badge.online': 'online',
			'badge.supported': 'supported', 'badge.unsupported': 'unsupported', 'badge.default': 'default', 'badge.custom': 'custom', 'badge.overridden': 'overridden',
			'import.apply': 'Apply selection (generates profile drafts)',
			'import.authEnv': 'Credential env var name',
			'import.none': '(No DSH-provider snapshot baked at build time; use /synthmedia providers in the session tab for live data)',
			'import.unsupported': 'unsupported',
			'import.manualHint': 'DSH providers declare LLM chat models only; opening the page tries GET {baseURL}/v1/models for the live model list (optional Bearer token, memory only). On failure it falls back to baseURL-matched built-in preset suggestions, and model ids can always be added manually.',
			'import.manualPlaceholder': 'Add a model id manually',
			'import.manualAdd': 'Add',
			'import.appliedDraft': 'Generated {n} custom profile draft(s); press「Save & apply」to commit.',
			'import.tokenLabel': 'Bearer token (optional, memory only, never stored)',
			'import.tokenPlaceholder': 'empty = anonymous fetch',
			'import.fetch': 'Fetch models', 'import.fetching': 'Fetching…',
			'import.fetchOk': 'Fetched {n} model(s)',
			'import.fetchFailed': 'Live fetch failed (network/CORS/auth); fell back to built-in preset suggestions.',
			'import.unsupportedHeader': 'Unsupported (non-media LLM / unsupported ecosystems — not checkable)',
			'priority.top': 'Top', 'priority.up': 'Up', 'priority.down': 'Down',
			'priority.default': 'default',
			'priority.rank': 'rank #{n}',
			'priority.empty': 'No profiles yet.',
			'eco.h3': 'MiniMax H3', 'eco.seedance': 'Volcengine Seedance',
			'eco.families.h3': 'Model families: minimax-h3 (video)',
			'eco.families.seedance': 'Model families: doubao-seedance (video) / doubao-seedream (image) / seed-tts (audio)',
			'eco.profiles': 'Profiles',
			'eco.defaultHit': 'Default hit: yes',
			'eco.defaultMiss': 'Default hit: no',
			'eco.unsupportedHeader': 'Unsupported (still explicitly callable)',
			'tool.installed': 'installed', 'tool.missing': 'missing',
			'tool.notProbed': 'unchecked (not probed)',
			'custom.add': 'Add', 'custom.update': 'Save changes', 'custom.delete': 'Delete', 'custom.edit': 'Edit',
			'custom.confirmDelete': 'Confirm delete?',
			'custom.revert': 'Revert to built-in default',
			'custom.deleted': '{id} removed from the draft; press「Save & apply」to commit.',
			'custom.savedDraft': '{id} written to the draft; press「Save & apply」to commit.',
			'custom.test': 'Test connection', 'custom.testing': 'Testing…',
			'custom.testOk': 'reachable · {n} model(s)',
			'custom.testFail': 'unreachable (network/CORS/auth)',
			'custom.field.id': 'Profile id', 'custom.field.protocol': 'Protocol',
			'custom.field.baseUrl': 'Base URL', 'custom.field.authEnv': 'Credential env var name',
			'custom.field.models': 'Model ids (comma separated)', 'custom.field.modalities': 'Modalities (video/image/audio)',
			'custom.field.online': 'Online (real submissions allowed)',
			'custom.invalid': 'Form invalid: {msg}',
			'custom.empty': 'No custom profiles yet.',
			'custom.field.extras': 'Protocol extension fields (JSON)',
			'provider.models': 'Available models',
			'provider.enabledCount': '{n}/{m} enabled',
			'provider.settings': 'Connection settings',
			'provider.extrasHint': 'Protocol extension fields (JSON object): paths / tts / extraBody / queryParams / headers / timeoutMs / pollIntervalMs / defaultDurationSeconds / syncEndpoint / submitEncoding / secondsAsString / cancelMethod — extend per protocol / multi-API combination here. Authentication headers (Authorization / X-Api-Key / api-key …) reject static values — credentials only via authEnv (env var NAME) + authHeader.',
			'provider.extrasInvalid': 'Extension fields are not a valid JSON object: {msg}',
			'provider.overrideNote': 'Built-in profile: toggling models drafts a partial override (protocol defaults preserved); commit with「Save & apply」.',
			'provider.customNote': 'Custom profile: selections are written into this profile\'s model list directly.',
			'prof.manualPlaceholder': 'Add a model id for this provider',
			'legacy.title': 'Legacy-shape overrides detected ({n})',
			'legacy.body': 'These partial overrides explicitly carry connection fields (baseUrl / protocol / online …): {ids}. Such fields freeze build-time values into the config — an operator baseUrl customized through backends[]/env, or a protocol evolution, would be masked. The new editor only writes fields the user actually modified (field-level dirty-tracking); pure model toggles stay sparse. Evaluate each: if the connection fields are not intentional, hit「Revert to built-in default」on that provider and re-toggle the models; if they are intentional (e.g. a self-hosted gateway), keep them. This notice never blocks usage and never rewrites the config automatically.',
			'advanced.outputDir': 'outputDir',
			'advanced.dataDir': 'dataDir',
			'advanced.providersPatchPath': 'providersPatchPath',
			'advanced.defaultTimeoutMs': 'defaultTimeoutMs (ms)',
			'corrupt': 'Stored custom config problem: {msg}',
			'view.tab': 'Media',
			'view.description': 'Live profiles, system resource detection and offline H3 downloads.',
			'view.needsSession': 'This view needs the session command transport (remote.commands).',
			'view.detect': 'Detect system resources', 'view.detecting': 'Detecting…',
			'view.refresh': 'Refresh', 'view.loading': 'Loading…',
			'view.profiles': 'Live profile list', 'view.dl': 'Offline H3 model downloads',
			'view.dlStart': 'Start download', 'view.dlCancel': 'Cancel', 'view.dlUrlPending': 'URL pending (edit downloads.json in the plugin data dir)',
			'view.dlRunning': 'Downloading… auto-refresh every 3s',
			'view.verdict': 'Offline H3 feasibility',
			'view.verdictFull': 'sufficient', 'view.verdictTight': 'tight', 'view.verdictNo': 'insufficient',
			// 「工作台」conversation tab (direct GUI submit, no agent round-trip).
			'wb.tab': 'Workbench',
			'wb.description': 'Pick an image/video model, type a prompt, submit directly and watch progress and artifacts here (the job is owned by this session).',
			'wb.degraded': 'Workbench endpoints unavailable: the host injected no page token, or the new routes are not registered yet. Restart the DSH host and hard-refresh the browser.',
			'wb.loading': 'Loading model inventory…',
			'wb.loadError': 'Failed to read the model inventory: ',
			'wb.reload': 'Reload inventory',
			'wb.modality': 'Modality',
			'wb.modality.image': 'Image',
			'wb.modality.video': 'Video',
			'wb.backend': 'Backend / provider',
			'wb.model': 'Model',
			'wb.prompt': 'Prompt (required)',
			'wb.promptPlaceholder': 'subject + style + light + composition…',
			'wb.negativePrompt': 'Negative prompt (optional)',
			'wb.size': 'Size / resolution',
			'wb.sizeHint': 'Suggestions come from the model capabilities; a pixel size such as 1280x720 is accepted too.',
			'wb.duration': 'Duration (seconds)',
			'wb.durationHint': 'Bounded by the model capabilities; leave empty for the backend default.',
			'wb.seed': 'Seed (optional)',
			'wb.submit': 'Generate',
			'wb.submitting': 'Submitting…',
			'wb.submitted': 'Submitted job',
			'wb.recent': 'Recent submissions in this session',
			'wb.submitError': 'Submit failed: ',
			'wb.tokenStale': 'Page auth token expired (dsh web rotates it on restart). Click the button to refresh the page and try again.',
			'wb.refreshPage': 'Refresh page',
			'wb.promptRequired': 'Type a prompt first.',
			'wb.pickModel': 'Pick a backend and a model.',
			'wb.noModels': 'No model serves this modality (enable a provider/model on the settings page).',
			'wb.submitBlocked': 'This backend is not past the submit gate (protocol unverified or real submit blocked): read-only, submission disabled.',
			'wb.notes': 'Model notes',
			'wb.status': 'Status',
			'wb.progress': 'Progress',
			'wb.elapsed': 'Elapsed',
			'wb.refreshJob': 'Refresh status',
			'wb.cancel': 'Cancel job',
			'wb.cancelling': 'Cancelling…',
			'wb.cancelled': 'Cancellation requested.',
			'wb.pollError': 'Failed to read the job status: ',
			'wb.jobMissing': 'The job is not in this session\'s job list (not persisted yet, or already pruned).',
			'wb.artifacts': 'Artifacts',
			'wb.download': 'Download',
			'wb.open': 'Open in a new tab',
			'wb.noArtifactRoute': 'The host serves no artifact route, so inline preview is unavailable; copy the path from the job list.',
			'wb.costNote': 'Real submissions are billed per model; for video start with a short duration / 720p.',
			'wb.default': 'default',
			'wb.rank': 'rank #{n}',
			'wb.eco': 'ecosystem',
			'wb.outputDir': 'Output directory (optional)',
			'wb.outputDirPlaceholder': 'leave empty for the default output directory',
			'wb.outputDirHint': 'Default directory: ',
			'wb.outputDirActual': 'Actual output directory',
			'wb.refImages': 'Reference images (optional)',
			'wb.refHint': 'JPEG / PNG / WebP only, at most {n}; reference images stay in memory and must be picked again after a reload.',
			'wb.refAdd': 'Choose images',
			'wb.refRemove': 'Remove',
			'wb.refUnsupported': 'This model does not support reference images (plain text-to-image / text-to-video still works).',
			'wb.framesTitle': 'First / last frame (optional)',
			'wb.firstFrame': 'First frame (optional)',
			'wb.lastFrame': 'Last frame (optional)',
			'wb.framesHint': 'Set only a first frame, only a last frame, or both; images are sent in memory and never stored by a third party.',
			'wb.framesUnsupported': 'This model does not support first/last frames (plain text-to-video still works).',
			'wb.frameRemove': 'Remove',
			'wb.frameBadType': 'First/last frames accept JPEG / PNG / WebP images only.',
			'wb.frameTooLarge': 'The frame image is too large; pick a smaller file.',
			'wb.frameReadError': 'Failed to read the frame image.',
			'wb.refLimit': 'At most {n} reference images.',
			'wb.refBadType': 'Only JPEG / PNG / WebP images are accepted.',
			'wb.refTooLarge': 'The image is too large; pick a smaller one.',
			'wb.refReadError': 'Failed to read the image; try again.',
			'wb.cleanup': 'Clear artifacts',
			'wb.cleanupPlanning': 'Counting…',
			'wb.cleanupTitle': 'Confirm artifact cleanup',
			'wb.cleanupPlan': '{jobs} job(s) / {files} file(s) / about {size}',
			'wb.cleanupScope': 'Scope',
			'wb.cleanupScopeAll': 'All history (including other sessions)',
			'wb.cleanupScopeSession': 'This session',
			'wb.cleanupScopeJob': 'Current job',
			'wb.cleanupIrreversible': 'This action cannot be undone; download and save anything you want to keep first.',
			'wb.cleanupDeleteRecords': 'Keep job records (delete artifact files only)',
			'wb.cleanupPlanRecords': '{n} job record(s) will be deleted (job.json + index pointer)',
			'wb.cleanupPlanKeepRecords': 'Artifact files only; job records are kept',
			'wb.cleanupConfirm': 'Confirm cleanup ({n} job(s))',
			'wb.cleanupCancel': 'Cancel',
			'wb.cleanupRunning': 'Clearing…',
			'wb.cleanupError': 'Cleanup failed: ',
			'wb.cleanupDone': 'Cleared {files} file(s), {size} in total',
			'wb.cleanupDoneRecords': 'deleted {records} job record(s)',
			'wb.cleanupSkipped': 'Skipped {n} item(s): {reasons}',
			'wb.cleanupNone': 'No jobs to clear.',
			'wb.cleanupNoJob': 'No job is selected.',
			'wb.cleanupRouteUnavailable': 'Cleanup endpoint unavailable: the host has not loaded the new route yet. Restart DSH and hard-refresh the browser, then retry.',
			'jobs.title': 'Generation jobs',
			'tab.description': 'Media generation jobs of this session: progress, elapsed time, errors and artifacts.',
			'jobs.empty': 'No generation jobs in this session yet. Start one with the synthmedia_generate tool and its progress appears here (refreshed while the tab is visible).',
			'jobs.refresh': 'Refresh',
			'jobs.more': 'Load earlier jobs',
			'jobs.error': 'Failed to read the job list: ',
			'jobs.running': 'running', 'jobs.done': 'done',
			'jobs.artifacts': 'Artifacts',
			'jobs.cancel': 'Cancel', 'jobs.cancelling': 'Cancelling…',
			'jobs.cancelled': 'Cancellation requested.',
			'jobs.revealed': 'Shown in the file manager.',
			'jobs.copied': 'Copied to the clipboard.',
			'jobs.copyFailed': 'Copy failed (clipboard unavailable); path: ',
			'jobs.menu.download': 'Download file',
			'jobs.menu.copyRel': 'Copy relative path',
			'jobs.menu.copyAbs': 'Copy absolute path',
			'jobs.menu.reveal': 'Open containing folder',
			'jobs.menu.preview': 'Preview in Sidebar',
			'jobs.noDownload': 'The host provides no download route; download is hidden.',
			'jobs.noPreview': 'Sidebar preview unavailable (better-sidebar not installed); absolute path copied instead.',
			'jobs.noTransport': 'This tab cannot reach the command channel (ctx.remote.commands is not in the Sidebar context). Reload the page, or open the 「媒体服务」 view in the conversation.',
			'jobs.timeout': 'Timed out reading the job list (no response on the command channel).',
			'jobs.elapsed': 'elapsed',
			'jobs.close': 'Close',
		};
		//#endregion

		const PROTOCOL_OPTIONS = [
			'openai-video-compatible', 'videogen-task-api', 'minimax-video-compatible',
			'volcengine-ark-compatible', 'openai-chat-compatible',
			'dashscope-wan-compatible', 'google-genmedia-compatible', 'openai-images-compatible',
			'sd-cli-video', 'sd-cli-image',
		];
		const ECOSYSTEM_PROTOCOL = {
			'volcengine-seedance': 'volcengine-ark-compatible',
			'minimax-h3': 'minimax-video-compatible',
			'aliyun-wan': 'dashscope-wan-compatible',
			'google-gemini': 'google-genmedia-compatible',
			'openai-media': 'openai-video-compatible',
		};
		const ECOSYSTEM_MODALITIES = {
			seedance: 'video', seedream: 'image', seedTts: 'audio', minimax: 'video',
			wan: 'video', wanx: 'image', imagen: 'image', veo: 'video', gptImage: 'image', sora: 'video',
		};
		const DEFAULT_AUTH_ENV = {
			'volcengine-seedance': 'SYNTHMEDIA_BZA_API_KEY',
			'minimax-h3': 'MINIMAX_API_KEY',
			'aliyun-wan': 'SYNTHMEDIA_DASHSCOPE_API_KEY',
			'google-gemini': 'SYNTHMEDIA_GEMINI_API_KEY',
			'openai-media': 'SYNTHMEDIA_OPENAI_API_KEY',
		};
		// Phase-two supported set: mirrors src/page/ecosystems.ts
		// SUPPORTED_ECOSYSTEMS = ['h3', 'seedance'] — everything else is greyed.
		const SUPPORTED_ECO_KEYS = { 'minimax-h3': 'h3', 'volcengine-seedance': 'seedance' };
		const TOOL_NAMES = ['ffmpeg', 'imagemagick', 'gimp', 'blender'];
		//#region tiny view helpers

		const styles = {
			card: { padding: 14, borderRadius: 10, border: '1px solid var(--dsh-border, #30363d)', display: 'flex', flexDirection: 'column', gap: 12 },
			section: { display: 'flex', flexDirection: 'column', gap: 6 },
			sectionHead: { display: 'flex', gap: 8, alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap' },
			title: { fontSize: 13, fontWeight: 600 },
			desc: { fontSize: 12, opacity: 0.75, lineHeight: 1.5 },
			row: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
			rowItem: { display: 'flex', gap: 8, alignItems: 'center', padding: '6px 8px', borderRadius: 8, border: '1px solid var(--dsh-border, #21262d)' },
			meta: { fontSize: 11, opacity: 0.7, fontFamily: 'ui-monospace, monospace', wordBreak: 'break-all' },
			input: { padding: '4px 8px', borderRadius: 6, border: '1px solid var(--dsh-border, #30363d)', background: 'transparent', color: 'inherit', fontSize: 12 },
			button: { padding: '4px 10px', borderRadius: 6, border: '1px solid var(--dsh-border, #30363d)', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 12 },
			saveBar: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', borderTop: '1px solid var(--dsh-border, #30363d)', paddingTop: 10 },
			badge: (ok, warn) => ({
				display: 'inline-block', fontSize: 11, padding: '1px 6px', borderRadius: 8,
				color: ok ? '#3fb950' : warn ? '#d29922' : '#8b949e',
				border: '1px solid currentColor', marginRight: 4,
			}),
			note: { fontSize: 12, whiteSpace: 'pre-wrap', color: '#d29922' },
			good: { fontSize: 12, whiteSpace: 'pre-wrap', color: '#3fb950' },
			muted: { fontSize: 12, opacity: 0.7, whiteSpace: 'pre-wrap' },
			pre: { fontSize: 12, whiteSpace: 'pre-wrap', fontFamily: 'ui-monospace, monospace' },
			grey: { opacity: 0.45 },
			btnGhost: {
				fontSize: 11, padding: '2px 8px', borderRadius: 6, cursor: 'pointer',
				border: '1px solid var(--dsh-border, #30363d)', background: 'transparent',
				color: 'inherit', opacity: 0.8,
			},
		};

		function badge(key, ok, t) {
			const label = key === 'protocol' ? (ok ? t('badge.protocol') : t('badge.noProtocol'))
				: key === 'live' ? (ok ? t('badge.live') : t('badge.noLive'))
				: key === 'blocked' ? t('badge.blocked')
				: ok ? t('badge.online') : t('badge.offline');
			return jsx.jsx('span', { style: styles.badge(key === 'blocked' ? false : ok, key === 'protocol' ? !ok : undefined), children: label }, key + String(ok));
		}

		/** Status badge with a literal label (eco / default / supported…). */
		function tagBadge(label, ok) {
			return jsx.jsx('span', { style: styles.badge(ok !== false), children: label }, 'tag:' + label);
		}

		/** Uniform Section: title + one-line desc + optional right action + content. */
		function Section({ id, title, desc, action, children }) {
			return jsx.jsxs('div', { 'data-section': id, style: styles.section, children: [
				jsx.jsxs('div', { style: styles.sectionHead, children: [
					jsx.jsxs('div', { children: [
						jsx.jsx('div', { style: styles.title, children: title }),
						jsx.jsx('div', { style: styles.desc, children: desc }),
					] }),
					action ?? null,
				] }),
				children,
			] }, 'section:' + id);
		}

		/** Uniform Row: name + mono meta line + status badges + right actions. */
		function Row({ k, name, meta, badges, actions, disabled }) {
			return jsx.jsxs('div', { style: { ...styles.rowItem, ...(disabled ? styles.grey : {}) }, children: [
				jsx.jsxs('div', { style: { display: 'flex', flexDirection: 'column', gap: 2, flex: 1, minWidth: 0 }, children: [
					jsx.jsxs('div', { style: styles.row, children: [name, ...(badges ?? [])] }),
					meta != null && meta !== '' ? jsx.jsx('div', { style: styles.meta, children: meta }) : null,
				] }),
				...(actions ?? []),
			] }, k);
		}

		/** Lenient client-side parse of the stored customProfiles JSON. */
		function parseCustomLocal(raw) {
			if (typeof raw !== 'string' || raw.trim() === '') return { list: [], error: null };
			try {
				const parsed = JSON.parse(raw);
				if (!Array.isArray(parsed)) return { list: [], error: 'customProfiles 必须是 JSON 数组' };
				return { list: parsed.filter((e) => e && typeof e === 'object'), error: null };
			} catch (e) {
				return { list: [], error: 'customProfiles 不是合法 JSON：' + e.message };
			}
		}

		/** Lenient parse of the JSON-array-of-strings volatile fields
		 * (providerOrder / enabledDshResources / enabledTools). Mirrors
		 * src/page/priority.ts parseStringArray — degrade, never throw. */
		function parseListLocal(raw) {
			if (typeof raw !== 'string' || raw.trim() === '') return { list: [], error: null };
			try {
				const parsed = JSON.parse(raw);
				if (!Array.isArray(parsed)) return { list: [], error: '必须是 JSON 数组' };
				return { list: parsed.filter((x) => typeof x === 'string' && x.trim() !== ''), error: null };
			} catch (e) {
				return { list: [], error: '不是合法 JSON：' + e.message };
			}
		}

		function ecosystemOfModel(id) {
			if (/seedance/i.test(id)) return { key: 'volcengine-seedance', tag: 'Seedance 视频', modality: ECOSYSTEM_MODALITIES.seedance };
			if (/seedream/i.test(id)) return { key: 'volcengine-seedance', tag: 'Seedream 图像', modality: ECOSYSTEM_MODALITIES.seedream };
			if (/seed[-_]?tts/i.test(id)) return { key: 'volcengine-seedance', tag: 'Seed TTS', modality: ECOSYSTEM_MODALITIES.seedTts };
			if (/minimax/i.test(id) && /h3/i.test(id)) return { key: 'minimax-h3', tag: 'MiniMax H3', modality: ECOSYSTEM_MODALITIES.minimax };
			if (/^wan[\d.]*-t2v/i.test(id) || /^wan2[\d.]*-i2v/i.test(id)) return { key: 'aliyun-wan', tag: '万相视频', modality: ECOSYSTEM_MODALITIES.wan };
			if (/^wanx[\d.]*-t2i/i.test(id)) return { key: 'aliyun-wan', tag: '万相图像', modality: ECOSYSTEM_MODALITIES.wanx };
			if (/^imagen-[\d.]/i.test(id)) return { key: 'google-gemini', tag: 'Imagen 图像', modality: ECOSYSTEM_MODALITIES.imagen };
			if (/^veo-[\d.]/i.test(id)) return { key: 'google-gemini', tag: 'Veo 视频', modality: ECOSYSTEM_MODALITIES.veo };
			if (/^gpt-image/i.test(id)) return { key: 'openai-media', tag: 'GPT Image', modality: ECOSYSTEM_MODALITIES.gptImage };
			if (/^sora-?\d/i.test(id)) return { key: 'openai-media', tag: 'Sora 视频', modality: ECOSYSTEM_MODALITIES.sora };
			return null;
		}

		/** Coarse ecosystem of a profile: 'h3' | 'seedance' | 'other'
		 * (mirrors src/page/ecosystems.ts profileGate — id first, the
		 * minimax-video-compatible protocol as the only tie-breaker). */
		function mediaEcoOf(p) {
			const first = (p.models ?? [''])[0] ?? '';
			const eco = ecosystemOfModel(first);
			if (eco && SUPPORTED_ECO_KEYS[eco.key] !== undefined) return SUPPORTED_ECO_KEYS[eco.key];
			if (p.protocol === 'minimax-video-compatible') return 'h3';
			return 'other';
		}

		/**
		 * Client mirror of the server-side mergeCustomBackends
		 * (src/page/custom.ts): fold custom entries into the built-in presets
		 * so every provider id appears EXACTLY ONCE in the effective profile
		 * list — a PARTIAL entry shallow-merges onto the preset with the same
		 * id (its own fields win; protocol-only preset fields like paths / tts /
		 * authHeader survive), a FULL entry replaces the preset, and entries
		 * without a matching preset append after the built-ins in stored order.
		 * Without this fold a preset plus its partial override would render as
		 * two cards and duplicate the priority list.
		 */
		function effectiveProfiles(builtins, customList) {
			const out = [];
			const mergedIndex = new Map();
			for (const b of builtins) {
				out.push({ ...b, __origin: 'builtin' });
				mergedIndex.set(b.id, out.length - 1);
			}
			for (const c of customList) {
				if (!c || typeof c.id !== 'string') continue;
				const at = mergedIndex.get(c.id);
				if (at !== undefined && c.partial === true) {
					// Partial override: preset fields survive, override fields win.
					out[at] = { ...out[at], ...c, __origin: 'builtin', __overridden: true };
				} else if (at !== undefined) {
					// Full entry replaces the preset at its position.
					out[at] = { ...c, __origin: 'custom', __replaces: true };
				} else {
					mergedIndex.set(c.id, out.length);
					out.push({ ...c, __origin: 'custom' });
				}
			}
			return out;
		}

		// Import-panel media suggestions: DSH providers declare LLM chat models
		// only, so the panel ALSO derives candidates from the built-in presets
		// whose baseUrl equals the provider's baseURL (hub.zgci.org → minimax-h3,
		// bza → Seedance/Seedream/SeedTTS), plus manually added ids. Mirrors the
		// server-side suggestionsForProvider (src/page/providers.ts) — keep the
		// two in sync.
		const BUILTIN_ECO_OF_PROTOCOL = {
			'minimax-video-compatible': 'minimax-h3',
			'volcengine-ark-compatible': 'volcengine-seedance',
			'dashscope-wan-compatible': 'aliyun-wan',
			'google-genmedia-compatible': 'google-gemini',
			'openai-video-compatible': 'openai-media',
			'openai-images-compatible': 'openai-media',
		};
		const normBase = (u) => String(u ?? '').trim().replace(/\/+$/, '').toLowerCase();
		function suggestionsForProvider(prov, builtins, manualIds) {
			const providerBase = normBase(prov.baseURL);
			const matched = builtins.filter((b) => providerBase !== '' && normBase(b.baseUrl) === providerBase);
			const ordered = [];
			const seen = new Set();
			const push = (id, source) => {
				const clean = String(id ?? '').trim();
				if (clean === '' || seen.has(clean)) return;
				seen.add(clean);
				ordered.push({ id: clean, source });
			};
			for (const m of prov.models ?? []) push(typeof m === 'string' ? m : m.id, 'provider');
			for (const b of matched) for (const id of b.models ?? []) push(id, 'preset');
			for (const id of manualIds ?? []) push(id, 'manual');
			const out = [];
			for (const { id } of ordered) {
				let eco = ecosystemOfModel(id);
				if (!eco && matched.length > 0) {
					// Protocol fallback ONLY for ids literally listed by a matched
					// preset — unknown/LLM ids on a preset-matching baseURL must
					// stay unsupported (greyed「暂不支持」), never promoted to media.
					const b = matched.find((x) => (x.models ?? []).includes(id));
					if (b) {
						const key = BUILTIN_ECO_OF_PROTOCOL[b.protocol];
						if (key) {
							const firstModality = (b.modalities ?? [])[0];
							eco = {
								key,
								tag: b.id ?? key,
								modality: ['image', 'audio'].includes(firstModality) ? firstModality : 'video',
							};
						}
					}
				}
				if (eco) out.push({ id, eco });
			}
			return out;
		}

		/** OpenAI-compatible model-list URL for a provider baseURL: a /v1 base
		 * already includes the version segment, anything else gets /v1 appended. */
		function remoteModelsUrl(baseURL) {
			const base = String(baseURL ?? '').trim().replace(/\/+$/, '');
			if (base === '') return null;
			return /\/v\d+$/.test(base) ? base + '/models' : base + '/v1/models';
		}

		/**
		 * Live model list for one provider: GET {baseURL}/v1/models, optional
		 * Bearer token (user-pasted, memory only — never persisted, never a
		 * credential VALUE read from the host). Returns the model ids or null;
		 * every failure mode (network, CORS, auth, odd shape) resolves null so
		 * the panel falls back to the preset suggestions.
		 */
		async function fetchProviderModels(baseURL, token) {
			const url = remoteModelsUrl(baseURL);
			if (url === null || typeof fetch !== 'function') return null;
			try {
				const headers = String(token ?? '').trim() !== '' ? { Authorization: 'Bearer ' + String(token).trim() } : {};
				const answer = await fetch(url, { headers, credentials: 'omit' });
				if (!answer.ok) return null;
				const body = await answer.json();
				const list = Array.isArray(body && body.data) ? body.data
					: Array.isArray(body && body.models) ? body.models
					: Array.isArray(body) ? body : [];
				const ids = list.map((m) => (m && typeof m === 'object' ? m.id : m)).filter((id) => typeof id === 'string' && id !== '');
				return ids.length > 0 ? ids : null;
			} catch { return null; }
		}

		/** Client-side install hint (server ToolStatus.installHint wins when a
		 * tools snapshot is available). Displayed only — never executed. */
		function installHintLocal(tool) {
			const pkg = tool === 'imagemagick' ? 'imagemagick' : tool;
			const p = (typeof navigator !== 'undefined' && typeof navigator.platform === 'string' ? navigator.platform : '').toLowerCase();
			if (p.includes('mac')) return 'brew install ' + pkg;
			if (p.includes('win')) return 'winget install ' + (tool === 'gimp' ? 'GIMP.GIMP' : tool === 'blender' ? 'BlenderFoundation.Blender' : pkg);
			if (p.includes('linux')) return 'sudo apt-get install ' + pkg;
			return pkg;
		}
		//#endregion

		//#region settings card
		/**
		 * The settings card; shared by all three seats, two views and two form
		 * shapes — the exact host contract dsh-cybernetics implements:
		 *  - view: the host Plugins page renders the folded「内置插件配置」card
		 *    with renderSlot("plugins.item", { view: "summary" }) and opens the
		 *    detail page with renderSlot("plugins.item", { view: "page", form });
		 *    "summary" MUST render a one-line span or the group card flattens.
		 *  - form: on the detail pages the host passes its own ConfigPageForm
		 *    { state, mutate } as an OWNER prop (spreads AFTER inject), which
		 *    shadows the injected live controller (getSnapshot/subscribe/mutate).
		 *    The card must speak both shapes; reading getSnapshot on the host
		 *    shape yields undefined and shows the「通道不可用」state even when
		 *    the channel is healthy.
		 * The write model (phase two): every interaction only mutates a local
		 * DRAFT (per-field overrides over the config snapshot); the single
		 *「保存并生效」button commits ONLY the dirty fields as ONE mutate
		 * batch — host mutate first, directMutate fallback when no ConfigForm.
		 */
		const NO_FORM_SNAP = { status: 'unavailable' };
		const noopSubscribe = () => () => {};
		// Config fields the unified draft/save model owns.
		const DRAFT_FIELDS = ['customProfiles', 'providerOrder', 'enabledDshResources', 'enabledTools', 'outputDir', 'dataDir', 'providersPatchPath', 'defaultTimeoutMs'];
		function SettingsCard(props) {
			const { directMutate, t } = props;
			const view = props.view === 'summary' ? 'summary' : 'page';
			// Baked page data: must be defined BEFORE any hook/useEffect reads it
			// (TDZ fix — the providersRef init below runs at first render, ahead
			// of the old definitions further down).
			const builtins = Array.isArray(PAGE_DATA.builtins) ? PAGE_DATA.builtins : [];
			const providers = Array.isArray(PAGE_DATA.providers) ? PAGE_DATA.providers : [];
			const bakedTools = Array.isArray(PAGE_DATA.tools) ? PAGE_DATA.tools : null;
			const rawForm = props.form;
			const hostForm = rawForm !== null && typeof rawForm === 'object'
				&& typeof rawForm.mutate === 'function'
				&& rawForm.state !== null && typeof rawForm.state === 'object' ? rawForm : undefined;
			const liveForm = hostForm === undefined && rawForm !== null && typeof rawForm === 'object'
				&& typeof rawForm.getSnapshot === 'function' ? rawForm : undefined;
			const liveSnap = react.useSyncExternalStore(
				liveForm ? (cb) => liveForm.subscribe(cb) : noopSubscribe,
				liveForm ? () => liveForm.getSnapshot() : () => NO_FORM_SNAP,
			);
			const snap = hostForm !== undefined ? hostForm.state : liveSnap;
			const ready = snap !== undefined && snap !== null && snap.status === 'ready';
			const cfg = ready && snap.value && typeof snap.value === 'object' ? snap.value : {};
			const [saving, setSaving] = react.useState(false); // legacy tri-state mirror of saveState
			const [failed, setFailed] = react.useState(false);
			const [note, setNote] = react.useState(null);
			// Unified draft: per-field overrides over cfg (undefined = untouched).
			const [draft, setDraft] = react.useState({});
			const setField = (key, value) => setDraft({ ...draft, [key]: value });
			const cfgVal = (key) => (draft[key] !== undefined ? draft[key] : cfg[key]);
			const dirtyKeys = DRAFT_FIELDS.filter((k) => draft[k] !== undefined && draft[k] !== (cfg[k] ?? (k === 'defaultTimeoutMs' ? '' : '')));
			// Live /v1/models pull state per provider: { ids, error } | undefined.
			// Fetched once per provider when the detail page mounts; failure keeps
			// the preset fallback (fetchProviderModels resolves null → error note).
			const [remoteModels, setRemoteModels] = react.useState({});
			const [importToken, setImportToken] = react.useState('');
			const [importAuthEnv, setImportAuthEnv] = react.useState('');
			const [manualModels, setManualModels] = react.useState({});
			const [editor, setEditor] = react.useState(null); // custom-editor draft (object) or null
			const [confirmDelete, setConfirmDelete] = react.useState(null);
			const [testState, setTestState] = react.useState({});
			const pullProvider = react.useCallback(async (prov, token) => {
				setRemoteModels((prev) => ({ ...prev, [prov.id]: { ids: [], error: null, loading: true } }));
				const ids = await fetchProviderModels(prov.baseURL, token);
				setRemoteModels((prev) => ({ ...prev, [prov.id]: ids === null
					? { ids: [], error: 'fetch-failed', loading: false }
					: { ids, error: null, loading: false } }));
			}, []);
			const providersRef = react.useRef(null);
			if (providersRef.current === null) providersRef.current = providers;
			react.useEffect(() => {
				for (const prov of providersRef.current) {
					if (typeof prov.baseURL === 'string' && prov.baseURL.trim() !== '') void pullProvider(prov, '');
				}
				// Once per mount; the fetch button re-runs with the optional token.
			}, [pullProvider]);

			const mutateForm = (ops, revision) => {
				if (hostForm !== undefined) return Promise.resolve(hostForm.mutate(ops, revision));
				if (liveForm && typeof liveForm.mutate === 'function') return liveForm.mutate(ops, revision);
				return Promise.resolve(false);
			};
			// Write path (directMutate fix kept): when the ConfigForm channel is
			// missing (ready=false) the plugin's own remote.settings.mutate is
			// an INDEPENDENT, fully usable write path — it must stay reachable.
			const canDirect = typeof directMutate === 'function';
			const commit = (ops) => {
				setSaving(true); setFailed(false); setNote(null);
				const guard = setTimeout(() => { setSaving(false); setFailed(true); }, 15000);
				const finish = (ok) => {
					clearTimeout(guard); setSaving(false);
					if (ok) setDraft({});
					else setFailed(true);
				};
				const viaDirect = () => {
					if (!canDirect) { finish(false); return; }
					Promise.resolve(directMutate(ops))
						.then((answer) => { finish(!(answer && typeof answer === 'object' && answer.ok === false)); })
						.catch(() => { finish(false); });
				};
				if (!ready) { viaDirect(); return; }
				Promise.resolve(mutateForm(ops, snap.revision))
					.then((accepted) => { if (accepted !== false) finish(true); else viaDirect(); })
					.catch(() => { finish(false); });
			};
			// Unified save: ONE batch of set-ops, dirty fields only.
			const save = () => {
				const ops = dirtyKeys.map((k) => ({ op: 'set', path: [k], value: draft[k] }));
				if (ops.length === 0) { setNote({ ok: true, text: t('settings.saved') }); return; }
				commit(ops);
			};

			// ---- parsed config views (draft-aware) -------------------------------
			const customRaw = typeof cfgVal('customProfiles') === 'string' ? cfgVal('customProfiles') : '[]';
			const custom = parseCustomLocal(customRaw);
			const orderParse = parseListLocal(typeof cfgVal('providerOrder') === 'string' ? cfgVal('providerOrder') : '[]');
			const resParse = parseListLocal(typeof cfgVal('enabledDshResources') === 'string' ? cfgVal('enabledDshResources') : '[]');
			const toolParse = parseListLocal(typeof cfgVal('enabledTools') === 'string' ? cfgVal('enabledTools') : '[]');
			const resList = resParse.list;
			const toolList = toolParse.list;

			// Effective profile list: partial overrides folded into their
			// presets (server-merge mirror), so each id appears exactly once in
			// cards / priority / ecosystem views.
			const profilesAll = effectiveProfiles(builtins, custom.list);
			const byId = {};
			for (const p of profilesAll) byId[p.id] = p;
			const orderList = orderParse.list;
			// Stale providerOrder entries (no matching profile) stay visible so
			// the user can reorder/clean them; profilesAll is deduped by the
			// fold above, so no id can appear twice.
			const allIds = [...orderList, ...profilesAll.map((p) => p.id).filter((id) => !orderList.includes(id))];
			// Default profile per modality, client mirror of resolveDefaultProfile:
			// walk allIds, first profile serving the modality, not blocked, and
			// in a SUPPORTED ecosystem ('other' never defaults).
			const defaultIds = (() => {
				const modalities = new Set();
				for (const p of profilesAll) for (const m of p.modalities ?? []) modalities.add(m);
				const out = new Set();
				for (const m of modalities) {
					for (const id of allIds) {
						const p = byId[id];
						if (!p || !(p.modalities ?? []).includes(m)) continue;
						if (p.blockRealSubmit === true) continue;
						if (mediaEcoOf(p) === 'other') continue;
						out.add(id);
						break;
					}
				}
				return out;
			})();
			const writeCustomList = (list) => setField('customProfiles', JSON.stringify(list, null, 2));

			if (view === 'summary') {
				// Folded「内置插件配置」row: one line — profile count, or the
				// unavailable hint while the channel is not served.
				const n = builtins.length + custom.list.length;
				return jsx.jsx('span', { children: ready ? t('settings.summaryReady', { n: String(n) }) : t('settings.unavailable') });
			}

			// ---- Sources a) DSH subscription resources ---------------------------
			// Supported suggestions only: provider-declared / preset-matched /
			// manual ids whose ecosystem ∈ {h3, seedance}; remote /v1/models ids
			// classified STRICTLY by id pattern. Everything else (LLM ids AND
			// classified-but-unsupported ecosystems like wan/imagen/veo) lands in
			// the greyed unsupported block, not checkable.
			const suggestionsFor = (prov) => {
				const base = suggestionsForProvider(prov, builtins, manualModels[prov.id] ?? []);
				const seen = new Set(base.map((s) => s.id));
				const out = base.filter((s) => SUPPORTED_ECO_KEYS[s.eco.key] !== undefined);
				const remoteState = remoteModels[prov.id];
				for (const id of remoteState && remoteState.ids || []) {
					if (seen.has(id)) continue;
					const eco = ecosystemOfModel(id);
					if (!eco) continue;
					seen.add(id);
					if (SUPPORTED_ECO_KEYS[eco.key] !== undefined) out.push({ id, eco, source: 'remote' });
				}
				return out;
			};
			const unsupportedFor = (prov) => {
				const supported = new Set(suggestionsFor(prov).map((s) => s.id));
				const declared = (prov.models ?? []).map((m) => (typeof m === 'string' ? m : m.id));
				const seen = new Set();
				const out = [];
				for (const id of [...(remoteModels[prov.id] && remoteModels[prov.id].ids || []), ...(manualModels[prov.id] ?? []), ...declared]) {
					if (supported.has(id) || seen.has(id)) continue;
					seen.add(id);
					out.push({ id, eco: ecosystemOfModel(id) });
				}
				return out;
			};
			const resChecked = (provId, modelId) => resList.includes(provId + '::' + modelId);
			const toggleResource = (provId, modelId, on) => {
				const key = provId + '::' + modelId;
				const next = on ? [...new Set([...resList, key])] : resList.filter((x) => x !== key);
				setField('enabledDshResources', JSON.stringify(next));
			};
			const addManual = (provId, raw) => {
				const ids = String(raw ?? '').split(/[,;，；\s]+/).map((s) => s.trim()).filter(Boolean);
				if (ids.length === 0) return;
				// ONE functional state update: appends the ids AND clears the
				// input from the freshest snapshot, so the React batch update can
				// no longer let the stale input-clear overwrite the append.
				setManualModels((prev) => {
					const existing = prev[provId] ?? [];
					return {
						...prev,
						[provId]: [...existing, ...ids.filter((id) => !existing.includes(id))],
						['__input__' + provId]: '',
					};
				});
			};
			//「应用勾选」: generate custom-profile drafts from the CHECKED
			// resources (enabledDshResources is the single source of truth for
			// checkbox state), grouped per provider+ecosystem. Writes into the
			// draft; committed by the unified save.
			const applyImport = () => {
				const picked = [];
				const authEnvFor = (eco) => (importAuthEnv.trim() !== '' ? importAuthEnv.trim() : DEFAULT_AUTH_ENV[eco]);
				for (const prov of providers) {
					const byEco = {};
					for (const s of suggestionsFor(prov)) {
						if (!resChecked(prov.id, s.id)) continue;
						const ecoKey = SUPPORTED_ECO_KEYS[s.eco.key];
						(byEco[ecoKey] = byEco[ecoKey] || []).push({ id: s.id, modality: s.eco.modality });
					}
					for (const [eco, list] of Object.entries(byEco)) {
						const modalities = [...new Set(list.map((m) => m.modality))];
						// h3/seedance both map 1:1 to their wire protocol here.
						const protocol = ECOSYSTEM_PROTOCOL[Object.keys(ECOSYSTEM_PROTOCOL).find((k) => SUPPORTED_ECO_KEYS[k] === eco) ?? 'minimax-h3'];
						picked.push({
							id: ('dsh-' + prov.id + '-' + eco.replace(/^[a-z]+-/, '')).toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, ''),
							protocol,
							baseUrl: prov.baseURL ?? '',
							authEnv: authEnvFor(eco === 'seedance' ? 'volcengine-seedance' : 'minimax-h3'),
							models: list.map((m) => m.id),
							modalities,
							online: false,
						});
					}
				}
				if (picked.length === 0) { setNote({ ok: false, text: '未勾选任何受支持的模型。' }); return; }
				// baseUrl must be http(s) for the server schema; warn otherwise.
				if (picked.some((p) => !/^https?:\/\//.test(p.baseUrl))) {
					setNote({ ok: false, text: '所选 provider 缺少 http(s) baseURL，无法生成 Profile。' });
					return;
				}
				writeCustomList([...custom.list.filter((p) => !picked.some((q) => q.id === p.id)), ...picked]);
				setNote({ ok: true, text: t('import.appliedDraft', { n: String(picked.length) }) });
			};

			// ---- Sources b) self-built providers (draft writes) -------------------
			// Protocol knobs: the editor's extras textarea accepts a JSON object
			// whose keys are the whitelisted generic knobs (mirrors the server
			// validation in src/page/custom.ts) — the extension surface for
			// multi-protocol / multi-API combinations; nothing is hardcoded to a
			// single protocol here.
			const EXTRA_KNOBS = ['extraBody', 'queryParams', 'headers', 'timeoutMs', 'pollIntervalMs', 'defaultDurationSeconds', 'syncEndpoint', 'submitEncoding', 'secondsAsString', 'cancelMethod'];
			const parseExtras = () => {
				const raw = String(editor.extrasInput ?? '').trim();
				if (raw === '') return {};
				let parsed;
				try { parsed = JSON.parse(raw); } catch (e) { setNote({ ok: false, text: t('provider.extrasInvalid', { msg: e.message }) }); return null; }
				if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
					setNote({ ok: false, text: t('provider.extrasInvalid', { msg: 'not an object' }) });
					return null;
				}
				const out = {};
				for (const k of EXTRA_KNOBS) if (parsed[k] !== undefined) out[k] = parsed[k];
				return out;
			};
			const submitEditor = (mode) => {
				const d = editor;
				if (!d) return;
				const extras = parseExtras();
				if (extras === null) return;
				const models = String(d.modelsInput ?? (d.models ?? []).join(',')).split(',').map((s) => s.trim()).filter(Boolean);
				const modalities = String(d.modalitiesInput ?? (d.modalities ?? []).join(',')).split(',').map((s) => s.trim()).filter((s) => ['video', 'image', 'audio'].includes(s));
				const hasAuthEnv = String(d.authEnv ?? '').trim() !== '';
				// FIELD-LEVEL DIRTY-TRACKING (user-decided design): the editor
				// prefill DISPLAYS the current effective values, but a save only
				// persists the fields the user actually changed. An untouched
				// connection field stays ABSENT from a partial override, so
				//   - pristine presets: open-editor-then-save writes only
				//     models/modalities — never freezes the build-time baseUrl /
				//     protocol / online / authEnv snapshot over the operator's
				//     backends[]/env customization, and
				//   - already-overridden entries: explicit values the user set
				//     earlier survive the round-trip (they re-prefill and stay
				//     consistent), while still-absent fields stay absent.
				// Full custom entries materialize standalone, so every field is
				// written there regardless — the server schema requires them.
				const baseline = (d.__baseline && typeof d.__baseline === 'object') ? d.__baseline : null;
				const isPartialEntry = d.partial === true;
				const norm = (v) => String(v ?? '').trim().replace(/\/+$/, '');
				const curBaseUrl = norm(d.baseUrl);
				const curAuthEnv = String(d.authEnv ?? '').trim();
				const curOnline = d.online !== false;
				const dirty = baseline === null || !isPartialEntry
					? { protocol: true, baseUrl: true, authEnv: true, online: true }
					: {
						protocol: String(d.protocol ?? '') !== String(baseline.protocol ?? ''),
						baseUrl: curBaseUrl !== norm(baseline.baseUrl),
						authEnv: curAuthEnv !== String(baseline.authEnv ?? '').trim(),
						online: curOnline !== (baseline.online !== false),
					};
				// Preserve explicit prior choices: if the STORED entry already
				// carried the field, dropping it on an untouched save would
				// silently revert the user's earlier explicit decision. The
				// baseline prefill is identical to the stored value in that
				// case, so "unchanged + previously explicit" keeps the field.
				const storedEntry = custom.list.find((q) => q.id === String(d.id ?? '').trim().toLowerCase());
				const keepStored = (key) => storedEntry && storedEntry[key] !== undefined;
				const writeProtocol = !isPartialEntry || dirty.protocol || keepStored('protocol');
				const writeBaseUrl = !isPartialEntry || dirty.baseUrl || keepStored('baseUrl');
				const writeAuthEnv = hasAuthEnv && (!isPartialEntry || dirty.authEnv || keepStored('authEnv'));
				const writeOnline = !isPartialEntry || dirty.online || keepStored('online');
				const entry = {
					id: String(d.id ?? '').trim().toLowerCase(),
					...(writeProtocol ? { protocol: d.protocol } : {}),
					...(writeBaseUrl ? { baseUrl: curBaseUrl } : {}),
					...(writeAuthEnv ? { authEnv: curAuthEnv } : {}),
					// authStyle is NEVER written by the editor: it has no picker for
					// it, and writing one would either pin a wrong default on a
					// preset (bearer over Ark TTS raw) or duplicate what the
					// server already derives for full entries (authEnv ⇒ bearer,
					// otherwise none). Field-level merge semantics keep the
					// preset's authStyle when the key is absent.
					models,
					modalities,
					...(writeOnline ? { online: curOnline } : {}),
					...(d.partial === true ? { partial: true } : {}),
					...extras,
				};
				if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(entry.id)) { setNote({ ok: false, text: t('custom.invalid', { msg: 'id 必须是 [a-z0-9-] 短横线串' }) }); return; }
				// baseUrl validation: mandatory for FULL entries and for any
				// partial that actually carries the field (dirty or preserved).
				// A partial that omits baseUrl inherits the preset — no URL to
				// validate on the client; the server merge validates the result.
				if (writeBaseUrl && !/^https?:\/\//.test(entry.baseUrl)) { setNote({ ok: false, text: t('custom.invalid', { msg: 'Base URL 必须是 http(s)' }) }); return; }
				if (!isPartialEntry && !writeBaseUrl) { setNote({ ok: false, text: t('custom.invalid', { msg: 'Base URL 必须是 http(s)' }) }); return; }
				if (models.length === 0) { setNote({ ok: false, text: t('custom.invalid', { msg: '至少一个模型 id' }) }); return; }
				if (modalities.length === 0) { setNote({ ok: false, text: t('custom.invalid', { msg: '至少一个模态' }) }); return; }
				let list = custom.list.filter((p) => p.id !== entry.id);
				if (mode !== 'delete') list = [...list, entry];
				writeCustomList(list);
				setNote({ ok: true, text: mode === 'delete' ? t('custom.deleted', { id: entry.id }) : t('custom.savedDraft', { id: entry.id }) });
				setEditor(null);
			};
			// Danger op: delete needs a SECOND click on the confirm button.
			const deleteCustom = (id) => {
				if (confirmDelete !== id) { setConfirmDelete(id); return; }
				setConfirmDelete(null);
				writeCustomList(custom.list.filter((p) => p.id !== id));
				setNote({ ok: true, text: t('custom.deleted', { id }) });
			};
			const runConnectionTest = async (p) => {
				setTestState((prev) => ({ ...prev, [p.id]: { loading: true } }));
				const ids = await fetchProviderModels(p.baseUrl ?? p.baseURL, '');
				setTestState((prev) => ({ ...prev, [p.id]: ids === null ? { fail: true } : { ok: ids.length } }));
			};

			// ---- provider cards: collapsible cards with integrated model toggles ---
			// Mirrors the DSH model settings page: every provider is one card
			// (native <details> keeps the body in the tree for tests / find-in-page)
			// and the「启用模型」checkboxes live INSIDE the card instead of a
			// separate import block. Toggling a model writes through the same
			// draft→save chain: a custom profile's model list directly, a built-in
			// preset as a PARTIAL override (server-side mergeCustomBackends keeps
			// the preset's protocol fields — paths/tts/authHeader — untouched).
			const profManualKey = (id) => 'prof:' + id;
			const availableModelsOf = (p) => {
				const seen = new Set();
				const out = [];
				const push = (id) => {
					const clean = String(id ?? '').trim();
					if (clean === '' || seen.has(clean)) return;
					seen.add(clean);
					out.push(clean);
				};
				// The PRESET's original models stay in the available list even
				// when a partial override dropped them — otherwise an unchecked
				// preset model would vanish and could never be re-enabled.
				const preset = builtins.find((b) => b.id === p.id);
				if (preset) for (const m of preset.models ?? []) push(m);
				for (const m of p.models ?? []) push(m);
				const remote = remoteModels[p.id];
				if (remote && Array.isArray(remote.ids)) for (const id of remote.ids) push(id);
				for (const id of manualModels[profManualKey(p.id)] ?? []) push(id);
				return out;
			};
			const toggleProfileModel = (p, modelId, on) => {
				const cur = p.models ?? [];
				const models = on ? [...new Set([...cur, modelId])] : cur.filter((m) => m !== modelId);
				if (models.length === 0) {
					setNote({ ok: false, text: t('custom.invalid', { msg: '至少保留一个启用模型' }) });
					return;
				}
				// Modality bookkeeping: keep the profile's modalities and union in
				// the modality each checked model implies (id-pattern classification;
				// unknown ids add nothing). Never empty → server validation holds.
				const modalityOf = (id) => { const e = ecosystemOfModel(id); return e ? e.modality : null; };
				const modalities = [...new Set([
					...(p.modalities ?? []),
					...models.map(modalityOf).filter((m) => m !== null),
				])];
				const isCustom = custom.list.some((q) => q.id === p.id);
				let entry;
				if (isCustom) {
					const base = custom.list.find((q) => q.id === p.id);
					entry = { ...base, models, modalities };
				} else {
					// Built-in preset → SPARSE partial override: only the fields
					// the toggle actually manages (model list + modalities).
					// Connection fields (baseUrl / protocol / online / authEnv /
					// authStyle) stay ABSENT on purpose — the server merge treats
					// absence as "inherit the preset/operator value", so a pure
					// model toggle can never clobber an operator-customized
					// baseUrl with this build-time snapshot, nor freeze the
					// preset's wire protocol. Explicit connection edits go
					// through the editor below, never through a checkbox.
					entry = {
						id: p.id,
						partial: true,
						models,
						modalities: modalities.length > 0 ? modalities : ['video'],
					};
				}
				writeCustomList([...custom.list.filter((q) => q.id !== p.id), entry]);
				setNote({ ok: true, text: t('custom.savedDraft', { id: p.id }) });
			};
			const pullProfileModels = (p) => void pullProvider({ id: p.id, baseURL: p.baseUrl ?? p.baseURL }, importToken);
			/** One collapsible provider card: header badges + model checkboxes + settings. */
			const profileCard = (p) => {
				// Three display kinds: full custom entries ('custom'), built-in
				// presets carrying a partial override ('overridden'), plain
				// built-ins. A stored entry exists in the last two cases alike.
				const isFullCustom = p.__origin === 'custom';
				const isOverridden = p.__overridden === true;
				const hasStoredEntry = custom.list.some((q) => q.id === p.id);
				const enabled = p.models ?? [];
				const available = availableModelsOf(p);
				const st = testState[p.id];
				const defaultHit = defaultIds.has(p.id);
				const summary = jsx.jsxs('summary', { style: { ...styles.row, cursor: 'pointer' }, children: [
					jsx.jsx('code', { style: styles.title, children: p.id }),
					...(isFullCustom ? [tagBadge(t('badge.custom'), true)] : []),
					...(isOverridden ? [tagBadge(t('badge.overridden'), true)] : []),
					p.online !== false ? badge('online', true, t) : badge('online', false, t),
					p.blockRealSubmit === true ? badge('blocked', false, t) : null,
					badge('protocol', p.protocolVerified === true, t),
					badge('live', p.liveVerified === true, t),
					...(defaultHit ? [tagBadge(t('priority.default'), true)] : []),
					jsx.jsx('span', { style: styles.desc, children: t('provider.enabledCount', { n: String(enabled.length), m: String(available.length) }) }),
				] }, 'summary:' + p.id);
				return jsx.jsxs('details', {
					style: { ...styles.rowItem, flexDirection: 'column', alignItems: 'stretch', gap: 6 },
					children: [
						summary,
						jsx.jsxs('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, marginLeft: 8 }, children: [
							jsx.jsx('div', { style: styles.meta, children: [p.protocol, p.baseUrl ?? p.baseURL, p.authEnv ? 'authEnv=' + p.authEnv : '', 'modalities=[' + (p.modalities ?? []).join(', ') + ']'].filter(Boolean).join(' · ') }),
							jsx.jsx('div', { style: styles.desc, children: isFullCustom ? t('provider.customNote') : t('provider.overrideNote') }),
							// Integrated model list: enable/disable checkboxes persist
							// into customProfiles on save; state derives from the stored
							// config, so a reload restores the selections.
							jsx.jsxs('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 }, children: [
								jsx.jsx('div', { style: styles.desc, children: t('provider.models') }),
								available.map((m) => {
									const eco = ecosystemOfModel(m);
									return jsx.jsxs('label', { style: styles.row, children: [
										jsx.jsx('input', {
											type: 'checkbox',
											checked: enabled.includes(m),
											onChange: (e) => toggleProfileModel(p, m, e.target.checked),
										}),
										jsx.jsx('code', { children: m }),
										eco ? tagBadge(eco.tag, true) : tagBadge(enabled.includes(m) ? 'custom' : t('import.unsupported'), false),
									] }, 'profmodel:' + p.id + ':' + m);
								}),
							] }),
							jsx.jsxs('div', { style: styles.row, children: [
								jsx.jsx('input', {
									style: { ...styles.input, minWidth: 220 },
									value: (manualModels['__input__' + profManualKey(p.id)] ?? ''),
									placeholder: t('prof.manualPlaceholder'),
									onChange: (e) => setManualModels({ ...manualModels, ['__input__' + profManualKey(p.id)]: e.target.value }),
								}),
								jsx.jsx('button', { type: 'button', style: styles.button, onClick: () => addManual(profManualKey(p.id), manualModels['__input__' + profManualKey(p.id)]), children: t('import.manualAdd') }),
								jsx.jsx('button', { type: 'button', style: styles.button, onClick: () => pullProfileModels(p), children: t('import.fetch') }),
							] }, 'profmanual:' + p.id),
							jsx.jsxs('div', { style: styles.row, children: [
								jsx.jsx('button', { type: 'button', style: styles.button, onClick: () => {
									const stored = custom.list.find((q) => q.id === p.id);
									// Connection-field prefill: prefer the STORED entry's explicit
									// values (a user choice made earlier) over the merged/preset
									// display values. Dirty-tracking on save compares against this
									// baseline, so an untouched prefill is NEVER frozen into the
									// partial — critical for pristine presets whose merged values
									// are build-time snapshots the operator may override elsewhere.
									const initProtocol = (stored && stored.protocol !== undefined) ? stored.protocol : p.protocol;
									const initBaseUrl = (stored && stored.baseUrl !== undefined) ? stored.baseUrl : (p.baseUrl ?? p.baseURL ?? '');
									const initAuthEnv = (stored && stored.authEnv !== undefined) ? stored.authEnv : (p.authEnv ?? '');
									const initOnline = (stored && typeof stored.online === 'boolean') ? stored.online : p.online !== false;
									const initModelsInput = enabled.join(',');
									const initModalitiesInput = (p.modalities ?? []).join(',');
									const initExtrasInput = (() => {
										if (!stored) return '';
										const knobs = {};
										for (const k of EXTRA_KNOBS) if (stored[k] !== undefined) knobs[k] = stored[k];
										return Object.keys(knobs).length > 0 ? JSON.stringify(knobs, null, 2) : '';
									})();
									setEditor({
										id: p.id,
										protocol: initProtocol,
										baseUrl: initBaseUrl,
										authEnv: initAuthEnv,
										modelsInput: initModelsInput,
										modalitiesInput: initModalitiesInput,
										online: initOnline,
										// Editing a built-in (plain or already overridden) stays a
										// PARTIAL override so the preset's protocol fields survive;
										// only full custom entries materialize standalone.
										partial: !isFullCustom,
										__editing: true,
										extrasInput: initExtrasInput,
										// FIELD-LEVEL DIRTY-TRACKING baseline: a snapshot of every
										// input's value at editor-open time. submitEditor diffs the
										// final inputs against it — only user-modified connection
										// fields are written into a partial override, so merely
										// opening the editor and hitting save can never freeze the
										// build-time baseUrl/protocol/online/authEnv into the patch.
										__baseline: {
											protocol: initProtocol,
											baseUrl: initBaseUrl,
											authEnv: initAuthEnv,
											online: initOnline,
											modelsInput: initModelsInput,
											modalitiesInput: initModalitiesInput,
											extrasInput: initExtrasInput,
										},
									});
								}, children: t('custom.edit') }),
								jsx.jsx('button', { type: 'button', style: styles.button, onClick: () => void runConnectionTest(p), children: st && st.loading ? t('custom.testing') : t('custom.test') }),
								st && st.ok !== undefined ? jsx.jsx('span', { style: styles.good, children: t('custom.testOk', { n: String(st.ok) }) }) : null,
								st && st.fail ? jsx.jsx('span', { style: styles.note, children: t('custom.testFail') }) : null,
								// Stored-entry removal: for a full custom profile this deletes
								// it; for an overridden preset it reverts to the preset default.
								hasStoredEntry ? jsx.jsx('button', { type: 'button', style: { ...styles.button, ...(confirmDelete === p.id ? { color: '#f85149', fontWeight: 600 } : { color: '#f85149' }) }, onClick: () => deleteCustom(p.id), children: confirmDelete === p.id ? t('custom.confirmDelete') : (isFullCustom ? t('custom.delete') : t('custom.revert')) }) : null,
							] }, 'profactions:' + p.id),
						] }),
					],
				}, 'profcard:' + p.id);
			};

			const editorField = (label, key, opts = {}) => jsx.jsxs('div', { style: styles.row, children: [
				jsx.jsx('span', { style: { ...styles.desc, minWidth: 130 }, children: label }),
				opts.choices
					? jsx.jsx('select', { style: styles.input, value: editor[key] ?? '', onChange: (e) => setEditor({ ...editor, [key]: e.target.value }), children: opts.choices.map((c) => jsx.jsx('option', { value: c, children: c }, c)) })
					: jsx.jsx('input', { style: { ...styles.input, minWidth: 260 }, type: opts.bool ? 'checkbox' : 'text', ...(opts.bool ? { checked: editor[key] !== false } : { value: editor[key] ?? '' }), onChange: (e) => setEditor({ ...editor, [key]: opts.bool ? e.target.checked : e.target.value }) }),
			] }, key);

			const priorityRow = (id, i) => {
				const p = byId[id];
				const eco = p ? mediaEcoOf(p) : 'other';
				return Row({
					k: 'prio:' + id,
					name: jsx.jsx('code', { children: id }),
					meta: p ? [p.protocol, p.baseUrl ?? p.baseURL, 'models=[' + (p.models ?? []).join(', ') + ']'].filter(Boolean).join(' · ') : '',
					badges: [
						eco !== 'other' ? tagBadge(t('badge.supported') + ' · ' + eco, true) : tagBadge(t('badge.unsupported'), false),
						...(orderList.includes(id) ? [jsx.jsx('span', { style: styles.meta, children: t('priority.rank', { n: String(orderList.indexOf(id) + 1) }) })] : []),
						...(defaultIds.has(id) ? [tagBadge(t('priority.default'), true)] : []),
						...(p && p.blockRealSubmit === true ? [badge('blocked', false, t)] : []),
					],
					actions: [
						jsx.jsx('button', { type: 'button', style: styles.button, disabled: i === 0, onClick: () => movePriority(id, 0), children: t('priority.top') }),
						jsx.jsx('button', { type: 'button', style: styles.button, disabled: i === 0, onClick: () => movePriority(id, i - 1), children: t('priority.up') }),
						jsx.jsx('button', { type: 'button', style: styles.button, disabled: i === allIds.length - 1, onClick: () => movePriority(id, i + 1), children: t('priority.down') }),
					],
				});
			};
			const movePriority = (id, toIndex) => {
				const arr = [...allIds];
				const i = arr.indexOf(id);
				if (i < 0) return;
				arr.splice(i, 1);
				arr.splice(Math.max(0, Math.min(arr.length, toIndex)), 0, id);
				setField('providerOrder', JSON.stringify(arr));
			};

			// ---- overview data -----------------------------------------------------
			const modalitiesAll = [...new Set(profilesAll.flatMap((p) => p.modalities ?? []))];
			const defaultsText = modalitiesAll.length === 0 ? t('overview.noDefault')
				: modalitiesAll.map((m) => {
					const hit = [...allIds].find((id) => defaultIds.has(id) && byId[id] && (byId[id].modalities ?? []).includes(m));
					return m + ' → ' + (hit ?? t('overview.noDefault'));
				}).join('\n');
			const warningsAll = [
				...(Array.isArray(PAGE_DATA.configWarnings) ? PAGE_DATA.configWarnings : []),
				...(custom.error ? [custom.error] : []),
				...(orderParse.error ? ['providerOrder：' + orderParse.error] : []),
				...(resParse.error ? ['enabledDshResources：' + resParse.error] : []),
				...(toolParse.error ? ['enabledTools：' + toolParse.error] : []),
			];
			const installedEnabled = bakedTools
				? toolList.filter((name) => (bakedTools.find((x) => x.name === name) ?? {}).installed === true).length
				: null;
			const h3Verdict = typeof PAGE_DATA.h3Verdict === 'string' && PAGE_DATA.h3Verdict !== '' ? PAGE_DATA.h3Verdict : null;

			const canSave = (ready || canDirect) && !saving && dirtyKeys.length > 0;
			const saveBar = jsx.jsxs('div', { style: styles.saveBar, children: [
				dirtyKeys.length > 0 ? jsx.jsx('span', { style: styles.note, children: t('settings.saveDirty', { n: String(dirtyKeys.length) }) }) : null,
				saving ? jsx.jsx('span', { style: styles.muted, children: t('settings.saving') }) : null,
				failed ? jsx.jsx('span', { style: styles.note, children: t('settings.saveFailed') }) : null,
				jsx.jsx('button', { type: 'button', style: { ...styles.button, fontWeight: 600 }, disabled: !canSave, onClick: save, children: t('settings.save') }),
			] });

			return jsx.jsxs('div', { style: styles.card, children: [
				jsx.jsxs('div', { style: styles.section, children: [
					jsx.jsx('div', { style: styles.title, children: t('settings.title') }),
					jsx.jsx('div', { style: styles.desc, children: t('settings.description') }),
					!ready ? jsx.jsx('div', { style: styles.muted, children: t('settings.unavailable') }) : null,
				] }),

				// ① Overview — pure status, no actions.
				Section({
					id: 'overview', title: t('section.overview'), desc: t('section.overviewDesc'),
					children: jsx.jsxs('div', { style: styles.rowItem, children: [
						jsx.jsxs('div', { style: { display: 'flex', flexDirection: 'column', gap: 2, flex: 1 }, children: [
							jsx.jsx('div', { style: styles.desc, children: t('overview.profiles') + ': ' + profilesAll.length }),
							jsx.jsx('div', { style: styles.pre, children: t('overview.defaults') + ': ' + defaultsText }),
							jsx.jsx('div', { style: styles.desc, children: t('overview.h3') + ': ' + (h3Verdict ?? t('overview.h3Unknown')) }),
							jsx.jsx('div', { style: styles.desc, children: t('overview.toolsReady') + ': ' + (installedEnabled !== null
								? installedEnabled + ' / ' + toolList.length
								: toolList.length + (toolList.length > 0 ? '（' + t('tool.notProbed') + '）' : '')) }),
						] }),
					] }),
					action: null,
				}),
				warningsAll.length > 0 ? jsx.jsx('div', { style: styles.note, children: warningsAll.map((w) => t('overview.warnings') + '：' + w).join('\n') }) : null,

				// ② Sources — a) DSH subscription checkboxes, b) self-built providers.
				Section({
					id: 'sources', title: t('section.sources'), desc: t('section.sourcesDesc'),
					children: jsx.jsxs('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 }, children: [
						jsx.jsxs('div', { style: styles.section, children: [
							jsx.jsx('div', { style: styles.title, children: t('sources.dsh') }),
							jsx.jsx('div', { style: styles.desc, children: t('sources.dshDesc') }),
							providers.length === 0
								? jsx.jsx('div', { style: styles.muted, children: t('import.none') })
								: jsx.jsxs('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 }, children: [
									jsx.jsx('div', { style: styles.desc, children: t('import.manualHint') }),
									jsx.jsxs('div', { style: styles.row, children: [
										jsx.jsx('span', { style: styles.desc, children: t('import.tokenLabel') }),
										jsx.jsx('input', {
											type: 'password', style: { ...styles.input, minWidth: 220 },
											value: importToken, placeholder: t('import.tokenPlaceholder'),
											onChange: (e) => setImportToken(e.target.value),
										}),
										...providers.map((prov) => typeof prov.baseURL === 'string' && prov.baseURL.trim() !== ''
											? jsx.jsx('button', {
												type: 'button', style: styles.button,
												disabled: remoteModels[prov.id] !== undefined && remoteModels[prov.id].loading === true,
												onClick: () => void pullProvider(prov, importToken),
												children: remoteModels[prov.id] !== undefined && remoteModels[prov.id].loading === true
													? t('import.fetching') : t('import.fetch') + ' · ' + (prov.displayName ?? prov.id),
											}, 'fetch:' + prov.id)
											: []),
									] }),
									...providers.map((prov) => {
										const suggestions = suggestionsFor(prov);
										const remoteState = remoteModels[prov.id];
										const unsupported = unsupportedFor(prov);
										const enabledHere = resList.filter((k) => k.startsWith(prov.id + '::')).length;
										return jsx.jsxs('details', { style: { ...styles.rowItem, flexDirection: 'column', alignItems: 'stretch', gap: 6 }, children: [
											jsx.jsxs('summary', { style: { ...styles.row, cursor: 'pointer' }, children: [
												jsx.jsx('code', { style: styles.title, children: prov.displayName ?? prov.id }),
												jsx.jsx('span', { style: styles.meta, children: prov.baseURL ?? '' }),
												jsx.jsx('span', { style: styles.desc, children: t('provider.enabledCount', { n: String(enabledHere), m: String(suggestions.length) }) }),
											] }, 'summary:prov:' + prov.id),
											jsx.jsxs('div', { style: { ...styles.section, marginLeft: 8 }, children: [
											jsx.jsxs('div', { style: styles.desc, children: [
												(prov.displayName ?? prov.id) + ' · ' + (prov.baseURL ?? ''),
												remoteState && remoteState.loading !== true && remoteState.error === null && remoteState.ids.length > 0
													? ' · ' + t('import.fetchOk', { n: String(remoteState.ids.length) })
													: null,
												remoteState && remoteState.loading !== true && remoteState.error !== null
													? jsx.jsx('span', { style: { ...styles.desc, color: '#d29922' }, children: ' · ' + t('import.fetchFailed') }) : null,
											] }),
											suggestions.length === 0
												? jsx.jsx('div', { style: { ...styles.muted, marginLeft: 8 }, children: '（未发现受支持的媒体模型；可手动补充）' })
												: jsx.jsx('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 }, children: suggestions.map((s) => {
													const key = prov.id + '::' + s.id;
													return jsx.jsxs('label', { style: styles.row, children: [
														jsx.jsx('input', { type: 'checkbox', checked: resChecked(prov.id, s.id), onChange: (e) => toggleResource(prov.id, s.id, e.target.checked) }),
														jsx.jsx('code', { children: s.id }),
														tagBadge(s.eco.tag, true),
														s.source === 'provider' ? null : tagBadge(s.source === 'preset' ? 'preset' : (remoteState && remoteState.ids.includes(s.id) ? 'remote' : 'manual'), s.source === 'preset'),
													] }, key);
												}) }),
											unsupported.length > 0 ? jsx.jsxs('div', { style: { display: 'flex', flexDirection: 'column', gap: 2, marginLeft: 8 }, children: [
												jsx.jsx('div', { style: { ...styles.desc, color: '#8b949e' }, children: t('import.unsupportedHeader') + '（' + unsupported.length + '）' }),
												jsx.jsx('div', { style: { display: 'flex', flexDirection: 'column', gap: 2 }, children: unsupported.map((u) => Row({
													k: 'unsupported:' + prov.id + ':' + u.id,
													disabled: true,
													name: jsx.jsxs('span', { style: styles.row, children: [
														jsx.jsx('input', { type: 'checkbox', disabled: true, checked: false, readOnly: true }),
														jsx.jsx('code', { children: u.id }),
													] }),
													badges: u.eco ? [tagBadge(u.eco.tag, false), tagBadge(t('import.unsupported'), false)] : [tagBadge(t('import.unsupported'), false)],
													actions: [],
												}) ) }),
											] }, 'unsupported:' + prov.id) : null,
											jsx.jsxs('div', { style: styles.row, children: [
												jsx.jsx('input', {
													style: { ...styles.input, minWidth: 220 },
													value: (manualModels['__input__' + prov.id] ?? ''),
													placeholder: t('import.manualPlaceholder'),
													onChange: (e) => setManualModels({ ...manualModels, ['__input__' + prov.id]: e.target.value }),
												}),
												jsx.jsx('button', {
													type: 'button', style: styles.button,
													onClick: () => addManual(prov.id, manualModels['__input__' + prov.id]),
													children: t('import.manualAdd'),
												}),
											] }, 'manual:' + prov.id),
											] }),
										] }, 'provcard:' + prov.id);
									}),									jsx.jsxs('div', { style: styles.row, children: [
										jsx.jsx('span', { style: styles.desc, children: t('import.authEnv') }),
										jsx.jsx('input', { style: { ...styles.input, minWidth: 220 }, value: importAuthEnv, onChange: (e) => setImportAuthEnv(e.target.value), placeholder: DEFAULT_AUTH_ENV['volcengine-seedance'] + ' / ' + DEFAULT_AUTH_ENV['minimax-h3'] }),
										jsx.jsx('button', { type: 'button', style: styles.button, disabled: (!ready && !canDirect) || saving, onClick: applyImport, children: t('import.apply') }),
									] }),
								] }),
						] }),
						jsx.jsxs('div', { style: styles.section, children: [
							jsx.jsx('div', { style: styles.title, children: t('sources.custom') }),
							jsx.jsx('div', { style: styles.desc, children: t('sources.customDesc') }),
							// Legacy-shape migration notice (user-decided: DISPLAY-ONLY,
							// never auto-rewrite, never one-click cleanup). A stored
							// partial that explicitly carries connection fields
							// (baseUrl/protocol/online) was written by the pre-dirty-
							// tracking editor or by hand: those values freeze build-time
							// facts into the config and can mask operator backends[]/env
							// customization. The user evaluates each entry manually —
							// the notice explains the risk and points at the existing
							//「还原为内置默认」flow; usage is never blocked.
							(() => {
								const legacyIds = custom.list
									.filter((e) => e && e.partial === true && typeof e.id === 'string'
										&& (e.baseUrl !== undefined || e.baseURL !== undefined || e.protocol !== undefined || e.online !== undefined))
									.map((e) => e.id);
								if (legacyIds.length === 0) return null;
								return jsx.jsxs('div', {
									style: { ...styles.card, borderColor: '#d29922', background: 'rgba(210,153,34,0.08)', display: 'flex', flexDirection: 'column', gap: 4 },
									children: [
										jsx.jsx('div', { style: { ...styles.desc, fontWeight: 600, color: '#d29922' }, children: '⚠ ' + t('legacy.title', { n: String(legacyIds.length) }) }),
										jsx.jsx('div', { style: styles.desc, children: t('legacy.body', { ids: legacyIds.join(', ') }) }),
									],
								}, 'legacy-notice');
							})(),
							editor === null
								? jsx.jsx('button', { type: 'button', style: styles.button, disabled: (!ready && !canDirect), onClick: () => setEditor({ id: '', protocol: 'openai-video-compatible', baseUrl: '', authEnv: '', modelsInput: '', modalitiesInput: 'video', online: false }), children: t('custom.add') })
								: jsx.jsxs('div', { style: { ...styles.card, borderStyle: 'dashed' }, children: [
									editorField(t('custom.field.id'), 'id'),
									editorField(t('custom.field.protocol'), 'protocol', { choices: PROTOCOL_OPTIONS }),
									editorField(t('custom.field.baseUrl'), 'baseUrl'),
									editorField(t('custom.field.authEnv'), 'authEnv'),
									editorField(t('custom.field.models'), 'modelsInput'),
									editorField(t('custom.field.modalities'), 'modalitiesInput'),
									editorField(t('custom.field.online'), 'online', { bool: true }),
								jsx.jsxs('div', { style: styles.row, key: 'extrasInput', children: [
									jsx.jsx('span', { style: { ...styles.desc, minWidth: 130 }, children: t('custom.field.extras') }),
									jsx.jsx('textarea', { style: { ...styles.input, minWidth: 260, minHeight: 60, fontFamily: 'ui-monospace, monospace' }, value: editor.extrasInput ?? '', placeholder: '{"extraBody":{},"timeoutMs":600000}', onChange: (e) => setEditor({ ...editor, extrasInput: e.target.value }) }),
								] }),
								jsx.jsx('div', { style: { ...styles.desc, minWidth: 130 }, children: t('provider.extrasHint') }),
									jsx.jsxs('div', { style: styles.row, children: [
										editor.__editing
											? jsx.jsx('button', { type: 'button', style: styles.button, onClick: () => submitEditor('update'), children: t('custom.update') })
											: jsx.jsx('button', { type: 'button', style: styles.button, onClick: () => submitEditor('add'), children: t('custom.add') }),
										editor.__editing ? jsx.jsx('button', { type: 'button', style: { ...styles.button, color: '#f85149' }, onClick: () => submitEditor('delete'), children: t('custom.delete') }) : null,
										jsx.jsx('button', { type: 'button', style: styles.button, onClick: () => setEditor(null), children: '×' }),
									] }),
								] }),
							custom.list.length === 0 ? jsx.jsx('div', { style: styles.muted, children: t('custom.empty') }) : null,
							// Every provider (built-in preset or custom) as one
							// collapsible card with its model checkboxes integrated.
							jsx.jsx('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 }, children: profilesAll.map((p) => profileCard(p)) }),
						] }),
					] }),
				}),

				// ③ Priority — one global ordered list (chosen over per-modality
				// grouping: simpler, and providerOrder IS a single flat array, so
				// one column directly expresses「按顺序来」; the meta line + default
				// badge still exposes which profile each modality resolves to).
				Section({
					id: 'priority', title: t('section.priority'), desc: t('section.priorityDesc'),
					children: jsx.jsx('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 }, children:
						allIds.length === 0 ? jsx.jsx('div', { style: styles.muted, children: t('priority.empty') }) : allIds.map((id, i) => priorityRow(id, i)),
					} ),
				}),

				// ④ Ecosystems — display-only cards for h3 + seedance, others collapsed.
				Section({
					id: 'ecosystems', title: t('section.ecosystems'), desc: t('section.ecosystemsDesc'),
					children: jsx.jsxs('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 }, children: [
						['h3', 'seedance'].map((eco) => {
							const members = profilesAll.filter((p) => mediaEcoOf(p) === eco);
							const hit = members.some((p) => defaultIds.has(p.id));
							return jsx.jsxs('div', { style: { ...styles.rowItem, flexDirection: 'column', alignItems: 'stretch' }, children: [
								jsx.jsxs('div', { style: styles.row, children: [
									jsx.jsx('span', { style: styles.title, children: eco === 'h3' ? t('eco.h3') : t('eco.seedance') }),
									tagBadge(t('badge.supported'), true),
								] }),
								jsx.jsx('div', { style: styles.meta, children: eco === 'h3' ? t('eco.families.h3') : t('eco.families.seedance') }),
								jsx.jsx('div', { style: styles.desc, children: t('eco.profiles') + ': ' + members.length }),
								jsx.jsx('div', { style: styles.desc, children: hit ? t('eco.defaultHit') : t('eco.defaultMiss') }),
							] }, 'eco:' + eco);
						}),
						jsx.jsx('details', { children: [
							jsx.jsx('summary', { style: styles.desc, children: t('eco.unsupportedHeader') + '（' + profilesAll.filter((p) => mediaEcoOf(p) === 'other').length + '）' }),
							jsx.jsx('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }, children: profilesAll.filter((p) => mediaEcoOf(p) === 'other').map((p) => Row({
								k: 'ecooth:' + p.id,
								disabled: true,
								name: jsx.jsx('code', { children: p.id }),
								meta: [p.protocol, 'models=[' + (p.models ?? []).join(', ') + ']'].join(' · '),
								badges: [tagBadge(t('badge.unsupported'), false)],
								actions: [],
							}) ) }),
						] }),
					] }),
				}),

				// ⑤ Toolchain — four checkboxes; probe status from the baked tools
				// snapshot when present, install hint always (display only).
				Section({
					id: 'toolchain', title: t('section.toolchain'), desc: t('section.toolchainDesc'),
					children: jsx.jsx('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 }, children: TOOL_NAMES.map((name) => {
						const on = toolList.includes(name);
						const baked = bakedTools ? bakedTools.find((x) => x.name === name) : null;
						const installed = baked ? baked.installed === true : null;
						const hint = baked && baked.installHint ? baked.installHint : installHintLocal(name);
						return Row({
							k: 'tool:' + name,
							name: jsx.jsxs('span', { style: styles.row, children: [
								jsx.jsx('input', { type: 'checkbox', checked: on, onChange: (e) => {
									const next = e.target.checked ? [...new Set([...toolList, name])] : toolList.filter((x) => x !== name);
									setField('enabledTools', JSON.stringify(next));
								} }),
								jsx.jsx('code', { children: name }),
							] }),
							meta: jsx.jsxs('span', { children: [
								installed === true ? '✓ ' + t('tool.installed') + (baked.path ? ' · ' + baked.path : '') + (baked.version ? ' · ' + baked.version : '')
									: installed === false ? '✗ ' + t('tool.missing')
									: t('tool.notProbed'),
								' · install: ',
								jsx.jsx('code', { children: hint }),
							] }),
							badges: installed === true ? [tagBadge(t('tool.installed'), true)] : installed === false ? [tagBadge(t('tool.missing'), false)] : [],
							actions: [],
						});
					}) }),
				}),

				// ⑥ Advanced — collapsed, kept out of the main flow.
				Section({
					id: 'advanced', title: t('section.advanced'), desc: t('section.advancedDesc'),
					children: jsx.jsx('details', { children: [
						jsx.jsx('summary', { style: styles.desc, children: t('section.advanced') }),
						jsx.jsx('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }, children: [
							jsx.jsxs('div', { style: styles.row, children: [
								jsx.jsx('span', { style: { ...styles.desc, minWidth: 180 }, children: t('advanced.outputDir') }),
								jsx.jsx('input', { style: { ...styles.input, minWidth: 260 }, value: String(cfgVal('outputDir') ?? ''), onChange: (e) => setField('outputDir', e.target.value) }),
							] }, 'adv:outputDir'),
							jsx.jsxs('div', { style: styles.row, children: [
								jsx.jsx('span', { style: { ...styles.desc, minWidth: 180 }, children: t('advanced.dataDir') }),
								jsx.jsx('input', { style: { ...styles.input, minWidth: 260 }, value: String(cfgVal('dataDir') ?? ''), onChange: (e) => setField('dataDir', e.target.value) }),
							] }, 'adv:dataDir'),
							jsx.jsxs('div', { style: styles.row, children: [
								jsx.jsx('span', { style: { ...styles.desc, minWidth: 180 }, children: t('advanced.providersPatchPath') }),
								jsx.jsx('input', { style: { ...styles.input, minWidth: 260 }, value: String(cfgVal('providersPatchPath') ?? ''), onChange: (e) => setField('providersPatchPath', e.target.value) }),
							] }, 'adv:providersPatchPath'),
							jsx.jsxs('div', { style: styles.row, children: [
								jsx.jsx('span', { style: { ...styles.desc, minWidth: 180 }, children: t('advanced.defaultTimeoutMs') }),
								jsx.jsx('input', { style: { ...styles.input, minWidth: 260 }, value: String(cfgVal('defaultTimeoutMs') ?? ''), onChange: (e) => {
									const n = Number(e.target.value);
									if (e.target.value.trim() !== '' && Number.isFinite(n) && n > 0) setField('defaultTimeoutMs', n);
								} }),
							] }, 'adv:defaultTimeoutMs'),
						] }),
					] }),
				}),

				// Unified save bar: ONE button commits all dirty fields in one batch.
				saveBar,
				note !== null ? jsx.jsx('div', { style: note.ok ? styles.good : styles.note, children: note.text }) : null,
			] });
		}
		//#endregion

		//#region conversation tab (live data via /synthmedia command)
		const VERDICT_STYLE = { '充足': '#3fb950', '勉强': '#d29922', '不足': '#f85149' };

		function MediaView(props) {
			// `jobsEndpoint` and `t` come from the slot inject (see apply()): the
			// view used to read a free `jobsEndpoint` that only exists inside
			// apply(), which threw a ReferenceError at render time.
			const { sessionId, execute, jobsEndpoint } = props;
			const t = typeof props.t === 'function' ? props.t : fallbackT;
			const [snapshot, setSnapshot] = react.useState(null);
			const [detectText, setDetectText] = react.useState(null);
			const [assessment, setAssessment] = react.useState(null);
			const [busy, setBusy] = react.useState('');
			const [error, setError] = react.useState(null);

			const run = react.useCallback(async (line) => {
				if (typeof execute !== 'function') { setError(t('view.needsSession')); return null; }
				try {
					const outcome = await execute(sessionId, line);
					if (outcome && outcome.ok === false) throw new Error(outcome.error && outcome.error.message ? outcome.error.message : 'transport error');
					const result = outcome && outcome.value ? outcome.value.result : outcome;
					if (result && result.kind === 'error') throw new Error(result.text ?? 'command error');
					return result ?? null;
				} catch (e) { setError(String(e.message ?? e)); return null; }
			}, [execute, sessionId]);

			const loadSnapshot = react.useCallback(async () => {
				setBusy('load');
				const result = await run('/synthmedia json');
				setBusy('');
				if (result && result.json) setSnapshot(result.json);
			}, [run]);

			react.useEffect(() => { if (typeof execute === 'function') void loadSnapshot(); }, [execute, loadSnapshot]);

			// Poll downloads while any is running.
			react.useEffect(() => {
				const list = snapshot && Array.isArray(snapshot.downloads) ? snapshot.downloads : [];
				if (!list.some((d) => d.status === 'running')) return undefined;
				const timer = setInterval(() => { void loadSnapshot(); }, 3000);
				return () => clearInterval(timer);
			}, [snapshot, loadSnapshot]);

			const detect = async () => {
				setBusy('detect'); setDetectText(null); setAssessment(null);
				const result = await run('/synthmedia detect');
				setBusy('');
				if (result) { setDetectText(result.text ?? ''); setAssessment(result.json && result.json.assessment ? result.json.assessment : null); }
			};
			const dlAction = async (verb, id) => {
				setBusy('dl:' + id + verb);
				await run('/synthmedia dl ' + verb + (id ? ' ' + id : ''));
				setBusy('');
				await loadSnapshot();
			};

			const verdictColor = (v) => VERDICT_STYLE[v] ?? '#8b949e';
			const downloads = snapshot && Array.isArray(snapshot.downloads) ? snapshot.downloads : [];
			const manifestEntries = snapshot && snapshot.downloadManifest && Array.isArray(snapshot.downloadManifest.entries) ? snapshot.downloadManifest.entries : [];

			return jsx.jsxs('div', { style: { ...styles.card, margin: 12 }, children: [
				jsx.jsx('div', { style: styles.title, children: t('view.tab') + ' — ' + t('view.description') }),
				error ? jsx.jsx('div', { style: styles.note, children: error }) : null,
				// Degradation entry: the sub-task list lives in the better-sidebar
				// tab when that plugin is present; without it this conversation
				// view still shows the running jobs (preview/copy degrade).
				jsx.jsx(JobsPanel, { execute, jobsEndpoint, t, sessionId, cwd: '', visible: true, onOpenFile: undefined, pollMs: 3000 }),
				jsx.jsxs('div', { style: styles.row, children: [
					jsx.jsx('button', { type: 'button', style: styles.button, onClick: () => void loadSnapshot(), disabled: busy === 'load', children: busy === 'load' ? t('view.loading') : t('view.refresh') }),
					jsx.jsx('button', { type: 'button', style: styles.button, onClick: () => void detect(), disabled: busy === 'detect' || typeof execute !== 'function', children: busy === 'detect' ? t('view.detecting') : t('view.detect') }),
				] }),
				assessment ? jsx.jsxs('div', { style: styles.section, children: [
					jsx.jsxs('div', { style: styles.row, children: [
						jsx.jsx('span', { style: styles.title, children: t('view.verdict') + '：' }),
						jsx.jsx('span', { style: { ...styles.title, color: verdictColor(assessment.overall) }, children: assessment.overall }),
					] }),
					jsx.jsx('div', { style: styles.pre, children: (assessment.dimensions ?? []).map((d) => `${d.dimension}：${d.value} → ${d.verdict}`).join('\n') }),
				] }) : null,
				detectText ? jsx.jsx('div', { style: styles.pre, children: detectText }) : null,
				snapshot ? jsx.jsxs('div', { style: styles.section, children: [
					jsx.jsx('div', { style: styles.title, children: t('view.profiles') + `（${snapshot.profiles.length}）` }),
					jsx.jsx('div', { style: styles.pre, children: snapshot.profiles.map((p) => `${p.id} [${p.source}] ${p.protocol} ${p.baseUrl} 模型=[${p.models.join(', ')}] 凭据env=${p.authEnv ?? '无'} 协议${p.protocolVerified ? '✓' : '✗'}/实测${p.liveVerified ? '✓' : '✗'}${p.blockRealSubmit ? ' 已封锁' : ''}`).join('\n') }),
					snapshot.customProfilesError ? jsx.jsx('div', { style: styles.note, children: snapshot.customProfilesError }) : null,
				] }) : null,
				jsx.jsxs('div', { style: styles.section, children: [
					jsx.jsx('div', { style: styles.title, children: t('view.dl') }),
					manifestEntries.length === 0
						? jsx.jsx('div', { style: styles.muted, children: '下载清单为空（配置 dataDir 后自动生成默认 H3 清单）。' })
						: jsx.jsx('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 }, children: manifestEntries.map((e) => {
							const prog = downloads.find((d) => d.id === e.id);
							const st = prog && prog.status !== undefined ? prog : { id: e.id, name: e.name, status: 'idle' };
							return jsx.jsxs('div', { style: styles.row, children: [
								jsx.jsx('code', { children: st.id }),
								jsx.jsx('span', { style: styles.desc, children: st.name }),
								prog && prog.status === 'running'
									? jsx.jsxs('span', { style: styles.desc, children: [
										(prog.percent !== undefined ? prog.percent + '%' : ''),
										' ' + Math.round((prog.downloadedBytes ?? 0) / 1024 / 1024) + ' MiB',
										prog.speedBps ? ' ' + (prog.speedBps / 1024 / 1024).toFixed(1) + ' MiB/s' : '',
										prog.etaSeconds !== undefined ? ' 剩余' + prog.etaSeconds + 's' : '',
										' ' + t('view.dlRunning'),
									] }) : null,
								prog && prog.error ? jsx.jsx('span', { style: styles.note, children: prog.error }) : null,
								/^https?:\/\//.test(String(e.url ?? ''))
									? (prog && prog.status === 'running'
										? jsx.jsx('button', { type: 'button', style: styles.button, onClick: () => void dlAction('cancel', st.id), children: t('view.dlCancel') })
										: jsx.jsx('button', { type: 'button', style: styles.button, onClick: () => void dlAction('start', st.id), children: t('view.dlStart') }))
									: jsx.jsx('span', { style: styles.grey, children: t('view.dlUrlPending') }),
							] }, st.id);
						}) }),
					jsx.jsx('div', { style: styles.muted, children: '下载目标：' + (snapshot.downloadManifest ? snapshot.downloadManifest.downloadsDir : '—') }),
				] }),
			] });
		}

		//#region workbench (direct GUI submit: prompt → job → artifacts)
		// The「工作台」surface: pick an image/video model, type a prompt, submit
		// straight to POST /synthmedia/api/generate (token-gated, session-owned
		// job) and watch the job until it settles — no agent round-trip. The
		// inventory comes from GET /synthmedia/api/workbench; progress polls the
		// SAME token-gated jobs endpoint the JobsPanel uses (a plain GET, so no
		// command/run + command/done pair is written into the session log).
		const WB_DRAFT_KEY = 'dsh-synthmedia:workbench-draft';
		const WB_ACTIVE_STATUS = { running: true, queued: true };
		/** Reference images are inlined as data URIs; only these types pass. */
		const WB_REFERENCE_MIMES = { 'image/jpeg': true, 'image/png': true, 'image/webp': true };
		/** Client-side ceiling (the server re-validates against its own limits). */
		const WB_REFERENCE_MAX_BYTES = 1_900_000;

		/** Local draft (prompt + params + last job) — storage failures degrade. */
		function readWorkbenchDraft() {
			try {
				if (typeof localStorage === 'undefined') return {};
				const raw = localStorage.getItem(WB_DRAFT_KEY);
				if (typeof raw !== 'string' || raw === '') return {};
				const parsed = JSON.parse(raw);
				return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
			} catch { return {}; }
		}

		function writeWorkbenchDraft(draft) {
			try {
				if (typeof localStorage === 'undefined') return;
				localStorage.setItem(WB_DRAFT_KEY, JSON.stringify(draft));
			} catch { /* private mode / quota: the in-memory draft still works */ }
		}

		/** Locale fallback when a degraded host hands the view no bound translator. */
		function fallbackT(key) {
			if (typeof zh[key] === 'string') return zh[key];
			if (typeof en[key] === 'string') return en[key];
			return key;
		}

		function workbenchT(props) {
			return typeof props.t === 'function' ? props.t : fallbackT;
		}

		/** Human size for the cleanup plan/result (B / KB / MB, one decimal). */
		function fmtBytes(n) {
			const v = Number(n);
			if (!Number.isFinite(v) || v < 0) return '—';
			if (v < 1024) return String(Math.round(v)) + ' B';
			if (v < 1024 * 1024) return (v / 1024).toFixed(1) + ' KB';
			return (v / (1024 * 1024)).toFixed(1) + ' MB';
		}

		// A dsh-web / plugin restart mints a NEW per-activation page token. A tab
		// that stayed open keeps the old token, so token-gated workbench calls
		// answer 403 E_UNAUTHORIZED. Show an explicit notice with a manual
		// refresh button instead of reloading the page unexpectedly (an
		// automatic reload looked like a crash to users).
		function refreshSynthmediaPage() {
			try {
				if (typeof window !== 'undefined' && window.location && typeof window.location.reload === 'function') window.location.reload();
			} catch { /* ignore */ }
		}

		function WorkbenchView(props) {
			const t = workbenchT(props);
			const sessionId = typeof props.sessionId === 'string' ? props.sessionId : '';
			const workbenchEndpoint = typeof props.workbenchEndpoint === 'string' ? props.workbenchEndpoint : '';
			const generateEndpoint = typeof props.generateEndpoint === 'string' ? props.generateEndpoint : '';
			const jobsEndpoint = typeof props.jobsEndpoint === 'string' ? props.jobsEndpoint : '';
			const cleanupEndpoint = typeof props.cleanupEndpoint === 'string' ? props.cleanupEndpoint : '';
			const execute = typeof props.execute === 'function' ? props.execute : undefined;
			// No token / no route / no session ⇒ degrade to a notice, never a blank pane.
			const available = workbenchEndpoint !== '' && generateEndpoint !== ''
				&& typeof fetch === 'function' && sessionId !== '';

			const [draft] = react.useState(() => readWorkbenchDraft());
			const [inventory, setInventory] = react.useState(null);
			const [loading, setLoading] = react.useState(false);
			const [loadError, setLoadError] = react.useState(null);
			const [tokenStale, setTokenStale] = react.useState(false);
			const [modality, setModality] = react.useState(draft.modality === 'video' ? 'video' : 'image');
			const [backendId, setBackendId] = react.useState(typeof draft.backend === 'string' ? draft.backend : '');
			const [modelId, setModelId] = react.useState(typeof draft.model === 'string' ? draft.model : '');
			const [prompt, setPrompt] = react.useState(typeof draft.prompt === 'string' ? draft.prompt : '');
			const [negativePrompt, setNegativePrompt] = react.useState(typeof draft.negativePrompt === 'string' ? draft.negativePrompt : '');
			const [size, setSize] = react.useState(typeof draft.size === 'string' ? draft.size : '');
			const [duration, setDuration] = react.useState(typeof draft.duration === 'string' ? draft.duration : '');
			const [seed, setSeed] = react.useState(typeof draft.seed === 'string' ? draft.seed : '');
			const [outputDir, setOutputDir] = react.useState(typeof draft.outputDir === 'string' ? draft.outputDir : '');
			// Reference images live in MEMORY ONLY: a data URI is far too large
			// for the localStorage draft, and the draft must stay text-only.
			const [referenceImages, setReferenceImages] = react.useState([]);
			const [referenceError, setReferenceError] = react.useState(null);
			// Optional first/last frame (FL2VA models; in-memory data URIs only).
			const [firstFrameImg, setFirstFrameImg] = react.useState(null);
			const [lastFrameImg, setLastFrameImg] = react.useState(null);
			const [frameError, setFrameError] = react.useState(null);
			const [submitting, setSubmitting] = react.useState(false);
			const [submitError, setSubmitError] = react.useState(null);
			const [note, setNote] = react.useState(null);
			const [jobId, setJobId] = react.useState(typeof draft.jobId === 'string' ? draft.jobId : '');
			const [job, setJob] = react.useState(null);
			const [pollError, setPollError] = react.useState(null);
			const [missing, setMissing] = react.useState(false);
			const [busy, setBusy] = react.useState('');
			const [artifactBase, setArtifactBase] = react.useState('');
			const [recent, setRecent] = react.useState(
				Array.isArray(draft.recent) ? draft.recent.filter((x) => typeof x === 'string').slice(0, 10) : [],
			);
			// 「清理产物」: plan (dry run) → confirm panel → real cleanup.
			// The default scope is「全部历史（含其它会话）」: the user asked that
			// clicking clear removes every visible historical job (artifacts,
			// job.json, emptied job dir, .job-index pointer and spool copy).
			const [cleanupPlan, setCleanupPlan] = react.useState(null);
			const [cleanupScope, setCleanupScope] = react.useState('all');
			// Default is「清空历史」: the artifact files, job.json, the emptied job
			// directory and the .job-index pointer all go. The panel checkbox is an
			// OPT-OUT（「保留任务记录（只删产物文件）」）that flips this to false.
			const [cleanupDeleteRecords, setCleanupDeleteRecords] = react.useState(true);
			const [cleanupBusy, setCleanupBusy] = react.useState('');
			const [cleanupError, setCleanupError] = react.useState(null);
			const [cleanupNote, setCleanupNote] = react.useState(null);
			// True when the cleanup route is not served (older host / stale token /
			// network failure). Rendered as an explicit restart hint, never as
			// `http 404`.
			const [cleanupUnavailable, setCleanupUnavailable] = react.useState(false);

			const backends = inventory !== null && Array.isArray(inventory.backends) ? inventory.backends : [];
			const limits = inventory !== null && inventory.limits !== null && typeof inventory.limits === 'object' ? inventory.limits : {};
			const defaultOutputDir = inventory !== null && typeof inventory.defaultOutputDir === 'string' ? inventory.defaultOutputDir : '';
			const maxReferenceImages = typeof limits.maxReferenceImages === 'number' && limits.maxReferenceImages > 0 ? limits.maxReferenceImages : 4;
			const maxImageDataUriChars = typeof limits.maxImageDataUriChars === 'number' && limits.maxImageDataUriChars > 0
				? limits.maxImageDataUriChars : 2_621_440;
			const maxFrameDataUriChars = typeof limits.maxFrameDataUriChars === 'number' && limits.maxFrameDataUriChars > 0
				? limits.maxFrameDataUriChars : 700_000;
			const maxOutputDirChars = typeof limits.maxOutputDirChars === 'number' && limits.maxOutputDirChars > 0
				? limits.maxOutputDirChars : 1024;
			const forModality = backends.filter((b) => Array.isArray(b.models) && b.models.some((m) => m.modality === modality));
			const selectedBackend = forModality.find((b) => b.id === backendId) ?? null;
			const models = selectedBackend !== null && Array.isArray(selectedBackend.models)
				? selectedBackend.models.filter((m) => m.modality === modality)
				: [];
			const selectedModel = models.find((m) => m.id === modelId) ?? null;
			const supportsReferenceImages = selectedModel !== null && selectedModel.supportsReferenceImages === true;
			const supportsFirstFrame = selectedModel !== null && selectedModel.supportsFirstFrame === true;
			const supportsLastFrame = selectedModel !== null && selectedModel.supportsLastFrame === true;
			const referenceLimit = Math.max(0, Math.min(
				maxReferenceImages,
				selectedModel !== null && typeof selectedModel.maxReferenceImages === 'number' && selectedModel.maxReferenceImages > 0
					? selectedModel.maxReferenceImages
					: maxReferenceImages,
			));
			const submitBlocked = selectedBackend !== null && selectedBackend.realSubmitAllowed !== true;
			const canSubmit = available && !submitting && selectedBackend !== null && selectedModel !== null
				&& !submitBlocked && prompt.trim() !== '';

			// Keep the selection valid whenever the inventory / modality changes.
			react.useEffect(() => {
				if (inventory === null) return;
				if (forModality.length === 0) {
					if (backendId !== '') setBackendId('');
					if (modelId !== '') setModelId('');
					return;
				}
				const nextBackend = forModality.find((b) => b.id === backendId) ?? forModality[0];
				if (nextBackend.id !== backendId) setBackendId(nextBackend.id);
				const nextModels = (Array.isArray(nextBackend.models) ? nextBackend.models : []).filter((m) => m.modality === modality);
				const nextModel = nextModels.find((m) => m.id === modelId) ?? nextModels[0];
				const nextModelId = nextModel ? nextModel.id : '';
				if (nextModelId !== modelId) setModelId(nextModelId);
			}, [inventory, modality, backendId, modelId]);

			// Prompt + params stay reusable across tab switches and reloads.
			react.useEffect(() => {
				writeWorkbenchDraft({ modality, backend: backendId, model: modelId, prompt, negativePrompt, size, duration, seed, outputDir, jobId, recent });
			}, [modality, backendId, modelId, prompt, negativePrompt, size, duration, seed, outputDir, jobId, recent]);

			const loadInventory = react.useCallback(async () => {
				if (!available) return;
				setLoading(true);
				try {
					const res = await withTimeout(fetch(
						workbenchEndpoint + '&session=' + encodeURIComponent(sessionId),
						{ cache: 'no-store' },
					), 12000);
					if (!res || !res.ok) {
						if (res && res.status === 403) {
							setTokenStale(true);
							setLoadError(t('wb.tokenStale'));
							setLoading(false);
							return;
						}
						throw new Error('http ' + (res ? res.status : '?'));
					}
					const payload = await res.json();
					setInventory(payload !== null && typeof payload === 'object' ? payload : null);
					if (payload && typeof payload.artifactBase === 'string' && payload.artifactBase !== '') setArtifactBase(payload.artifactBase);
					setLoadError(null);
				} catch (e) {
					setLoadError(String((e && e.message) ?? e));
				}
				setLoading(false);
			}, [available, workbenchEndpoint, sessionId]);

			react.useEffect(() => { void loadInventory(); }, [loadInventory]);

			const pollJob = react.useCallback(async () => {
				if (jobId === '' || jobsEndpoint === '' || typeof fetch !== 'function' || sessionId === '') return;
				try {
					const res = await withTimeout(fetch(
						jobsEndpoint + '&session=' + encodeURIComponent(sessionId) + '&limit=50',
						{ cache: 'no-store' },
					), 12000);
					if (!res || !res.ok) throw new Error('http ' + (res ? res.status : '?'));
					const payload = await res.json();
					const list = payload !== null && Array.isArray(payload.jobs) ? payload.jobs : [];
					if (payload && typeof payload.downloadBase === 'string' && payload.downloadBase !== '') setArtifactBase(payload.downloadBase);
					const hit = list.find((j) => j && String(j.id) === jobId);
					if (hit) {
						setJob(hit);
						setMissing(false);
						setPollError(null);
					} else {
						setMissing(true);
					}
				} catch (e) {
					setPollError(String((e && e.message) ?? e));
				}
			}, [jobId, jobsEndpoint, sessionId]);

			const active = job === null || WB_ACTIVE_STATUS[job.status] === true;
			react.useEffect(() => {
				if (jobId === '') return undefined;
				void pollJob();
				if (!active) return undefined;
				const timer = setInterval(() => { void pollJob(); }, 2500);
				return () => clearInterval(timer);
			}, [jobId, active, pollJob]);

			const runCommand = react.useCallback(async (line) => {
				if (typeof execute !== 'function') throw new Error('no command transport');
				const outcome = await execute(sessionId, line);
				if (outcome && outcome.ok === false) throw new Error(outcome.error && outcome.error.message ? outcome.error.message : 'transport error');
				const result = outcome && outcome.value ? outcome.value.result : outcome;
				if (result && result.kind === 'error') throw new Error(result.text ?? 'command error');
				return result ?? null;
			}, [execute, sessionId]);

			const cancelJob = async () => {
				if (jobId === '') return;
				setBusy('cancel');
				try {
					await runCommand('/synthmedia cancel ' + jobId);
					setNote({ ok: true, text: t('wb.cancelled') });
				} catch (e) {
					setNote({ ok: false, text: String((e && e.message) ?? e) });
				}
				setBusy('');
				void pollJob();
			};

			/**
			 * One POST to the token-gated cleanup route. A failure is surfaced as
			 * `[E_CODE] message` (never a blank pane); the body only ever carries
			 * the scope, one job id, the flags and confirm.
			 */
			const postCleanup = async (body) => {
				if (cleanupEndpoint === '' || typeof fetch !== 'function' || sessionId === '') {
					throw new Error(t('wb.degraded'));
				}
				let res;
				try {
					res = await withTimeout(fetch(
						cleanupEndpoint + '&session=' + encodeURIComponent(sessionId),
						{ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
					), 20000);
				} catch {
					// The fetch itself failed (network / timeout / host restarting).
					const err = new Error(t('wb.cleanupRouteUnavailable'));
					err.cleanupUnavailable = true;
					throw err;
				}
				let payload = null;
				try { payload = await res.json(); } catch { payload = null; }
				if (!res || !res.ok) {
					if (!res || res.status === 404 || res.status === 401 || res.status === 403) {
						// Route not loaded by the running host (404), or the page token
						// is stale after a host restart (401/403): a restart + hard
						// refresh is the fix — say so instead of showing `http 404`.
						const err = new Error(t('wb.cleanupRouteUnavailable'));
						err.cleanupUnavailable = true;
						throw err;
					}
					const err = payload !== null && payload.error ? payload.error : null;
					throw new Error(err
						? '[' + String(err.code ?? 'E') + '] ' + String(err.message ?? '')
						: 'http ' + (res ? res.status : '?'));
				}
				return payload !== null && typeof payload === 'object' ? payload : {};
			};

			/** Ask the server what a cleanup WOULD do (dry run: nothing is written). */
			const planCleanup = async (scope, deleteRecords) => {
				setCleanupError(null);
				setCleanupUnavailable(false);
				setCleanupNote(null);
				if (cleanupEndpoint === '') { setCleanupError(t('wb.degraded')); return; }
				if (scope === 'job' && jobId === '') { setCleanupError(t('wb.cleanupNoJob')); return; }
				setCleanupBusy('plan');
				try {
					const body = { scope, deleteRecords: deleteRecords === true, dryRun: true };
					if (scope === 'job') body.jobId = jobId;
					setCleanupPlan(await postCleanup(body));
					setCleanupScope(scope);
					setCleanupDeleteRecords(deleteRecords === true);
				} catch (e) {
					setCleanupPlan(null);
					if (e && e.cleanupUnavailable === true) setCleanupUnavailable(true);
					else setCleanupError(String((e && e.message) ?? e));
				}
				setCleanupBusy('');
			};

			const openCleanup = () => {
				void planCleanup(cleanupScope === 'job' && jobId === '' ? 'all' : cleanupScope, cleanupDeleteRecords);
			};

			/** Real cleanup: confirm: true, then refresh what the panel shows. */
			const runCleanup = async () => {
				setCleanupError(null);
				setCleanupUnavailable(false);
				setCleanupBusy('run');
				try {
					const body = { scope: cleanupScope, deleteRecords: cleanupDeleteRecords, confirm: true };
					if (cleanupScope === 'job') body.jobId = jobId;
					const payload = await postCleanup(body);
					const files = Number(payload.totalFiles) || 0;
					const bytes = Number(payload.totalBytes) || 0;
					const skipped = Array.isArray(payload.skipped) ? payload.skipped : [];
					// A deleted record must not leave the panel stuck on「任务未出现」,
					// and every cleared id must leave the draft's recent list.
					const cleared = Array.isArray(payload.jobs)
						? payload.jobs.filter((j) => j && j.recordsDeleted === true).map((j) => String(j.id))
						: [];
					let text = t('wb.cleanupDone', { files: String(files), size: fmtBytes(bytes) });
					if (cleared.length > 0) text += ' · ' + t('wb.cleanupDoneRecords', { records: String(cleared.length) });
					if (skipped.length > 0) {
						const reasons = skipped.slice(0, 5)
							.map((s) => String((s && s.id) ?? '?').slice(0, 8) + ':' + String((s && s.reason) ?? '?'))
							.join(', ');
						text += ' · ' + t('wb.cleanupSkipped', { n: String(skipped.length), reasons });
					}
					setCleanupNote({ ok: true, text });
					setCleanupPlan(null);
					if (cleared.length > 0) {
						setRecent((prev) => prev.filter((id) => !cleared.includes(id)));
					}
					if (cleared.length > 0 && (jobId === '' || cleared.includes(jobId))) {
						setJob(null);
						setJobId('');
						setMissing(false);
						setPollError(null);
					} else {
						await pollJob();
					}
				} catch (e) {
					if (e && e.cleanupUnavailable === true) setCleanupUnavailable(true);
					else setCleanupError(String((e && e.message) ?? e));
				}
				setCleanupBusy('');
			};

			/**
			 * Read the picked files as data URIs (in memory). Format and size are
			 * checked here for a fast, clear message; the SERVER re-validates
			 * (magic bytes, length, count, model capability) before anything is
			 * submitted, so a client-side slip can never reach a provider.
			 */
			const onReferenceFiles = (event) => {
				setReferenceError(null);
				const input = event && event.target ? event.target : null;
				const files = input && input.files ? Array.from(input.files) : [];
				if (files.length === 0) return;
				if (!supportsReferenceImages) { setReferenceError(t('wb.refUnsupported')); return; }
				const room = referenceLimit - referenceImages.length;
				if (room <= 0) { setReferenceError(t('wb.refLimit', { n: String(referenceLimit) })); return; }
				const accepted = files.slice(0, room);
				if (files.length > room) setReferenceError(t('wb.refLimit', { n: String(referenceLimit) }));
				for (const file of accepted) {
					const mime = String((file && file.type) ?? '');
					if (!WB_REFERENCE_MIMES[mime]) { setReferenceError(t('wb.refBadType')); continue; }
					if (typeof file.size === 'number' && file.size > WB_REFERENCE_MAX_BYTES) { setReferenceError(t('wb.refTooLarge')); continue; }
					if (typeof FileReader !== 'function') { setReferenceError(t('wb.refReadError')); continue; }
					const reader = new FileReader();
					reader.onload = () => {
						const dataUri = typeof reader.result === 'string' ? reader.result : '';
						if (!/^data:image\/(?:jpeg|png|webp);base64,/.test(dataUri)) { setReferenceError(t('wb.refBadType')); return; }
						if (dataUri.length > maxImageDataUriChars) { setReferenceError(t('wb.refTooLarge')); return; }
						const name = String((file && file.name) ?? 'image');
						setReferenceImages((prev) => (prev.length >= referenceLimit ? prev : [...prev, { name, dataUri }]));
					};
					reader.onerror = () => setReferenceError(t('wb.refReadError'));
					reader.readAsDataURL(file);
				}
				try { if (input) input.value = ''; } catch { /* some hosts lock the input value */ }
			};

			const removeReferenceImage = (index) => {
				setReferenceError(null);
				setReferenceImages((prev) => prev.filter((_, i) => i !== index));
			};

			const onFrameFile = (which, event) => {
				setFrameError(null);
				const input = event && event.target ? event.target : null;
				const files = input && input.files ? Array.from(input.files) : [];
				const file = files.length > 0 ? files[0] : null;
				if (file === null) return;
				const role = which === 'first' ? 'firstFrame' : 'lastFrame';
				const supported = which === 'first' ? supportsFirstFrame : supportsLastFrame;
				if (!supported) { setFrameError(t('wb.framesUnsupported')); return; }
				const mime = String((file && file.type) ?? '');
				if (!WB_REFERENCE_MIMES[mime]) { setFrameError(t('wb.frameBadType')); return; }
				if (typeof file.size === 'number' && file.size > WB_REFERENCE_MAX_BYTES) { setFrameError(t('wb.frameTooLarge')); return; }
				if (typeof FileReader !== 'function') { setFrameError(t('wb.frameReadError')); return; }
				const reader = new FileReader();
				reader.onload = () => {
					const dataUri = typeof reader.result === 'string' ? reader.result : '';
					if (!/^data:image\/(?:jpeg|png|webp);base64,/.test(dataUri)) { setFrameError(t('wb.frameBadType')); return; }
					if (dataUri.length > maxFrameDataUriChars) { setFrameError(t('wb.frameTooLarge')); return; }
					const name = String((file && file.name) ?? 'image');
					if (role === 'firstFrame') setFirstFrameImg({ name, dataUri });
					else setLastFrameImg({ name, dataUri });
				};
				reader.onerror = () => setFrameError(t('wb.frameReadError'));
				reader.readAsDataURL(file);
				try { if (input) input.value = ''; } catch { /* some hosts lock the input value */ }
			};

			const submit = async () => {
				setSubmitError(null);
				setNote(null);
				if (!available) { setSubmitError(t('wb.degraded')); return; }
				if (prompt.trim() === '') { setSubmitError(t('wb.promptRequired')); return; }
				if (selectedBackend === null || selectedModel === null) { setSubmitError(t('wb.pickModel')); return; }
				if (referenceImages.length > 0 && !supportsReferenceImages) { setSubmitError(t('wb.refUnsupported')); return; }
				if (firstFrameImg !== null && !supportsFirstFrame) { setSubmitError(t('wb.framesUnsupported')); return; }
				if (lastFrameImg !== null && !supportsLastFrame) { setSubmitError(t('wb.framesUnsupported')); return; }
				if (outputDir.length > maxOutputDirChars) { setSubmitError(t('wb.outputDir') + ': ' + String(maxOutputDirChars)); return; }
				const body = {
					backend: selectedBackend.id,
					model: selectedModel.id,
					modality,
					prompt: prompt.trim(),
				};
				if (negativePrompt.trim() !== '') body.negativePrompt = negativePrompt;
				if (size.trim() !== '') body.size = size.trim();
				if (modality === 'video' && duration.trim() !== '') {
					const n = Number(duration);
					if (Number.isFinite(n) && n > 0) body.durationSeconds = n;
				}
				if (seed.trim() !== '') {
					const n = Number(seed);
					if (Number.isInteger(n) && n >= 0) body.seed = n;
				}
				if (outputDir.trim() !== '') body.outputDir = outputDir.trim();
				if (referenceImages.length > 0) body.referenceImages = referenceImages.map((img) => img.dataUri);
				if (firstFrameImg !== null) body.firstFrame = firstFrameImg.dataUri;
				if (lastFrameImg !== null) body.lastFrame = lastFrameImg.dataUri;
				setSubmitting(true);
				try {
					const res = await withTimeout(fetch(
						generateEndpoint + '&session=' + encodeURIComponent(sessionId),
						{ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
					), 20000);
					let payload = null;
					try { payload = await res.json(); } catch { payload = null; }
					if (!res || !res.ok) {
						const err = payload !== null && payload.error ? payload.error : null;
						throw new Error(err
							? '[' + String(err.code ?? 'E') + '] ' + String(err.message ?? '')
							: 'http ' + (res ? res.status : '?'));
					}
					const started = payload !== null && payload.job ? payload.job : null;
					if (started === null || typeof started.id !== 'string' || started.id === '') throw new Error('no job id in answer');
					setJobId(started.id);
					setJob(started);
					setMissing(false);
					setRecent([started.id, ...recent.filter((x) => x !== started.id)].slice(0, 10));
					setNote({ ok: true, text: t('wb.submitted') + ' ' + started.id });
				} catch (e) {
					const msg = String((e && e.message) ?? e);
					if (msg.includes('[E_UNAUTHORIZED]')) {
						setTokenStale(true);
						setSubmitError(t('wb.tokenStale'));
					} else {
						setSubmitError(msg);
					}
				}
				setSubmitting(false);
			};

			const artifactUrl = (file) => (artifactBase !== '' && jobId !== ''
				? artifactBase + '/' + jobId + '/' + encodeURIComponent(file)
				: '');
			const artifacts = job !== null && Array.isArray(job.artifacts) ? job.artifacts : [];
			const planJobs = cleanupPlan !== null && Array.isArray(cleanupPlan.jobs) ? cleanupPlan.jobs.length : 0;
			const planFiles = cleanupPlan !== null ? Number(cleanupPlan.totalFiles) || 0 : 0;
			const planBytes = cleanupPlan !== null ? Number(cleanupPlan.totalBytes) || 0 : 0;
			const statusColor = job !== null ? (JOB_STATUS_COLOR[job.status] ?? '#8b949e') : '#8b949e';
			const created = job !== null ? Date.parse(job.createdAt ?? '') : Number.NaN;
			const finished = job !== null && job.finishedAt ? Date.parse(job.finishedAt) : Number.NaN;
			const elapsed = Number.isFinite(created)
				? fmtElapsed((Number.isFinite(finished) ? finished : Date.now()) - created)
				: '';

			return jsx.jsxs('div', { 'data-panel': 'synthmedia-workbench', style: { ...styles.card, margin: 12 }, children: [
				jsx.jsx('div', { style: styles.title, children: t('wb.tab') + ' — ' + t('wb.description') }),
				tokenStale ? jsx.jsxs('div', { 'data-panel': 'synthmedia-wb-token-stale', style: { ...styles.note, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }, children: [
					jsx.jsx('span', { children: t('wb.tokenStale') }),
					jsx.jsx('button', {
						type: 'button',
						'data-action': 'synthmedia-wb-refresh-page',
						style: styles.button,
						onClick: () => refreshSynthmediaPage(),
						children: t('wb.refreshPage'),
					}, 'wb:refresh-page'),
				] }) : null,
				!available ? jsx.jsx('div', { style: styles.note, children: t('wb.degraded') }) : null,
				available ? jsx.jsxs('div', { style: styles.row, children: [
					jsx.jsx('span', { style: styles.desc, children: t('wb.modality') }),
					...['image', 'video'].map((m) => jsx.jsx('button', {
						type: 'button',
						'data-action': 'synthmedia-wb-modality-' + m,
						style: { ...styles.button, ...(modality === m ? { borderColor: '#3fb950', color: '#3fb950' } : {}) },
						onClick: () => setModality(m),
						children: t('wb.modality.' + m),
					}, 'wb:modality:' + m)),
					jsx.jsx('button', {
						type: 'button',
						'data-action': 'synthmedia-wb-reload',
						style: styles.btnGhost,
						disabled: loading,
						onClick: () => void loadInventory(),
						children: loading ? t('wb.loading') : t('wb.reload'),
					}),
					cleanupEndpoint !== '' ? jsx.jsx('button', {
						type: 'button',
						'data-action': 'synthmedia-wb-cleanup',
						style: styles.btnGhost,
						disabled: cleanupBusy !== '',
						onClick: openCleanup,
						children: cleanupBusy === 'plan' ? t('wb.cleanupPlanning') : t('wb.cleanup'),
					}, 'wb:cleanup') : null,
				] }) : null,
				// The cleanup panel lives directly under the toolbar (NOT after the
				// whole form): clicking「清理产物」must visibly open the plan/confirm
				// panel and show errors right where the click happened.
				cleanupPlan !== null ? jsx.jsxs('div', {
					'data-panel': 'synthmedia-wb-cleanup-panel',
					style: { ...styles.rowItem, flexDirection: 'column', alignItems: 'stretch', gap: 6, border: '1px solid var(--dsh-border, #30363d)', borderRadius: 8, padding: 8 },
					children: [
						jsx.jsx('div', { style: styles.desc, children: t('wb.cleanupTitle') }),
						jsx.jsx('div', {
							style: { ...styles.note, color: '#f85149', fontWeight: 600 },
							children: t('wb.cleanupIrreversible'),
						}, 'wb:cleanup-irreversible'),
						jsx.jsx('div', { style: styles.meta, children: t('wb.cleanupPlan', { jobs: String(planJobs), files: String(planFiles), size: fmtBytes(planBytes) }) }, 'wb:cleanup-plan'),
						jsx.jsx('div', {
							style: styles.meta,
							children: cleanupDeleteRecords
								? t('wb.cleanupPlanRecords', { n: String(planJobs) })
								: t('wb.cleanupPlanKeepRecords'),
						}, 'wb:cleanup-plan-records'),
						planJobs === 0 ? jsx.jsx('div', { style: styles.muted, children: t('wb.cleanupNone') }) : null,
						jsx.jsxs('div', { style: styles.row, children: [
							jsx.jsx('span', { style: styles.desc, children: t('wb.cleanupScope') }),
							jsx.jsx('button', {
								type: 'button',
								'data-action': 'synthmedia-wb-cleanup-scope-all',
								style: { ...styles.btnGhost, ...(cleanupScope === 'all' ? { borderColor: '#3fb950', color: '#3fb950' } : {}) },
								disabled: cleanupBusy !== '',
								onClick: () => void planCleanup('all', cleanupDeleteRecords),
								children: t('wb.cleanupScopeAll'),
							}, 'wb:cleanup-scope-all'),
							jsx.jsx('button', {
								type: 'button',
								'data-action': 'synthmedia-wb-cleanup-scope-job',
								style: { ...styles.btnGhost, ...(cleanupScope === 'job' ? { borderColor: '#3fb950', color: '#3fb950' } : {}) },
								disabled: jobId === '' || cleanupBusy !== '',
								onClick: () => void planCleanup('job', cleanupDeleteRecords),
								children: t('wb.cleanupScopeJob'),
							}, 'wb:cleanup-scope-job'),
							jsx.jsx('button', {
								type: 'button',
								'data-action': 'synthmedia-wb-cleanup-scope-session',
								style: { ...styles.btnGhost, ...(cleanupScope === 'session' ? { borderColor: '#3fb950', color: '#3fb950' } : {}) },
								disabled: cleanupBusy !== '',
								onClick: () => void planCleanup('session', cleanupDeleteRecords),
								children: t('wb.cleanupScopeSession'),
							}, 'wb:cleanup-scope-session'),
						] }),
						jsx.jsxs('label', { style: styles.row, children: [
							jsx.jsx('input', {
								type: 'checkbox',
								'data-field': 'synthmedia-wb-cleanup-records',
								checked: !cleanupDeleteRecords,
								disabled: cleanupBusy !== '',
								onChange: (e) => void planCleanup(cleanupScope, e.target.checked !== true),
							}),
							jsx.jsx('span', { style: styles.desc, children: t('wb.cleanupDeleteRecords') }),
						] }),
						jsx.jsxs('div', { style: styles.row, children: [
							jsx.jsx('button', {
								type: 'button',
								'data-action': 'synthmedia-wb-cleanup-confirm',
								style: styles.button,
								disabled: cleanupBusy !== '' || planJobs === 0,
								onClick: () => void runCleanup(),
								children: cleanupBusy === 'run' ? t('wb.cleanupRunning') : t('wb.cleanupConfirm', { n: String(planJobs) }),
							}, 'wb:cleanup-confirm'),
							jsx.jsx('button', {
								type: 'button',
								'data-action': 'synthmedia-wb-cleanup-cancel',
								style: styles.btnGhost,
								disabled: cleanupBusy !== '',
								onClick: () => { setCleanupPlan(null); setCleanupError(null); },
								children: t('wb.cleanupCancel'),
							}, 'wb:cleanup-cancel'),
						] }),
					],
				}, 'wb:cleanup-panel') : null,
				cleanupNote !== null ? jsx.jsx('div', { style: cleanupNote.ok ? styles.good : styles.note, children: cleanupNote.text }, 'wb:cleanup-note') : null,
				cleanupUnavailable ? jsx.jsx('div', { style: styles.note, children: t('wb.cleanupRouteUnavailable') }, 'wb:cleanup-unavailable') : null,
				cleanupError !== null ? jsx.jsx('div', { style: styles.note, children: t('wb.cleanupError') + cleanupError }, 'wb:cleanup-error') : null,
				loadError !== null ? jsx.jsx('div', { style: styles.note, children: t('wb.loadError') + loadError }) : null,
				available && inventory === null && loading ? jsx.jsx('div', { style: styles.muted, children: t('wb.loading') }) : null,
				available && inventory !== null && forModality.length === 0
					? jsx.jsx('div', { style: styles.note, children: t('wb.noModels') })
					: null,

				available && forModality.length > 0 ? jsx.jsxs('label', { style: styles.section, children: [
					jsx.jsx('span', { style: styles.desc, children: t('wb.backend') }),
					jsx.jsx('select', {
						'data-field': 'synthmedia-wb-backend',
						style: styles.input,
						value: backendId,
						onChange: (e) => setBackendId(e.target.value),
						children: forModality.map((b) => jsx.jsx('option', {
							value: b.id,
							children: b.id + (b.effectiveDefault === true ? ' ★' : '') + (b.online === true ? '' : ' (offline)'),
						}, 'wb:backend:' + b.id)),
					}),
				] }) : null,

				available && selectedBackend !== null ? jsx.jsxs('div', { style: styles.row, children: [
					badge('online', selectedBackend.online === true, t),
					badge('protocol', selectedBackend.protocolVerified === true, t),
					badge('live', selectedBackend.liveVerified === true, t),
					submitBlocked ? badge('blocked', false, t) : null,
					typeof selectedBackend.priority === 'number'
						? jsx.jsx('span', { style: styles.meta, children: t('wb.rank', { n: String(selectedBackend.priority) }) }, 'wb:rank')
						: null,
					selectedBackend.effectiveDefault === true ? tagBadge(t('wb.default'), true) : null,
					typeof selectedBackend.ecosystem === 'string' && selectedBackend.ecosystem !== ''
						? jsx.jsx('span', { style: styles.meta, children: t('wb.eco') + ': ' + selectedBackend.ecosystem }, 'wb:eco')
						: null,
				] }) : null,
				submitBlocked ? jsx.jsx('div', { style: styles.note, children: t('wb.submitBlocked') }) : null,

				available && selectedBackend !== null ? jsx.jsxs('label', { style: styles.section, children: [
					jsx.jsx('span', { style: styles.desc, children: t('wb.model') }),
					jsx.jsx('select', {
						'data-field': 'synthmedia-wb-model',
						style: styles.input,
						value: modelId,
						onChange: (e) => setModelId(e.target.value),
						children: models.map((m) => jsx.jsx('option', { value: m.id, children: m.id }, 'wb:model:' + m.id)),
					}),
				] }) : null,
				selectedModel !== null && typeof selectedModel.notes === 'string' && selectedModel.notes !== ''
					? jsx.jsx('div', { style: styles.muted, children: t('wb.notes') + '：' + selectedModel.notes })
					: null,

				available ? jsx.jsxs('label', { style: styles.section, children: [
					jsx.jsx('span', { style: styles.desc, children: t('wb.prompt') }),
					jsx.jsx('textarea', {
						'data-field': 'synthmedia-wb-prompt',
						style: { ...styles.input, minHeight: 72, width: '100%' },
						value: prompt,
						placeholder: t('wb.promptPlaceholder'),
						onChange: (e) => setPrompt(e.target.value),
					}),
				] }) : null,

				available ? jsx.jsxs('label', { style: styles.section, children: [
					jsx.jsx('span', { style: styles.desc, children: t('wb.negativePrompt') }),
					jsx.jsx('input', {
						'data-field': 'synthmedia-wb-negative',
						style: styles.input,
						value: negativePrompt,
						onChange: (e) => setNegativePrompt(e.target.value),
					}),
				] }) : null,

				available ? jsx.jsxs('div', { style: styles.section, children: [
					jsx.jsx('span', { style: styles.desc, children: t('wb.size') }),
					jsx.jsx('input', {
						'data-field': 'synthmedia-wb-size',
						style: styles.input,
						value: size,
						placeholder: '1280x720',
						onChange: (e) => setSize(e.target.value),
					}),
					selectedModel !== null && Array.isArray(selectedModel.sizes)
						? jsx.jsxs('div', { style: styles.row, children: selectedModel.sizes.map((s) => jsx.jsx('button', {
							type: 'button',
							style: styles.btnGhost,
							onClick: () => setSize(String(s)),
							children: String(s),
						}, 'wb:size:' + String(s))) })
						: null,
					jsx.jsx('div', { style: styles.muted, children: t('wb.sizeHint') }),
				] }) : null,

				available && modality === 'video' ? jsx.jsxs('div', { style: styles.section, children: [
					jsx.jsx('span', { style: styles.desc, children: t('wb.duration') }),
					jsx.jsx('input', {
						'data-field': 'synthmedia-wb-duration',
						type: 'number',
						style: styles.input,
						value: duration,
						...(typeof selectedModel?.minDurationSeconds === 'number' ? { min: selectedModel.minDurationSeconds } : {}),
						...(typeof selectedModel?.maxDurationSeconds === 'number' ? { max: selectedModel.maxDurationSeconds } : {}),
						onChange: (e) => setDuration(e.target.value),
					}),
					selectedModel !== null && Array.isArray(selectedModel.durations)
						? jsx.jsxs('div', { style: styles.row, children: selectedModel.durations.map((d) => jsx.jsx('button', {
							type: 'button',
							style: styles.btnGhost,
							onClick: () => setDuration(String(d)),
							children: String(d) + 's',
						}, 'wb:duration:' + String(d))) })
						: null,
					jsx.jsx('div', { style: styles.muted, children: t('wb.durationHint') }),
				] }) : null,

				available ? jsx.jsxs('label', { style: styles.section, children: [
					jsx.jsx('span', { style: styles.desc, children: t('wb.seed') }),
					jsx.jsx('input', {
						'data-field': 'synthmedia-wb-seed',
						type: 'number',
						style: styles.input,
						value: seed,
						onChange: (e) => setSeed(e.target.value),
					}),
				] }) : null,

				available ? jsx.jsxs('label', { style: styles.section, children: [
					jsx.jsx('span', { style: styles.desc, children: t('wb.outputDir') }),
					jsx.jsx('input', {
						'data-field': 'synthmedia-wb-outputdir',
						style: styles.input,
						value: outputDir,
						maxLength: maxOutputDirChars,
						placeholder: defaultOutputDir !== '' ? defaultOutputDir : t('wb.outputDirPlaceholder'),
						onChange: (e) => setOutputDir(e.target.value),
					}),
					jsx.jsx('div', { style: styles.muted, children: defaultOutputDir !== ''
						? t('wb.outputDirHint') + defaultOutputDir
						: t('wb.outputDirPlaceholder') }),
				] }) : null,

				available && modality === 'video' && selectedModel !== null ? jsx.jsxs('div', { style: styles.section, children: [
					jsx.jsx('span', { style: styles.desc, children: t('wb.framesTitle') }),
					(supportsFirstFrame || supportsLastFrame) ? jsx.jsxs('div', { children: [
						...(supportsFirstFrame ? [jsx.jsxs('div', { key: 'wb:first-frame', children: [
							jsx.jsx('div', { style: styles.desc, children: t('wb.firstFrame') }),
							jsx.jsx('input', {
								'data-field': 'synthmedia-wb-firstframe-input',
								type: 'file',
								accept: 'image/jpeg,image/png,image/webp',
								style: styles.input,
								onChange: (e) => onFrameFile('first', e),
							}),
							firstFrameImg !== null ? jsx.jsxs('div', { style: styles.row, children: [
								jsx.jsx('img', { src: firstFrameImg.dataUri, alt: firstFrameImg.name, style: { width: 56, height: 56, objectFit: 'cover', borderRadius: 6 } }),
								jsx.jsx('code', { style: styles.meta, children: firstFrameImg.name }),
								jsx.jsx('button', { type: 'button', 'data-action': 'synthmedia-wb-firstframe-remove', style: styles.btnGhost, onClick: () => setFirstFrameImg(null), children: t('wb.frameRemove') }),
							] }) : null,
						] }) ] : []),
						...(supportsLastFrame ? [jsx.jsxs('div', { key: 'wb:last-frame', children: [
							jsx.jsx('div', { style: styles.desc, children: t('wb.lastFrame') }),
							jsx.jsx('input', {
								'data-field': 'synthmedia-wb-lastframe-input',
								type: 'file',
								accept: 'image/jpeg,image/png,image/webp',
								style: styles.input,
								onChange: (e) => onFrameFile('last', e),
							}),
							lastFrameImg !== null ? jsx.jsxs('div', { style: styles.row, children: [
								jsx.jsx('img', { src: lastFrameImg.dataUri, alt: lastFrameImg.name, style: { width: 56, height: 56, objectFit: 'cover', borderRadius: 6 } }),
								jsx.jsx('code', { style: styles.meta, children: lastFrameImg.name }),
								jsx.jsx('button', { type: 'button', 'data-action': 'synthmedia-wb-lastframe-remove', style: styles.btnGhost, onClick: () => setLastFrameImg(null), children: t('wb.frameRemove') }),
							] }) : null,
						] }) ] : []),
						jsx.jsx('div', { style: styles.muted, children: t('wb.framesHint') }),
						frameError !== null ? jsx.jsx('div', { style: styles.note, children: frameError }) : null,
					] }) : jsx.jsx('div', { style: styles.muted, children: t('wb.framesUnsupported') }),
				] }) : null,

				available && selectedModel !== null ? jsx.jsxs('div', { style: styles.section, children: [
					jsx.jsx('span', { style: styles.desc, children: t('wb.refImages') }),
					supportsReferenceImages ? jsx.jsxs('div', { children: [
						jsx.jsx('input', {
							'data-field': 'synthmedia-wb-reference-input',
							type: 'file',
							accept: 'image/jpeg,image/png,image/webp',
							multiple: true,
							style: styles.input,
							disabled: referenceImages.length >= referenceLimit,
							onChange: onReferenceFiles,
						}),
						jsx.jsx('div', { style: styles.muted, children: t('wb.refHint', { n: String(referenceLimit) }) }),
						...referenceImages.map((img, i) => jsx.jsxs('div', { style: styles.row, children: [
							jsx.jsx('img', {
								src: img.dataUri,
								alt: img.name,
								style: { width: 56, height: 56, objectFit: 'cover', borderRadius: 6 },
							}, 'wb:ref-thumb:' + i),
							jsx.jsx('code', { style: styles.meta, children: img.name }, 'wb:ref-name:' + i),
							jsx.jsx('button', {
								type: 'button',
								'data-action': 'synthmedia-wb-ref-remove-' + i,
								style: styles.btnGhost,
								onClick: () => removeReferenceImage(i),
								children: t('wb.refRemove'),
							}, 'wb:ref-remove:' + i),
						] }, 'wb:ref:' + i)),
					] }) : jsx.jsx('div', { style: styles.muted, children: t('wb.refUnsupported') }),
					referenceError !== null ? jsx.jsx('div', { style: styles.note, children: referenceError }) : null,
				] }) : null,

				available ? jsx.jsxs('div', { style: styles.row, children: [
					jsx.jsx('button', {
						type: 'button',
						'data-action': 'synthmedia-wb-submit',
						style: styles.button,
						disabled: !canSubmit,
						onClick: () => void submit(),
						children: submitting ? t('wb.submitting') : t('wb.submit'),
					}),
					jsx.jsx('span', { style: styles.muted, children: t('wb.costNote') }),
				] }) : null,
				submitError !== null ? jsx.jsx('div', { style: styles.note, children: t('wb.submitError') + submitError }) : null,
				note !== null ? jsx.jsx('div', { style: note.ok ? styles.good : styles.note, children: note.text }) : null,

				recent.length > 0 ? jsx.jsxs('div', { style: styles.row, children: [
					jsx.jsx('span', { style: styles.desc, children: t('wb.recent') }),
					...recent.map((id) => jsx.jsx('button', {
						type: 'button',
						style: styles.btnGhost,
						onClick: () => { setJobId(id); setJob(null); setMissing(false); setPollError(null); },
						children: String(id).slice(0, 8),
					}, 'wb:recent:' + id)),
				] }) : null,

				jobId !== '' ? jsx.jsxs('div', { style: { ...styles.rowItem, flexDirection: 'column', alignItems: 'stretch' }, children: [
					jsx.jsxs('div', { style: styles.row, children: [
						jsx.jsx('span', {
							style: { fontSize: 11, padding: '1px 6px', borderRadius: 8, border: '1px solid currentColor', color: statusColor },
							children: job !== null ? String(job.status) : '…',
						}, 'wb:status'),
						jsx.jsx('code', { style: styles.meta, children: jobId }),
						jsx.jsx('button', {
							type: 'button',
							'data-action': 'synthmedia-wb-refresh',
							style: styles.btnGhost,
							onClick: () => void pollJob(),
							children: t('wb.refreshJob'),
						}),
						active && typeof execute === 'function' ? jsx.jsx('button', {
							type: 'button',
							'data-action': 'synthmedia-wb-cancel',
							style: styles.btnGhost,
							disabled: busy === 'cancel',
							onClick: () => void cancelJob(),
							children: busy === 'cancel' ? t('wb.cancelling') : t('wb.cancel'),
						}) : null,
					] }),
					active ? jsx.jsx('div', { style: { height: 4, borderRadius: 2, background: 'var(--dsh-border, #30363d)', overflow: 'hidden' }, children: [
						jsx.jsx('div', { style: { height: 4, width: Math.max(0, Math.min(100, Number(job?.progress) || 0)) + '%', background: '#3fb950' } }),
					] }, 'wb:bar') : null,
					job !== null ? jsx.jsx('div', { style: styles.meta, children: [
						t('wb.progress') + ': ' + (Number(job.progress) || 0) + '%',
						elapsed !== '' ? t('wb.elapsed') + ': ' + elapsed : '',
						typeof job.promptPreview === 'string' ? job.promptPreview : '',
					].filter(Boolean).join(' · ') }) : null,
					job !== null && (typeof job.outputDir === 'string' || artifacts.length > 0)
						? jsx.jsx('div', { style: styles.meta, children: t('wb.outputDirActual') + ': ' + (
							typeof job.outputDir === 'string' && job.outputDir !== ''
								? job.outputDir
								: String(artifacts[0].path ?? '').replace(/[\\/][^\\/]*$/, '')
						) }, 'wb:outputdir-actual')
						: null,
					job !== null && job.error && typeof job.error === 'object'
						? jsx.jsx('span', { style: styles.note, children: '[' + String(job.error.code ?? 'E') + '] ' + String(job.error.message ?? '') })
						: null,
					pollError !== null ? jsx.jsx('div', { style: styles.note, children: t('wb.pollError') + pollError }) : null,
					missing ? jsx.jsx('div', { style: styles.muted, children: t('wb.jobMissing') }) : null,
					artifacts.length > 0 ? jsx.jsx('div', { style: styles.desc, children: t('wb.artifacts') + '（' + artifacts.length + '）' }) : null,
					...artifacts.map((a, i) => {
						const abs = String((a && a.path) ?? '');
						const file = abs.split(/[\\/]/).pop() ?? abs;
						const url = artifactUrl(file);
						const isVideo = /\.(mp4|webm|mov)$/i.test(file) || (a && a.kind === 'video');
						const isImage = /\.(png|jpe?g|webp|gif)$/i.test(file) || (a && a.kind === 'image');
						return jsx.jsxs('div', { style: { ...styles.rowItem, flexDirection: 'column', alignItems: 'stretch' }, children: [
							url !== '' && isImage
								? jsx.jsx('img', { src: url + '?disposition=inline', alt: file, style: { maxWidth: '100%', borderRadius: 8 } }, 'wb:img:' + i)
								: null,
							url !== '' && isVideo
								? jsx.jsx('video', { src: url + '?disposition=inline', controls: true, style: { maxWidth: '100%', borderRadius: 8 } }, 'wb:video:' + i)
								: null,
							jsx.jsxs('div', { style: styles.row, children: [
								jsx.jsx('code', { style: styles.meta, children: file }, 'wb:file:' + i),
								url !== ''
									? jsx.jsx('a', { href: url, download: file, style: { ...styles.desc, textDecoration: 'underline' }, children: t('wb.download') }, 'wb:download:' + i)
									: null,
								url !== ''
									? jsx.jsx('a', { href: url + '?disposition=inline', target: '_blank', rel: 'noreferrer', style: { ...styles.desc, textDecoration: 'underline' }, children: t('wb.open') }, 'wb:open:' + i)
									: null,
							] }),
						] }, 'wb:artifact:' + i);
					}),
					artifacts.length > 0 && artifactBase === '' ? jsx.jsx('div', { style: styles.grey, children: t('wb.noArtifactRoute') }) : null,
				] }, 'wb:job') : null,
			] });
		}
		//#endregion

		//#region sub-task panel (sidebar tab + conversation-view degradation)
		// The「生成任务」surface: reads /synthmedia jobs (sub-task records with
		// owner attribution), renders per-job cards (status, backend/model,
		// progress bar, elapsed, error, artifacts) and an artifact popup menu
		// (download / copy relative / copy absolute / reveal / sidebar preview).
		// Used in two places: the better-sidebar tab (polls ONLY while visible,
		// preview through TabComponentProps.onOpenFile) and the conversation
		// 媒体服务 view (the degradation entry when better-sidebar is absent).
		function fmtElapsed(ms) {
			if (!Number.isFinite(ms) || ms < 0) return '';
			const s = Math.floor(ms / 1000);
			if (s < 60) return s + 's';
			const m = Math.floor(s / 60);
			if (m < 60) return m + 'm' + (s % 60) + 's';
			return Math.floor(m / 60) + 'h' + (m % 60) + 'm';
		}
		/** Relative path against the session cwd (scope.cwd); passthrough otherwise. */
		function relPath(abs, cwd) {
			const a = String(abs ?? '');
			const c = String(cwd ?? '').replace(/[\\/]+$/, '');
			if (c !== '' && (a.startsWith(c + '/') || a.startsWith(c + '\\'))) return a.slice(c.length + 1);
			return a;
		}
		/** Clipboard write with a textarea/execCommand fallback; never throws. */
		/** Reject a transport call that never settles, so the panel never hangs. */
		function withTimeout(value, ms) {
			return new Promise((resolve, reject) => {
				const timer = setTimeout(() => reject(new Error('timeout')), ms);
				Promise.resolve(value).then(
					(v) => { clearTimeout(timer); resolve(v); },
					(e) => { clearTimeout(timer); reject(e); },
				);
			});
		}

		async function copyToClipboard(text) {
			try {
				if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
					await navigator.clipboard.writeText(text);
					return true;
				}
			} catch { /* fall through to the legacy path */ }
			try {
				const ta = document.createElement('textarea');
				ta.value = text;
				ta.style.position = 'fixed';
				ta.style.opacity = '0';
				document.body.appendChild(ta);
				ta.select();
				const ok = document.execCommand('copy');
				document.body.removeChild(ta);
				return ok;
			} catch { return false; }
		}

		const JOB_STATUS_COLOR = {
			running: '#d29922', queued: '#d29922',
			succeeded: '#3fb950', failed: '#f85149', timeout: '#f85149', cancelled: '#8b949e',
		};

		/**
		 * Shared jobs panel. `visible === false` stops ALL polling (the sidebar
		 * contract); `visible === true | undefined` polls every `pollMs` (2s tab,
		 * 3s conversation view). `onOpenFile` (the sidebar's editor opener) enables
		 * the preview action; without it the action degrades to copy-path + notice.
		 */
		function JobsPanel(props) {
		/**
		 * Text fallback parser for the jobs list. The session command transport
		 * (`remote.commands.execute`) carries only `{kind, text}` — its result
		 * schema has NO `json` field — so when the panel degrades from the
		 * token endpoint to the command transport, `result.json` is always
		 * absent and the old code rendered an EMPTY list even though the
		 * server had found jobs. Parse the command's text output back into job
		 * objects instead; the text lists exactly the session-tree scope the
		 * server filtered (own jobs + spawned agents, completed included).
		 */
		function parseTextJobs(text) {
			if (typeof text !== 'string') return null;
			const trimmed = text.trim();
			if (trimmed === '') return null;
			if (trimmed.indexOf('当前没有生成任务') !== -1 || trimmed.indexOf('No generation jobs') !== -1) return [];
			const jobs = [];
			for (const line of trimmed.split('\n')) {
				const m = line.match(/^- ([0-9a-f][0-9a-f-]{7,}) \[([a-zA-Z_]+)\] (\d+)% ([^/\s]+)\/([^\s(]+) \(([a-z]+)\)(.*)$/);
				if (!m) continue;
				const job = { id: m[1], status: m[2], progress: Number(m[3]) || 0, backend: m[4], model: m[5], modality: m[6], artifacts: [] };
				const rest = m[7] || '';
				const owner = rest.match(/owner=([^\s]+)/);
				if (owner && owner[1] !== '—' && owner[1] !== '-') job.owner = owner[1];
				const arts = rest.match(/artifacts=([\s\S]+?)(?= error=\[|$)/);
				if (arts) {
					const paths = arts[1].trim();
					if (paths !== '') job.artifacts = paths.split(', ').filter(Boolean).map((p) => ({ path: p }));
				}
				const err = rest.match(/error=\[([A-Z_]+)\]/);
				if (err) job.error = { code: err[1], message: '' };
				jobs.push(job);
			}
			return jobs.length > 0 ? jobs : null;
		}
		/** Prefer the structured JSON payload; fall back to parsing the text output. */
		function payloadFromCommandResult(result) {
			if (result && result.json && Array.isArray(result.json.jobs)) return result.json;
			const parsed = parseTextJobs(result && typeof result.text === 'string' ? result.text : undefined);
			return parsed !== null ? { jobs: parsed } : { jobs: [] };
		}

			const { execute, jobsEndpoint, t, sessionId, cwd, visible, onOpenFile, pollMs } = props;
			const [jobs, setJobs] = react.useState(null);
			const [downloadBase, setDownloadBase] = react.useState('');
			/** Download base for artifact links: server value, else the GUI origin. */
			const effectiveDownloadBase = () => {
				if (typeof downloadBase === 'string' && downloadBase !== '') return downloadBase;
				try {
					if (typeof window !== 'undefined' && window.location && /^https?:$/.test(window.location.protocol)) {
						return window.location.origin + '/synthmedia/api/artifact';
					}
				} catch { /* degraded host */ }
				return '';
			};
			const [err, setErr] = react.useState(null);
			const [note, setNote] = react.useState(null);
			const [menu, setMenu] = react.useState(null);
			const [busyId, setBusyId] = react.useState(null);

			const run = react.useCallback(async (line) => {
				if (typeof execute !== 'function') throw new Error('no command transport');
				const outcome = await execute(sessionId, line);
				if (outcome && outcome.ok === false) throw new Error(outcome.error && outcome.error.message ? outcome.error.message : 'transport error');
				const result = outcome && outcome.value ? outcome.value.result : outcome;
				if (result && result.kind === 'error') throw new Error(result.text ?? 'command error');
				return result ?? null;
			}, [execute, sessionId]);

			// A host restart mints a NEW page token, so a page that stays open keeps
			// a stale one and the endpoint answers 403. That must degrade to the
			// command transport for this mount instead of freezing the panel on an
			// error until the user reloads.
			const [tokenStale, setTokenStale] = react.useState(false);
			// History is never pruned: the panel pages through it (50 → 200).
			const [pageSize, setPageSize] = react.useState(50);
			// A host older than this page has no token endpoint at all (404), and a
			// restarted host rotates the token (403). Both must degrade to the
			// command transport once instead of leaving an error on screen; the
			// `--limit` flag is only sent when the user actually pages the history,
			// so a plain list keeps working against an older host.
			const jobsCommand = () => (pageSize > 50
				? '/synthmedia jobs --limit ' + pageSize
				: '/synthmedia jobs');
			const canFetch = !tokenStale && typeof jobsEndpoint === 'string' && jobsEndpoint !== ''
				&& typeof sessionId === 'string' && sessionId !== '' && typeof fetch === 'function';
			const load = react.useCallback(async () => {
				if (!canFetch && typeof execute !== 'function') return; // rendered as a transport note
				try {
					let payload;
					if (canFetch) {
						const res = await withTimeout(fetch(
							jobsEndpoint + '&session=' + encodeURIComponent(sessionId) + '&limit=' + pageSize,
							{ cache: 'no-store' },
						), 12000);
						if ((!res || !res.ok) && typeof execute === 'function') {
							// Token rotated by a host restart: fall back for this mount.
							setTokenStale(true);
							const result = await withTimeout(run(jobsCommand()), 12000);
							payload = payloadFromCommandResult(result);
						} else {
							if (!res || !res.ok) throw new Error('http ' + (res ? res.status : '?'));
							payload = await res.json();
						}
					} else {
						const result = await withTimeout(run(jobsCommand()), 12000);
						payload = payloadFromCommandResult(result);
					}
					setErr(null);
					if (payload) {
						// The command-transport fallback has no downloadBase in its
						// payload; derive it from the GUI origin — the artifact
						// route lives on the same webserver (job-UUID fenced).
						if (typeof payload.downloadBase !== 'string' || payload.downloadBase === '') {
							try {
								if (typeof window !== 'undefined' && window.location && /^https?:$/.test(window.location.protocol)) {
									payload.downloadBase = window.location.origin + '/synthmedia/api/artifact';
								}
							} catch { /* degraded host keeps download hidden */ }
						}
						setJobs(Array.isArray(payload.jobs) ? payload.jobs : []);
						setDownloadBase(typeof payload.downloadBase === 'string' ? payload.downloadBase : '');
					}
				} catch (e) {
					setErr(e && e.message === 'timeout' ? t('jobs.timeout') : String((e && e.message) ?? e));
				}
			}, [run, execute, t, canFetch, jobsEndpoint, sessionId, pageSize]);

			// Initial load once per mount. A TIMER is ONLY allowed on the token
			// endpoint: the host command service appends command/run +
			// command/done to the session log on every execution, so polling
			// `/synthmedia jobs` on an interval printed a duplicate line into the
			// conversation every tick (and grew the log without bound). The
			// command fallback therefore loads on demand only: mount, tab
			// re-shown, and the explicit refresh button.
			react.useEffect(() => { if (canFetch || typeof execute === 'function') void load(); }, [execute, canFetch, load]);
			react.useEffect(() => {
				if (!canFetch || visible === false) return undefined;
				const ms = typeof pollMs === 'number' && pollMs >= 1000 ? pollMs : 2000;
				const timer = setInterval(() => { void load(); }, ms);
				return () => clearInterval(timer);
			}, [canFetch, visible, pollMs, load]);
			// Re-entering the tab refreshes once (no per-tick command traffic).
			const wasVisible = react.useRef(visible !== false);
			react.useEffect(() => {
				const nowVisible = visible !== false;
				if (nowVisible && wasVisible.current === false) void load();
				wasVisible.current = nowVisible;
			}, [visible, load]);

			const doCopy = async (text) => {
				const ok = await copyToClipboard(text);
				setNote(ok ? { ok: true, text: t('jobs.copied') + ' ' + text } : { ok: false, text: t('jobs.copyFailed') + text });
			};
			const doPreview = (abs) => {
				if (typeof onOpenFile === 'function') { onOpenFile(abs); return; }
				// Fallback when the sidebar preview face is absent (e.g. the
				// conversation 媒体服务 tab): open the artifact through the
				// same-origin download route — the browser plays mp4 natively.
				const dl = effectiveDownloadBase();
				if (dl !== '') {
					const hit = (Array.isArray(jobs) ? jobs : []).find((j) => Array.isArray(j.artifacts) && j.artifacts.some((a) => String(a.path ?? '') === abs));
					if (hit) {
						const file = abs.split(/[\\/]/).pop() ?? '';
						try { window.open(dl + '/' + hit.id + '/' + encodeURIComponent(file) + '?disposition=inline', '_blank'); return; }
						catch { /* popup blocked: fall through to copy */ }
					}
				}
				void doCopy(abs).then(() => setNote({ ok: false, text: t('jobs.noPreview') }));
			};
			const doReveal = async (jobId) => {
				try { await run('/synthmedia reveal ' + jobId); setNote({ ok: true, text: t('jobs.revealed') }); }
				catch (e) { setNote({ ok: false, text: String(e.message ?? e) }); }
				void load();
			};
			const doCancel = async (jobId) => {
				setBusyId(jobId);
				try { await run('/synthmedia cancel ' + jobId); setNote({ ok: true, text: t('jobs.cancelled') }); }
				catch (e) { setNote({ ok: false, text: String(e.message ?? e) }); }
				setBusyId(null);
				void load();
			};
			const openMenu = (e, jobId, file, abs) => {
				e.preventDefault();
				e.stopPropagation();
				setMenu({ jobId, file, abs, x: e.clientX ?? 0, y: e.clientY ?? 0 });
			};

			const menuItem = (key, label, onClick) => jsx.jsx('button', {
				type: 'button', style: { ...styles.button, display: 'block', width: '100%', textAlign: 'left', border: 'none' },
				onClick: () => { setMenu(null); onClick(); },
				children: label,
			}, key);

			const menuNode = menu === null ? null : jsx.jsxs('div', {
				style: { position: 'fixed', inset: 0, zIndex: 1000 },
				onClick: () => setMenu(null),
				onContextMenu: (e) => { e.preventDefault(); setMenu(null); },
				children: [
					jsx.jsxs('div', {
						style: { position: 'fixed', left: Math.max(4, Math.min(menu.x, 240)), top: menu.y, zIndex: 1001, background: 'var(--dsh-bg, #161b22)', borderRadius: 8, border: '1px solid var(--dsh-border, #30363d)', padding: 4, display: 'flex', flexDirection: 'column', gap: 2, minWidth: 180 },
						onClick: (e) => e.stopPropagation(),
						children: [
							downloadBase !== ''
								? jsx.jsx('a', {
									href: downloadBase + '/' + menu.jobId + '/' + encodeURIComponent(menu.file),
									download: menu.file,
									style: { ...styles.button, display: 'block', textAlign: 'left', border: 'none', textDecoration: 'none', color: 'inherit' },
									onClick: () => setMenu(null),
									children: t('jobs.menu.download'),
								}, 'menu:download')
								: null,
							menuItem('menu:copyRel', t('jobs.menu.copyRel'), () => void doCopy(relPath(menu.abs, cwd))),
							menuItem('menu:copyAbs', t('jobs.menu.copyAbs'), () => void doCopy(menu.abs)),
							menuItem('menu:reveal', t('jobs.menu.reveal'), () => void doReveal(menu.jobId)),
							menuItem('menu:preview', t('jobs.menu.preview'), () => doPreview(menu.abs)),
						],
					}, 'menu:box'),
				],
			}, 'menu:overlay');

			const jobCard = (job, i) => {
				const id = String(job.id ?? '');
				const running = job.status === 'running' || job.status === 'queued';
				const artifacts = Array.isArray(job.artifacts) ? job.artifacts : [];
				const created = Date.parse(job.createdAt ?? '');
				const finished = job.finishedAt ? Date.parse(job.finishedAt) : Number.NaN;
				const elapsed = Number.isFinite(created)
					? fmtElapsed((Number.isFinite(finished) ? finished : Date.now()) - created)
					: '';
				return jsx.jsxs('div', { style: { ...styles.rowItem, flexDirection: 'column', alignItems: 'stretch' }, children: [
					jsx.jsxs('div', { style: styles.row, children: [
						jsx.jsx('span', {
							style: { fontSize: 11, padding: '1px 6px', borderRadius: 8, border: '1px solid currentColor', color: JOB_STATUS_COLOR[job.status] ?? '#8b949e' },
							children: String(job.status),
						}, 'st:' + id),
						jsx.jsx('code', { style: styles.meta, children: String(job.backend ?? '') + '/' + String(job.model ?? '') + ' (' + String(job.modality ?? '') + ')' }),
						running && typeof execute === 'function'
							? jsx.jsx('button', { type: 'button', style: styles.button, disabled: busyId === id, onClick: () => void doCancel(id), children: busyId === id ? t('jobs.cancelling') : t('jobs.cancel') }, 'cancel:' + id)
							: null,
					] }),
					running ? jsx.jsx('div', { style: { height: 4, borderRadius: 2, background: 'var(--dsh-border, #30363d)', overflow: 'hidden' }, children: [
						jsx.jsx('div', { style: { height: 4, width: Math.max(0, Math.min(100, Number(job.progress) || 0)) + '%', background: '#3fb950' } }),
					] }, 'bar:' + id) : null,
					jsx.jsx('div', { style: styles.meta, children: [
						'progress: ' + (Number(job.progress) || 0) + '%',
						elapsed !== '' ? t('jobs.elapsed') + ': ' + elapsed : '',
						typeof job.owner === 'string' && job.owner !== '' ? 'owner: ' + job.owner : '',
						typeof job.promptPreview === 'string' ? job.promptPreview : '',
					].filter(Boolean).join(' · ') }),
					job.error && typeof job.error === 'object'
						? jsx.jsx('span', { style: styles.note, children: '[' + String(job.error.code ?? 'E') + '] ' + String(job.error.message ?? '') })
						: null,
					artifacts.length > 0 ? jsx.jsx('div', { style: styles.desc, children: t('jobs.artifacts') + '（' + artifacts.length + '）' }) : null,
					...artifacts.map((a, ai) => {
						const abs = String(a.path ?? '');
						const file = abs.split(/[\\/]/).pop() ?? abs;
						return jsx.jsxs('div', {
							style: styles.row,
							onContextMenu: (e) => openMenu(e, id, file, abs),
							children: [
								jsx.jsx('a', {
									style: { ...styles.desc, cursor: 'pointer', textDecoration: 'underline' },
									title: abs,
									onClick: (e) => { e.preventDefault(); doPreview(abs); },
									children: file,
								}, 'file:' + id + ':' + ai),
								jsx.jsx('span', { style: styles.meta, children: String(a.kind ?? '') + (a.bytes !== undefined ? ' · ' + Math.round(Number(a.bytes) / 1024) + ' KiB' : '') }, 'kind:' + id + ':' + ai),
								jsx.jsx('button', { type: 'button', style: styles.button, onClick: (e) => openMenu(e, id, file, abs), children: '⋯' }, 'menuBtn:' + id + ':' + ai),
							],
						}, 'art:' + id + ':' + ai);
					}),
				] }, 'job:' + id + ':' + String(i));
			};

			const list = Array.isArray(jobs) ? jobs : [];
			return jsx.jsxs('div', { 'data-panel': 'synthmedia-jobs', style: styles.card, children: [
				jsx.jsxs('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }, children: [
					jsx.jsx('div', { style: styles.title, children: t('jobs.title') }),
					jsx.jsx('button', {
						type: 'button',
						'data-action': 'synthmedia-jobs-refresh',
						style: styles.btnGhost,
						disabled: busyId !== null,
						onClick: () => void load(),
						children: t('jobs.refresh'),
					}),
				] }),
				!(canFetch || typeof execute === 'function')
					? jsx.jsx('div', { style: styles.note, children: t('jobs.noTransport') })
					: err !== null ? jsx.jsx('div', { style: styles.note, children: t('jobs.error') + err }) : null,
				(canFetch || typeof execute === 'function') && list.length === 0 && err === null
					? jsx.jsx('div', { style: styles.muted, children: jobs === null ? t('view.loading') : t('jobs.empty') })
					: ((canFetch || typeof execute === 'function') ? jsx.jsx('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 }, children: list.map(jobCard) }) : null),
				note !== null ? jsx.jsx('div', { style: note.ok ? styles.good : styles.note, children: note.text }) : null,
				downloadBase === '' && list.length > 0 ? jsx.jsx('div', { style: styles.grey, children: t('jobs.noDownload') }) : null,
				list.length >= pageSize && pageSize < 200
					? jsx.jsx('button', {
						type: 'button',
						'data-action': 'synthmedia-jobs-more',
						style: styles.btnGhost,
						onClick: () => setPageSize(Math.min(200, pageSize * 2)),
						children: t('jobs.more'),
					})
					: null,
				menuNode,
			] });
		}

		/**
		 * better-sidebar tab component (TabComponentProps shape): per-session job
		 * list; polls only while the tab is visible; artifact clicks preview in
		 * the sidebar editor through onOpenFile.
		 */
		function SynthmediaJobsTab(props) {
			const { ctx, scope, visible, onOpenFile, jobsEndpoint } = props;
			// The tab is rendered inside better-sidebar's context; locale is
			// present there, but a degraded host must never blank the tab.
			let t;
			try { t = ctx.locale.bind(NS); } catch { t = (key) => NS + ':' + key; }
			const sessionId = scope && scope.sessionId;
			const cwd = scope && typeof scope.cwd === 'string' ? scope.cwd : '';
			let execute = typeof props.execute === 'function' ? props.execute : undefined;
			if (execute === undefined) {
				try {
					if (ctx.remote && ctx.remote.commands && typeof ctx.remote.commands.execute === 'function') {
						execute = (sid, line) => ctx.remote.commands.execute(sid, line, []);
					}
				} catch { execute = undefined; }
			}
			// The sidebar hands the tab body a flex column host
			// (height:100%, min-height:0). The body must therefore be the flex
			// item that GROWS and SCROLLS (min-height:0 is what lets it shrink
			// below its content) — a content-height div makes the host's whole
			// pane overflow, which is what left the sidebar unscrollable.
			return jsx.jsx('div', {
				'data-panel-host': 'synthmedia-jobs',
				style: {
					flex: '1 1 auto', minHeight: 0, height: '100%', overflowY: 'auto', overflowX: 'hidden',
					boxSizing: 'border-box', padding: 12,
				},
				children: jsx.jsx(JobsPanel, { execute, jobsEndpoint, t, sessionId, cwd, visible: visible !== false, onOpenFile, pollMs: 2000 }),
			});
		}
		//#endregion

		// Settings-channel namespace = the PROFILE ENTRY id (the host settings
		// service keys forms by `entry.options.id`, and the Plugins page's
		// ItemDetail derives its form via formFor(item.id) matching the served
		// namespace). Our bundle patch declares `- id: synthmedia`, so every
		// binding below must use 'synthmedia' — NOT the package manifest name.
		// Same convention dsh-cybernetics ships (its entry id IS 'dsh-cybernetics').
		const SETTINGS_ENTRY_ID = 'synthmedia';
		// v1.0.1 boot-gate fix: the client runner enforces an inject-declared
		// access guard — every namespace apply reads (slots / locale /
		// configForms / remote.*) MUST be declared here, or the read is refused
		// and the entry fiber never reaches active (the shell boot gate then
		// fails the whole page with "web boot: N entries did not activate").
		// Same convention dsh-cybernetics ships. All reads stay runtime-guarded
		// so an absent namespace degrades the feature, never the activation;
		// apply itself stays fully synchronous (zero awaits on the activation
		// path), so the module activates immediately.
		const inject = ['slots', 'locale', 'configForms', 'remote', 'remote.settings', 'remote.commands'];

		function apply(ctx) {
			ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-synthmedia: dictionaries');

			// DSH native 「新页签」guide layout shim. The native tab body is
			// `overflow:hidden` and the guide is `min-height:100%` with
			// `justify-content:center`; once registered tab types are taller than
			// the pane, the list overflows BOTH ends (top entries clipped) and
			// there is no scroll container — so entries become unreachable. Every
			// plugin that registers a tab adds a row (ours included), so this is
			// the minimum fix that keeps the + menu usable; the real fix belongs
			// upstream (guide body should scroll from flex-start).
			//
			// `justify-content: safe center` is the textbook "center when it fits,
			// start when it overflows" answer, but Chromium parses it and still
			// behaves unsafely in flexbox (probed: CSS.supports() returns true, yet
			// the rendered list stays top-clipped), so this pins flex-start; the
			// visual cost is that a short list is top-aligned instead of centered.
			// Scoped to the native tab body + guide class suffixes, idempotent
			// across re-activations, and removed with the fiber.
			try {
				const GUIDE_SHIM_ID = 'dsh-synthmedia:guide-scroll';
				const existing = document.querySelector('style[data-dsh-synthmedia="guide-scroll"]');
				if (existing === null) {
					const guideStyle = document.createElement('style');
					guideStyle.setAttribute('data-dsh-synthmedia', 'guide-scroll');
					guideStyle.textContent = '[class*="_tabBody"] [class*="_guide"]{justify-content:flex-start !important;overflow-y:auto !important;max-height:100% !important}';
					document.head.appendChild(guideStyle);
					ctx.effect(() => () => { try { guideStyle.remove(); } catch { /* detached */ } }, GUIDE_SHIM_ID);
				}
			} catch { /* no DOM (tests/headless host): nothing to shim */ }
			const t = ctx.locale.bind(NS);

			let settingsForm;
			try { settingsForm = ctx.configForms.get(SETTINGS_ENTRY_ID); } catch { settingsForm = undefined; }
			let settingsDirectMutate;
			try {
				if (ctx.remote && ctx.remote.settings && typeof ctx.remote.settings.mutate === 'function') {
					settingsDirectMutate = (ops, expectedRevision) => ctx.remote.settings.mutate(SETTINGS_ENTRY_ID, ops, expectedRevision);
				}
			} catch { settingsDirectMutate = undefined; }
			const settingsInject = () => ({ form: settingsForm, directMutate: settingsDirectMutate });

			// Plugins-page settings card — the same three seats cybernetics uses.
			// plugins.item id MUST equal SETTINGS_ENTRY_ID: the host ItemCard
			// folds the row from this slot and ItemDetail opens view "page" for
			// item.id, computing its ConfigPageForm only when the served settings
			// namespaces contain item.id.
			try {
				ctx.effect(() => ctx.slots.inject('plugins.item', () => ctx.slots.register({
				name: 'plugins.item',
				id: SETTINGS_ENTRY_ID,
				order: 80,
				label: () => t('settings.cardLabel'),
				locale: NS,
				inject: settingsInject,
			}, SettingsCard)), 'dsh-synthmedia: plugins-page settings card');
			} catch { /* absent slots namespace degrades the card, never the activation */ }
			for (const bundleKey of ['dsh-synthmedia']) {
				try {
					ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
					name: 'plugins.row.config',
					key: bundleKey + '#' + SETTINGS_ENTRY_ID,
					locale: NS,
					inject: settingsInject,
				}, SettingsCard));
				ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
					name: 'plugins.bundle.config',
					key: bundleKey,
					locale: NS,
					inject: settingsInject,
				}, SettingsCard));
				} catch { /* absent slots namespace degrades the card, never the activation */ }
			}

			// Conversation tab: live data via the /synthmedia command transport.
			// Token-gated JSON endpoints. The host injects a per-activation random
			// token into this page; polling a plain GET carries no session events
			// (the command service appends command/run + command/done on EVERY
			// execute, which spammed the conversation). Absent token (no webServer /
			// static worker / older host) ⇒ empty endpoints and the views degrade to
			// a notice instead of a blank pane.
			let jobsToken = '';
			try {
				if (typeof window !== 'undefined' && typeof window.__SYNTHMEDIA_JOBS_TOKEN__ === 'string') jobsToken = window.__SYNTHMEDIA_JOBS_TOKEN__;
			} catch { jobsToken = ''; }
			const jobsEndpoint = jobsToken === '' ? '' : '/synthmedia/api/jobs?token=' + encodeURIComponent(jobsToken);
			const workbenchEndpoint = jobsToken === '' ? '' : '/synthmedia/api/workbench?token=' + encodeURIComponent(jobsToken);
			const generateEndpoint = jobsToken === '' ? '' : '/synthmedia/api/generate?token=' + encodeURIComponent(jobsToken);
			const cleanupEndpoint = jobsToken === '' ? '' : '/synthmedia/api/cleanup?token=' + encodeURIComponent(jobsToken);

			try {
			ctx.slots.inject('conversation.view', () => ctx.slots.register({
				name: 'conversation.view',
				id: 'synthmedia',
				order: 18,
				locale: NS,
				label: () => t('view.tab'),
				inject: (sessionId) => {
					let execute;
					try {
						if (ctx.remote && ctx.remote.commands && typeof ctx.remote.commands.execute === 'function') {
							execute = (sid, line) => ctx.remote.commands.execute(sid, line, []);
						}
					} catch { execute = undefined; }
					// jobsEndpoint MUST come from props: the view used to read a free
					// variable that only exists inside apply() (ReferenceError at render).
					return { sessionId, execute, jobsEndpoint };
				},
			}, MediaView));
			} catch { /* absent slots namespace degrades the tab, never the activation */ }

			// 「工作台」conversation tab: direct prompt → job submit (no agent turn).
			// Same token gate as the jobs read; the job is owned by THIS session, so
			// it appears in the session's JobsPanel and in /synthmedia jobs.
			try {
			ctx.slots.inject('conversation.view', () => ctx.slots.register({
				name: 'conversation.view',
				id: 'synthmedia-workbench',
				order: 19,
				locale: NS,
				label: () => t('wb.tab'),
				inject: (sessionId) => {
					let execute;
					try {
						if (ctx.remote && ctx.remote.commands && typeof ctx.remote.commands.execute === 'function') {
							execute = (sid, line) => ctx.remote.commands.execute(sid, line, []);
						}
					} catch { execute = undefined; }
					return { sessionId, execute, jobsEndpoint, workbenchEndpoint, generateEndpoint, cleanupEndpoint };
				},
			}, WorkbenchView));
			} catch { /* absent slots namespace degrades the tab, never the activation */ }

			// --- better-sidebar tab (optional service, NEVER in the top-level inject)
			// betterSidebar is read through ctx.get / ctx.inject so an installation
			// without dsh-better-sidebar keeps every other feature (settings cards,
			// conversation view) fully working; only the sidebar tab is absent, and
			// the conversation 媒体服务 view above is the degradation entry.
			const SIDEBAR_TAB_ID = 'synthmedia:jobs';
			// The tab is rendered inside better-sidebar's fiber, whose client
			// inject list has no remote.commands namespace — reading
			// props.ctx.remote.commands there yields undefined and the panel
			// would sit on「加载中…」forever. Capture OUR transport and hand it
			// to the component instead.
			let commandTransport;
			try {
				if (ctx.remote && ctx.remote.commands && typeof ctx.remote.commands.execute === 'function') {
					commandTransport = (sid, line) => ctx.remote.commands.execute(sid, line, []);
				}
			} catch { commandTransport = undefined; }
			let sidebarRegistered = false;
			const tryRegisterSidebarTab = () => {
				if (sidebarRegistered) return true;
				let svc;
				try { svc = typeof ctx.get === 'function' ? ctx.get('betterSidebar') : undefined; } catch { svc = undefined; }
				if (!svc || typeof svc.registerTab !== 'function') return false;
				let dispose;
				try {
					dispose = svc.registerTab({
						id: SIDEBAR_TAB_ID,
						title: () => t('jobs.title'),
						description: () => t('tab.description'),
						order: 60,
						single: true,
						component: (props) => SynthmediaJobsTab(Object.assign({}, props, { jobsEndpoint },
							commandTransport !== undefined ? { execute: commandTransport } : {})),
					});
					sidebarRegistered = true;
				} catch { return false; }
				// Tie the registration to this fiber: better-sidebar returns a
				// disposer and refuses a duplicate id after HMR re-activation, so
				// without ctx.effect a reload would silently lose the tab.
				if (typeof dispose === 'function') {
					try { ctx.effect(() => dispose, 'dsh-synthmedia: better-sidebar tab'); } catch { /* keep the live registration */ }
				}
				return true;
			};
			if (!tryRegisterSidebarTab()) {
				if (typeof ctx.inject === 'function') {
					try { ctx.inject(['betterSidebar'], () => { tryRegisterSidebarTab(); }); } catch { /* degrade */ }
				}
				// Late-loading fallback for hosts without cordis inject on the client
				// context: a few delayed retries, then give up silently.
				let retries = 0;
				const timer = setInterval(() => {
					if (sidebarRegistered || retries >= 5) { clearInterval(timer); return; }
					retries += 1;
					tryRegisterSidebarTab();
				}, 2000);
				if (typeof timer === 'object' && timer !== null && typeof timer.unref === 'function') timer.unref();
				// Never let the retry loop outlive this fiber.
				try { ctx.effect(() => () => clearInterval(timer), 'dsh-synthmedia: sidebar retries'); } catch { /* no effect seam */ }
			}
		}

		module.exports = { name: 'dsh-synthmedia', inject, apply };
		return module.exports;
	},
});
