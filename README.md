# AgentLink 4.5.4

**简体中文** · [English](README.en.md)

> [!WARNING]
> **下载前请读 [使用限制与风险](DOWNLOAD-NOTICE.md) 和 [许可全文](LICENSE)。仅限个人非商业使用，禁止一切与 Anthropic 相关的使用。**  
> 包括 Claude、Claude Code、第三方转接、训练及评测。识别到受限路径时拒绝操作或拒收结果，不会删除文件。**可能误判或漏判。权利人及贡献者在法律允许的范围内不对由此产生的损失承担责任。**  
> **Before downloading, read the [notice](DOWNLOAD-NOTICE.md) and [license](LICENSE). Personal non-commercial use only. All Anthropic-related use is prohibited**, including Claude, Claude Code, third-party relays, training and evaluation. AgentLink refuses detected uses without deleting files. False positives and missed detections are possible. The rights holders and contributors disclaim liability for resulting losses to the extent permitted by law.
>
> **[NoClaude Code 维护者政策](NOCLAUDE.md)**　禁止直接或间接使用 Claude Code 读取、索引或分析 AgentLink 的代码和文档。禁止将这些材料作为上下文提供给 Claude Code。见[贡献与审阅指南](CONTRIBUTING.md)。

在 Codex 里点名反重力（Google Antigravity）或 DeepSeek Harness，让它们在自己的会话里参与协作。开启候选交付后，反重力还可以独立编写代码、补丁、测试和文档。Codex 负责分工、验收和整合。每个项目按真实目录匹配，每条来源聊天独立配对。

**Windows 本地试用版和 [macOS 预览版](#macos) 共用一个安装包。** 商业、组织使用和再分发需另行取得书面授权。一般商用授权不解除 Anthropic 禁令。软件包只含通用源码、说明和离线示例。每个人使用自己的账号和额度。

**4.5.4 更新**　桌面能查到额度、AgentLink 却超时时，可以[单独设置本机查额代理](#codex-proxy)，默认关闭。新增初始化、用量接口和网络错误提示。[NoClaude Code](NOCLAUDE.md) 继续约束只读访问、自动索引和第三方转交。可[从 4.5.3、4.5.2、4.5.1、4.5.0 或 4.4.1 升级](#update)。另见[独立查证](#independent-review)、[复核期限](#review-time)和[额度排障示例](#google-quota)。

| 功能 | 反重力 | DeepSeek Harness |
| --- | --- | --- |
| 文字讨论、同一会话追问 | 支持 | 支持 |
| 按目录和来源聊天配对 | 项目下的专属会话 | 工作区下的专属会话 |
| 由 Codex 自主委派 | 可显式开启，默认关 | 仅按用户要求联系 |
| 按项目授权、自选原件与复核 | 默认关，须另行批准 | 不提供 |
| 独立交付候选稿 | 需要自主协作和候选交付两个开关，默认关 | 不提供 |
| 代跑已经审核的 Node 离线单测 | 支持指定入口和依赖 | 不提供 |
| 额度提醒 | 与 Codex 分别检查 | 当前无可靠剩余量读数 |
| 客户端关闭时的静默调用 | 限已有 CLI 配对的手动文字讨论 | 可单次使用无窗口 SDK 进程 |
| 开着桌面时的会话显示 | 桌面会话和 CLI 会话的入口可能不同 | 建议启用可移除的桌面插件 |

自主分工和两个静默唤醒开关彼此独立，初始全关。只有在当前任务明确需要时才联系对方。首次创建项目、工作区或专属聊天，迁移或改绑前都要先问本人。

### 开始前确认实际模型

4.5.4 延续对 Claude 系列模型别名、第三方上游服务和回退模型的检查，并识别 macOS 上明确的相关应用路径。其他模型可按原有接入条件使用。聊天正文里提到 Claude、电脑上另装了相关应用或模型列表里出现该选项，都不会单独触发拦截。当前进程继承的宿主和路由环境变量可能触发判断，请核实自己的活动配置。

从 Releases 下载 `AgentLink-4.5.4.zip` 和 `AgentLink-4.5.4.zip.sha256` 到同一目录。Windows 用 `Get-FileHash -LiteralPath .\AgentLink-4.5.4.zip -Algorithm SHA256` 核对下载页摘要。macOS 用 `shasum -a 256 -c AgentLink-4.5.4.zip.sha256`，确认 ZIP 显示 `OK`。GitHub 自动生成的源码归档摘要不同。

请使用同一版本的完整文件。安装器和已装组件加载 `use-policy.cjs` 时会核对文件内容。文件缺失、被替换或版本不匹配会返回 `policy-integrity`。请暂停操作，保留项目、配对和配置，核对发行包。下载新版不会自动更新已装的客户端、收发组件或插件。`status.version` 只表示当前客户端版本。安装器只面向全新安装，请勿混装或覆盖旧目录。

这项本地检查可以发现单独变动的规则文件。它不提供远程控制，也无法约束重写整个客户端的人。为实施受限用途而修改程序或规避检查依然违反本版许可第三条。请勿把未经核验的副本当作官方发行包。

请先检查宿主、所选模型、转接服务和回退模型。限制涵盖 Anthropic 及其关联方、代办、全部相关产品、经第三方间接调用和相关训练评测。公开仓库保留平台条款要求的站内查看和派生等权利。许可 1.1 随本版发布，不追溯更改旧版已授予的权利。

AgentLink 在本地检查明确的宿主与路由标识，例如 Claude Code 的启动标志、模型名及服务端点。它也会检查可用的来源和目标会话元数据、CLI 初始化信息及 Harness 所选模型。仅在正文提及某个产品不会触发识别。许可检查不会上传检测数据，也不会为识别模型而读取密钥内容。

反重力新会话、自动选模和部分转接可能不预先提供真实模型。程序可能放行未识别的路由。请先核实实际服务方，无法排除 Claude Code 参与时，停用该流程。若交题后才发现受限标识，拒收结果也无法撤回已经发出的内容或额度。出现 `anthropic-restricted` 请先停止派发，核对当前宿主和服务方，不要重发。误判时保留原配对和文件，确认符合许可后可继续使用。即使命中限制，你仍可取消任务、关闭自动分工、候选交付和静默唤醒，或停用桌面插件。

<a id="update"></a>
## 已安装 4.5.3、4.5.2、4.5.1、4.5.0 或 4.4.1 的用户如何更新

仅适用于使用官方 ZIP 安装、脚本未修改的 **4.5.3、4.5.2、4.5.1、4.5.0 或 4.4.1 公开版**。首次使用请跳到下方安装步骤。Windows 和 macOS 预览版用相同命令，需 Node.js 24。保留原解压目录、原有工具和 Codex 安装，把已校验的新版 ZIP 解压到另一个固定目录。

1. 先完成任务、取件和验收。更新期间暂停派单。若用反重力，请先在「自动化」关闭已有的 AgentLink 收发，等它停止。若启用了 DeepSeek 桌面插件，在旧版解压目录执行 `node --no-warnings phase2/desktop-setup.cjs --disable`，等插件卸载后退出 Harness。
2. 在**新版解压目录**预检。它会检查安装版本、目录和占用情况。

```sh
node --no-warnings phase2/update.cjs --check
```

3. 显示 `ready` 后，确认已阅读下载提示和许可，再执行更新并复查。

```sh
node --no-warnings phase2/update.cjs --apply --acknowledge-notice
node --no-warnings phase2/update.cjs --check
```

4. 看到 `current` 后，重新载入 Codex 技能，只恢复此前启用的收发选项。若原来用了桌面插件，在新版目录按下文说明用 `--enable` 恢复。若使用反重力，请在原配对检查 `status`，确认 4.5.4 收发在线再派单。更新只替换程序和技能文件，在本机数据目录保留旧代码备份。配对、数据、权限和开关沿用原设置，任何项目的原件共享仍需本人另行批准。

遇到 `receiver-enabled`、`desktop-plugin` 或 `update-busy`，先查清正在运行的组件或任务。中断后保持停用，重新预检。若出现 `recovering` 为 `true` 且状态为 `ready`，可用上述更新命令从校验过的备份继续。若出现 `unrecognized-install`、`missing-original` 或 `recovery-changed`，保留现场、备份和原目录，先核对版本及变更，不强制覆盖。macOS 的上述流程尚无实机验证。若出现 `finish-previous-update`，先用原来的目标版本发行包完成中断的 4.5.0、4.5.1、4.5.2 或 4.5.3 更新。

若旧版更新已中断且原商店路径已消失，旧更新器可能报 `missing-original`。请保留原目录、备份及中断标记，先恢复旧安装或联系维护者，切勿手工删除标记或混装。新更新器遇写入错误会尝试只撤回本轮更改。若报 `manual-restore-required`，保持组件停用，保留备份并逐项核对，再恢复旧文件。没有一键降级功能。

### 软件更新后，收发在线却无法派发

| 界面状态 | 能确认什么 | 接下来怎么做 |
| --- | --- | --- |
| 连接在线 | 收发组件最近有心跳 | 检查当前聊天是否配对、开关是否开启 |
| 额度未知 | 缺少有效读数，无法判断是否用完 | 查一次额度，等待有效读数。已触发的暂停保持生效 |
| 已收件待审 | 候选结果已送达 | 等主助手核验，避免重复派单 |
| 已采纳 | 主助手已审核并登记采纳 | 确认测试或发布结果时，另查执行回执或发布记录 |

`quota` 和入队前刷新最多等 45 秒。同一进程复用同一文件的成功核验，每次启动前复查文件变化。先看 `status`，确认原配对、收发版本和开关。若提示 `refresh-quota`，用 `quota` 刷新一次，分别看 `quota.google.reason` 和 `quota.codex.reason`。两端都要有有效窗口，再用 `decide` 检查当前任务。不要重发旧单。任何订阅窗口剩余不超过 2% 时仍须暂停。

- **Windows 商店版 Codex**　原路径消失后，查额、来源核对、回信通知和升级检查会查找同一家族与架构的较新商店安装，并核对安装状态和 OpenAI 可执行文件签名。保留原配对。遇到 `codex-store-unverified`，请检查当前用户的商店安装。自定义路径不会自动更换。`codex-missing` 表示程序缺失，`codex-unavailable` 表示未读到可用响应。
- **反重力**　内置 Windows x64 以及两种 Mac 架构的 1.6.4 和 1.6.5 文件摘要。只有未收录的构建才会向固定 Google 官方地址匿名请求本平台的版本清单，最多 4 KiB。请求不含路径、项目、会话、凭据或本地摘要。Google 可看到请求来源 IP 和平台。无重定向，不下载或安装程序。仅接受清单中高于 1.6.5 的当前版本。Windows x64 还需有效的 Google LLC 签名。
- **macOS 预览**　Google 为 Mac 提供的是压缩包摘要。官方安装器可能会清理原包。对未收录版本，需要另取匹配的官方原包放在 `agy` 旁，Apple 芯片用 `cli_mac_arm64.tar.gz`，Intel 用 `cli_mac_x64.tar.gz`，按 Node 运行架构选择。程序先对照清单，再核对包内单个文件与本地程序的内容，不向磁盘解包。已收录版本无需原包。
- 预检未通过时，`tools.googleCli=unverified`。另有 `tools.googleCliIssue` 时，`cli-archive-required` 表示缺少 Mac 原包。`cli-manifest-unavailable` 表示读不到官方清单。查额返回 `quota.google.reason=cli-unverified` 表示未通过验证。请用官方文件或已收录版本，保留原始备份，不要跳过校验。

## 安装

<a id="macos"></a>
### macOS 预览版

**没有在真实 Mac 上联调。** 已在 Windows 跑过隔离的 macOS 分支测试，核对过 Mac 安装包中的文件布局和两款 Google CLI 的摘要。真实 macOS 的系统权限、终端单测、通知、账号读数、会话收发和桌面显示仍需实机验证。Windows 和 Mac 使用同一个发行包。表格列出设计能力，实际可用性以预检与本机往返为准。

1. 使用当前用户安装的 Node.js 24 和已登录的 [Codex](https://openai.com/codex/)。只在本机长期保留的普通文件夹内解压和运行，避免软链接。无需管理员权限。不关闭 Gatekeeper，不授予全盘访问权限。
2. 要联系反重力，先安装并登录 [Antigravity](https://antigravity.google/download/) 和[官方 CLI](https://antigravity.google/docs/cli/reference/)。本版验证 `agy 1.6.4` 和 `1.6.5` 的 Apple 芯片和 Intel 文件。先查发行目录的 `work/agentlink-tools/agy`，没有时查 `~/.local/bin/agy`。只有 `tools.googleCli=verified` 才能读取 Google 额度或使用 CLI 项目。新版需按上文核验原包。校验失败或不可执行时停止。软件包不含第三方二进制。
3. 只接 DeepSeek 时，下面的预检和安装都去掉 `--with-antigravity`。先按 [DeepSeek 官网](https://www.deepseek.com/en/download/) 核对桌面版的系统要求。本次只检查了 Apple 芯片版 Harness 的资源布局。没有验证 Intel 上的 Harness。

在终端进入解压后能看到 `phase2` 的目录。先做离线自检和预检，两者都不会联系模型或改动现有配对。

~~~sh
node --version
node --no-warnings --test phase2/macos.test.cjs
node --no-warnings phase2/setup.cjs --check --with-antigravity
~~~

实机自检应无失败、无跳过。它只在临时目录使用虚构配对、单次管道和受限 Node 测试。预检识别 `/Applications` 与 `~/Applications` 下的 ChatGPT.app 和 Codex.app。无法识别或要指定其他安装时，在预检、安装两条命令的 `--with-antigravity` 前加 `--codex` 和带引号的可信 codex 可执行文件绝对路径。可用 `tools.antigravityApp` 与 `tools.harness` 确认是否找到桌面文件。发现文件不等于已登录。

阅读页首须知并接受使用条件后才执行安装。只适用于全新安装。若提示已有安装、技能冲突或组件重名，保留现有数据并停止。

~~~sh
node --no-warnings phase2/setup.cjs --install --acknowledge-notice --with-antigravity
~~~

- [Codex 技能](https://learn.chatgpt.com/docs/build-skills) 安装到 `~/.agents/skills/agentlink`，状态写到 `~/Library/Application Support/AgentLink`。若原聊天未加载，在新聊天里用 `$agentlink` 确认。
- 选择反重力后，安装器把[本地收发组件](https://antigravity.google/docs/sidecars/)放到 `~/.gemini/config/sidecars/agentlink`。首次在反重力「自动化」中审核并启用「AgentLink · 反重力收发」。不要为此放宽沙箱权限。重装或移动 Node、移动发行目录会影响已记录的绝对路径。
- 在要使用的 Codex 项目聊天中执行下列检查。普通终端没有聊天身份，不要手填会话编号。查额只读已登录账号，不派任务。仅接 DeepSeek 时用 `ds-status` 替代 `quota`，不用等待反重力在线。

~~~sh
client="$HOME/.agents/skills/agentlink/scripts/client.cjs"
node --no-warnings "$client" status
node --no-warnings "$client" codex-quota
node --no-warnings "$client" quota
~~~

后文 Windows 客户端示例中的 `& $node --no-warnings $client` 在此换成 `node --no-warnings "$client"`。自主管理开关使用相同的 `auto status`、`auto on`、`auto off`。自动委派和静默唤醒均默认关闭。

#### Mac 上第一次验证收发

自愿登录并只选择一个目标。在 Codex 中授权本次配对，保持目标桌面窗口打开。使用桌面会话验证显示，CLI 会话可能不在桌面列表。要验证已开启的 Harness 窗口，先按下文启用可移除的桌面插件。

1. 让 Codex 发一句「只回复口令青松甲」。确认任务号、目标会话和实际回信一致。
2. 成功后再让 Codex 在同一会话追问「上一轮的口令是什么」。追问不带原口令，核对回答和两次会话编号。
3. 分开记录两轮结果。先看是否收到正确回信，再看已打开的窗口能否免刷新显示，最后再重新进入该会话看记录是否保留。
4. 遇到异常就停下，不重新发送，不额外授权。反馈只写系统与应用版本、所选目标、各项通过与否和停止步骤。不要贴账号、设备标识、会话编号、路径、完整日志或聊天记录。

### Windows

准备 Windows、PowerShell、Node.js 24 和已登录的 Codex。按需安装并登录对应的第三方应用。把这个目录放在可长期保留的本地路径。在目录里打开 PowerShell。安装脚本不会替你登录、购买额度、注册服务或新建会话。

~~~powershell
$node = Join-Path $HOME '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe'
if (-not (Test-Path -LiteralPath $node)) { $node = (Get-Command node.exe -ErrorAction Stop).Source }
$base = Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1 -ExpandProperty InstallLocation
$codex = Join-Path $base 'app\resources\codex.exe'
& $node --version
& $node --no-warnings .\phase2\setup.cjs --check --codex $codex --with-antigravity
~~~

非商店版 Codex 可把 `$codex` 设为自己安装的 Codex CLI 可执行文件绝对路径。只使用 DeepSeek 时，预检和安装都去掉 `--with-antigravity`。已存在安装目录、技能冲突或同名收发组件时，预检会停止，先保留旧配置及配对。此安装器只用于全新安装。

- `tools.harness=present` 表示在默认安装目录发现桌面程序和资源。需要先在应用里完成账户或官方模型提供方配置。已验证的桌面环境为 0.3.0-rc.5。其他版本的插件接口可能变化。
- `tools.googleCli=verified` 表示官方 CLI 文件通过内置校验。Google 额度读取和 CLI 原项目操作依赖它。先从 [Antigravity 官方渠道](https://antigravity.google/docs/cli/reference/) 取得 Windows CLI，把经过核实的 `agy.exe` 放到安装包根目录的 `work\agentlink-tools\` 下，重新预检。安装包不附带第三方二进制文件。`phase2/executables.cjs` 内置 `agy 1.6.4` 和 `1.6.5` 的 SHA-512 摘要。其他构建按上文规则核实。
- `tools.testNode=present` 表示找到测试运行器需要的 Codex 内置 Node。仅有系统 Node 不足以执行受限终端测试。`missing` 是缺少相应文件，`not-selected` 是没有选择安装该组件。文件检测不能证明已登录或收发已打通。

预检会打印下载须知。请先阅读 [使用限制与风险](DOWNLOAD-NOTICE.md) 和 [许可全文](LICENSE)，确认用途符合许可后再运行安装命令。`--acknowledge-notice` 表示你已阅读提示，缺少它会返回 `notice-required` 并在写入前退出。只接 DeepSeek 时去掉最后一个选项。

~~~powershell
& $node --no-warnings .\phase2\setup.cjs --install --acknowledge-notice --codex $codex --with-antigravity
~~~

Codex 技能位于 `~/.codex/skills/agentlink`，状态位于 `~/Documents/Codex/AgentLink`，可选的反重力收发组件位于 `~/.gemini/config/sidecars/agentlink`。如果原聊天没有加载新技能，在新聊天里用 `$agentlink` 点名验证。请勿复制别人的注册文件、数据库、密钥或会话。

### 让已打开的 DeepSeek 桌面同步显示

先打开 Harness 一次以初始化默认桌面配置。使用 [Harness 的插件机制](https://deepseek-harness.github.io/deepseek-harness/develop/basic/) 时，下面的启用操作会备份桌面配置、加入一个带边界标记的本地插件。请先检查文件，明确同意后再启用。插件在桌面进程内运行，使用本机单次管道和当前会话权限，不对外开放网络端口。

macOS 在解压目录执行 `node --no-warnings phase2/desktop-setup.cjs --check`。确认后把末尾参数换成 `--enable`，完成后再用 `--check` 核实。停用时换成 `--disable`。若 Harness 版本不兼容、权限不足或无法加载插件，请停下，保留原设置和配对。Windows 依次使用以下命令。

~~~powershell
& $node --no-warnings .\phase2\desktop-setup.cjs --check
& $node --no-warnings .\phase2\desktop-setup.cjs --enable
& $node --no-warnings .\phase2\desktop-setup.cjs --check
~~~

- `configured=true` 说明配置已写入，`desktopPlugin=ready` 说明已找到宿主。插件加载可能需要几秒。配置若采用非默认的 DSH_HOME、存在不支持的格式或冲突，请停止并保留已有设置。某些客户端版本可能需要手动重新加载。
- Windows 关闭时只运行 `& $node --no-warnings .\phase2\desktop-setup.cjs --disable`。此操作只移除 AgentLink 自己的配置段和启用标记。备份与配对记录保留。切换插件版本前先停用旧版并等桌面完成卸载，再启用新版。备份留在原桌面配置目录，按敏感资料保管。
- 未接插件时，独立 SDK 能把会话保存到工作区，已经打开的桌面列表可能暂时不刷新。插件已启用但不可用时，不自动转发到另一个进程。显示 `probe-required` 时，当前环境不能查询宿主进程，请在当前用户的正常权限下核实同一安装。已发送的任务不得重复提交。

## 先用一句话试试

| 在 Codex 里说 | 发生什么 |
| --- | --- |
| “查一下自主协作开关和当前配对” | 只查看本机设置与当前绑定，不给对方发消息。 |
| “请反重力帮我复核这两个方案，只问一次” | 手动指定对象和上限。即使自主协作关闭也可用。 |
| “开启 AgentLink 自主协作” | 允许在下述范围内按需分工。需要本人明确开启。 |
| “开启候选交付” | 允许反重力按脱敏规格交付一份完整成果。只有自主协作也开启时才生效。 |
| “查看这条聊天过去一天的实际分工” | 本地统计自主派发的咨询、交付和测试任务，不调用模型。 |
| “关闭候选交付，保留咨询和测试” | 关闭独立交付，不改变自主总开关。 |
| “这次只在本地做，不要外发” | 本次任务留在 Codex，不改全局设置。 |
| “关闭 AgentLink 自主协作” | 停止新的自主派发。手动点名、查看记录和现有配对仍可用。 |
| “给我看刚才每一轮双方的意见和分歧” | 返回本聊天的讨论摘要、耗时和停止原因。 |
| “取消这次 AgentLink 任务” | 反重力支持停止等待和后续处理。已交给服务商的消息无法撤回。 |

也可在已经安装的 Windows 用户账户下用 PowerShell 直接操作，不依赖自然语言识别。以下三条操作按需选择一条。

~~~powershell
$client = Join-Path $HOME '.codex\skills\agentlink\scripts\client.cjs'
& $node --no-warnings $client auto status  # 查看
& $node --no-warnings $client auto on      # 开启
& $node --no-warnings $client auto off     # 关闭
~~~

返回值中 `autoDelegate` 为 `true` 表示开启，`false` 表示关闭。更改立即保存，无需重启收发组件。关闭再开启不会恢复旧队列或先前的自动追问。已交给对方的工作可能继续并返回结果。要停止某个具体任务，请同时取消该任务。关闭自主协作与停用整个收发组件是两件事。

## 在 Codex 里联系反重力

1. 需要 Node.js 24、已登录的 Codex 和 Antigravity。Windows 使用 PowerShell，macOS 使用系统 shell 和安装时的 Node。Codex 端使用 AgentLink 技能及本地客户端，反重力端需要匹配版本的收发组件。原目录测试还需要经过核验的官方 CLI。
2. 在反重力的“自动化”中由本人审核并首次启用“AgentLink · 反重力收发”。只安装 Codex 技能无法完成双向通信。根据所选渠道，首次写入专属回信或启动测试时可能需要本次授权。
3. 在所需项目的 Codex 聊天中明确提出联系反重力。新建项目、新开对话、指定旧对话或迁移配对需要本人同意。核验成功以后，每条 Codex 聊天对应一条专属反重力会话。同一项目可以有多条独立配对。可选择现有 AgentLink 项目或建立对应项目。
4. 说“列出聊天对应关系”。按来源项目、线程、目标和任务编号匹配，中文标题方便查找。CLI 会话在桌面侧栏是否可见，取决于客户端。旧共享聊天只作历史，不能据标题或最近活跃时间猜测目标。

## 在 Codex 里联系 DeepSeek

1. 在当前项目说“让 DeepSeek Harness 复核这个思路”。第一次会先确认是否复用或建立对应工作区，并为当前聊天创建专属会话。名称由项目名和短标题组成，避免把个人信息放入项目名和标题。
2. 确认后再把一条简短的脱敏问题交给它。后续说“追问它刚才为什么这么判断”。同一条配对串行处理，只能续问最近收到的结果。其他配对不会继承这个上下文。
3. 说“查看 DeepSeek 配对”或“核验刚才的 DeepSeek 回信”。`ds-status` 只查当前配对和开关，`ds-projects` 列出本机映射。`ready` 是建好会话，`bound` 表示收到过有效回答。`unconfirmed` 时只用 `ds-inspect` 核对已预约的同一条会话，不猜测目标，不自动重建。
4. `received` 表示收到回答。`ds-inspect` 返回 `persistence=verified` 表示原生查询中的会话、回复摘要和事件序号相符。旧记录缺少校验值时显示 `unverified`。`desktopVisibility=host-confirmed` 表示桌面后端已处理，是否实际显示还要在屏幕上核实。已配对会话缺失时，可要求 Codex 用 `ds-present` 让桌面接回原会话，不发问题。
5. 桌面通道只在本次请求中限制此会话的工具，结束后归还原生桌面管理。只发送脱敏文字。若会话正被占用、有人同时插话、模型变更或目标不匹配，停止核对，不自动重发。独立 SDK 模式为每次调用单开无窗口进程，退出后不保留常驻代理。

## 后台唤醒

“始终允许后台唤醒反重力”和“始终允许后台唤醒 DeepSeek”分别保存。也可只同意本次，命令参数为 `--once`。一次性许可不保存，不会自动沿用到下一次提问。单独查询状态和开关不会调用模型。可在上面定义过 `$client` 的 PowerShell 窗口查询，将 `status` 替换成 `on` 或 `off` 分别开启或关闭。

~~~powershell
& $node --no-warnings $client wake antigravity status
& $node --no-warnings $client wake deepseek status
~~~

- 反重力收发组件离线时，只有已核验的 CLI 会话能手动静默咨询或追问。用户停用收发组件后不能静默调用。首次配对、桌面专属会话、异步通知、执行测试和自主委派仍需组件在线。
- 正在运行的 Harness 桌面插件可以直接接话。桌面关闭时，静默许可只允许为当前任务启动 SDK，不会拉起完整桌面窗口。两个开关均不代替首次配对、上传、改代码或付费授权。
- 每次派发都可能消耗目标服务的额度。DeepSeek 走 Harness 当前支持的官方模型提供方，AgentLink 不代为选套餐、换模型或切换登录方式。当前版本只监测 Codex 和所选反重力模型组的额度。订阅是否包含本次使用，须以各自服务的实际账户和用量为准。

## 哪些任务能交给反重力

**自主协作默认关闭。** 开启后，Codex 可以在已经配对的聊天中按需委派，不再逐次询问，可能消耗 Google 额度。设置作用于当前系统用户的全部已配对项目，也包括以后经你确认配对的聊天。

是否需要合作由正在处理请求的 Codex 判断。已加载的技能按任务价值筛选，本机客户端在入队和发送前检查权限与额度。简单修改通常直接在本地完成。开关不会扫描你的聊天历史或在后台自行找活，也不保证每次自然语言请求都会触发技能。需要明确指定时可以说“让反重力复核”，或用 `$agentlink` 点名。

| 范围 | 开启自主协作后 |
| --- | --- |
| 重要方案取舍、排查受阻 | 可发送经过脱敏的主题、公开判断和一个具体问题，要求只读答复。 |
| 独立复核 | 可发送简短的脱敏事实和待核对结论。Codex 决定是否采纳并说明理由。复核意见不能当作对方实际跑过测试。 |
| 已审核的离线单测 | Codex 必须先逐一检查测试及依赖，核对一次性计划、目标和内容摘要。仅支持可信的 Node 内置测试。 |
| 按项目授权、自选原件与复核 | 默认关，须另行批准 | 不提供 |
| 独立交付候选稿 | 默认关闭。另行开启后，Codex 可发送脱敏规格，让反重力独立写一份代码、补丁、测试或文档。 |
| 敏感任务、原始聊天或日志、客户或学生资料、账号凭据、未经审核的代码 | 不得自主发送。无法可靠脱敏时留在本地。 |
| 建项目、建聊天、迁移配对、让反重力直接改原项目、安装依赖、联网测试、部署、提权、购买额度 | 开关不授权这些操作。用户指定执行方、取消和禁止外发的要求优先。 |

自主咨询的问题限 1200 字、单行。格式检查会拦截一些常见敏感字段，但无法识别所有业务秘密。Codex 必须先判断材料能否分享。关键信息不能提供给 Google 的项目，请保持关闭并指明仅在本地处理。

### 独立交付与实际分工

先核对 `auto status` 和 `delivery status`。候选交付由 `delivery on` 和 `delivery off` 控制，总开关关闭时不会派单。两个开关均生效后，Codex 优先寻找可独立验收的部分。普通交付的任务和验收要求必须脱敏，合计最多 1200 字。一次交付一份纯文本，最多 24000 个 UTF-16 码元。不要发送私有源码、文件路径或原始对话。提交补丁需要可公开描述的接口或示例，无法可靠脱敏时保留在本地。

候选稿先存入发起者的本机数据库，CLI 使用当前会话，桌面端继续使用约定的回信文件。CLI 拒收中途调用工具的交稿，桌面端依赖原生权限和指令。请拒绝额外的授权请求。AgentLink 不会自动执行或应用回信。Codex 先取稿并逐行审查，确认安全后在隔离副本验证，文档核对内容，再根据原任务权限决定是否整合。未获授权的项目改动不得合入。

`worklog` 默认统计本项目本聊天近 24 小时发起的自主任务，可指定 1 至 720 小时。每轮咨询、每份交付、每次测试各算一笔。待审、已采纳和未采用分列，采纳记录来自 Codex 的验收声明，测试结果只来自已核验的运行回执。失败、过期、取消或无法核验的任务归入 unverified。手动派发不计入，数量不能代表工作时长或贡献比例。

<a id="independent-review"></a>
## 先独立判断，再核对分歧

> “先看看谁在查队列顺序。保留原负责人，让反重力独立复查。只用我已经同意给 Google 看的资料。它做出初判之前，先别透露你的结论。”

假设两个优先级相同的任务顺序颠倒，主助手认为扩大缓冲区就能解决。反重力可从获批清单里自选需求、验收、实现和失败记录，引用行号，指出同优先级时排序没有保留到达顺序。Codex 固定输入，分别改变缓冲区大小、增加到达序号作为排序依据，再比较结果。两种方案在什么条件下有效就能实际检验。证据不够时，保留分歧，请用户裁决。

### 谁在做什么

- 在项目根目录向 Codex 询问进度。`work list` 显示已登记的对象、负责人代号、阶段、交接和同项目近期 AgentLink 任务状态。未登记的工作可能看不到。看板不会从私人聊天推断工作内容。
- 主领用 `work claim`，刻意独立复查用 `work review`。同一对象或涉及范围相交时，第二个主领会看到冲突。各方应沿用相同代号。看板不会锁住编辑器。
- `work update` 登记进展、失败尝试和证据代号。`work handoff` 提交交接，`work accept` 签收，`work done` 或 `work release` 结束。默认 30 分钟未续期就会释放。备注默认留在本地。只对已审短说明设置 `share:true`，可用 `work unshare` 撤回后续分享。

### 原件如何授权

1. 普通咨询和交付不附原件。在本项目选定正式需求、验收标准和相关源码，有失败记录和尝试时一起核查。没有正式文件时，可单独写一份不含聊天原文的草案。请本人审定完整内容，另行决定能否分享。私人聊天、个人数据、凭据、存档、原始日志和无关项目必须排除。
2. `scope-plan` 只在本地列出文件、用途和 SHA-256。批准范围适用于本项目已配对的反重力会话。本人明确确认这份清单和传输方式后才能用 `scope-allow`。新审定的需求或验收标为 `origin: ratified` 并要求 `--confirmed-records`。工具核对内容和参数，无法验证作者或代替本人确认。原件变化后重新核准。
3. 读取权限默认关。须已配对、在线空闲、额度放行并启用自主协作和候选交付。默认走 CLI 标准输入。使用桌面配对还须同意进程参数传输和指定回信目录。别名、摘要、选中的原文页、获准进度和任务材料可能进入并保留在 Google 原生会话中。
4. `work check` 预检冲突。`study-start` 发起一次，`study-wait` 用同一编号等待。反重力可按关键词定位、自选页并提交带引用的初判，再看主方假设和共享尝试说明。旧会话仍可能记得历史。用 `study-report` 核对引用和分歧，逐行审查候选，用 `study-check` 记录独立验证，再按原权限隔离测试、验收和登记。停止用 `study-stop`，撤权用 `scope-revoke`。撤权不能收回已送达内容。
5. 查证至少需要三轮，保留额度、截止时间和用户上限。每轮至多 8 页，每单至多 48 个不同页、4 次关键词定位。整份授权，按页读取。每份源码含 `.inc` 至多 4 MiB，统一差异 `.patch` 或 `.diff` 只作尝试记录。保留常见 GNU 许可头的固定官方链接，不访问网址。数值验收 JSON 限 256 KiB，支持受控指标、布尔量与指定 SHA-256 字段，拒绝自由文本、重复键和未批准字段。普通文档每份 1 MiB，全部资料合计 12 MiB、48 份。人工查密不可省略。

[技能说明](phase2/SKILL.md#独立查证与纠偏)列出参数与错误处理。新入口不授予项目文件系统、终端、部署或自动写入权限。原生应用已有权限仍由各自客户端管理。

<a id="review-time"></a>
### 接近截止时间收到最终稿怎么办

研究截止前收到且通过校验的最终稿，复核截止取原研究截止与首次收件加 10 分钟中较晚的时刻。研究在 14:10 结束，14:09:50 收到稿件，就能在 14:19:50 前完成核验和采纳。如果原截止是 14:30，仍保留到 14:30。模型检查和收件后查额耗时计入这段时间。

- 用 `study-report` 或 `candidate` 查看 `reviewDeadline` 和 `reviewExpired`。原任务的 `fresh` 只对应研究时限。确认最终单已收件、`postState=done` 且仍为 `staged`，再按上面的步骤核验。
- 查看、取稿和重启不续时。不能追加研究或补读。迟到稿和 4.5.0 的历史单不会获得新时间。到期后仍可按原规则登记拒绝，不能核验或采纳。
- 桌面收发端观察到回信后，最多等 35 秒核对模型。若出现 `model-check-timeout`，本次查证已停止并释放工作，检查原单即可，不要重发。
- `study-check` 复核全部原件。代码、补丁和单测允许核验后本地整合。合入前检查并行改动，回归通过再登记采纳。此时仅跳过已允许变化的源码比对，仍检查其他原件、授权、工作归属与时限。

## 轮数与持续模式

- 新安装的 `maxRounds` 默认为 `null`，表示按需讨论。单点核对、方案比较和多条件核验不再自带 1、2、3 轮上限。每轮由 Codex 评议。有新证据或能改变结论的检查点才会继续。达成一致、缺乏进展、需要用户决定、额度不足、超时或叫停就结束。
- 说“这次最多两轮”只限制本次。“以后最多五轮”修改全局上限。“以后不限轮”恢复 `null`。上限用正整数，两项同时存在取较小值。旧配置已保存的数字（包括 3）会保留，升级不会替你扩大授权。
- 普通模式从首轮入队起共享 10 分钟总时限。仅在首轮和后续派发时，客户端确认发起的 Codex 原线程、项目与持续模式一致，才取消整场总时限。只读 [Codex 线程元数据](https://developers.openai.com/codex/app-server/)，请求不含对话轮次。中间关闭或无法核验就恢复原截止点，超时不发。输入“持续模式”几个字不会改变检测结果。
- 持续模式仍保留每轮回信时限、单次批准、轮数上限、测试超时及额度保护。`timeoutMinutes` 默认 10，可设 1 到 120。队列 45 秒未处理会过期。反重力客户端一次等待 30 秒后可继续等同一任务。DeepSeek 单次模型调用另受 180 秒上限约束，不要重发。
- `discussion` 的 `timeMode` 为 `standard` 或 `persistent`，`totalDeadline` 为总截止时间或 `null`。`limit=null` 表示无轮数上限，预览 `rounds=0` 表示停止。`autoReason` 可区分自主任务及其用途。

<a id="codex-proxy"></a>
## 桌面能查到 Codex 额度，AgentLink 却超时

先用 `codex-proxy status` 查看设置。桌面与独立查额进程可能使用不同的网络入口。如果用户确实在使用可信的本机 HTTP 代理，可让用户确认端口后单独指定。默认关闭，不自动搜索或切换端口。

在当前 Codex 项目聊天里选择对应平台的命令。把末尾的 `codex-proxy status` 换为 `codex-proxy 端口号 --approved` 即可设置。只填 1–65535 的十进制端口，不填网址、账号或凭据。用 `codex-proxy off --approved` 恢复默认。

```powershell
node --no-warnings "$HOME\.codex\skills\agentlink\scripts\client.cjs" codex-proxy status
```

```sh
node --no-warnings "$HOME/.agents/skills/agentlink/scripts/client.cjs" codex-proxy status
```

设置保存在本机，对当前用户的所有项目生效。只有新启动的 Codex 查额子进程使用指定的 IPv4 回环 HTTPS 代理，直连例外仅保留本机回环。它需要支持 `--disable respect_system_proxy` 的 Codex CLI。不会更改系统代理、桌面应用、Google 查额、配对和派单权限。代理能看到连接的目标，停用或更换代理前请先关闭或更新此设置，避免端口被其他程序接管。

等在途查询结束，再查一次 `quota`。用 `quota.codex.reason` 分辨故障。

| 状态 | 检查方向 |
| --- | --- |
| `codex-init-timeout` | 本机查额进程未按时完成初始化 |
| `codex-usage-timeout` | 握手已完成，用量接口未按时响应 |
| `codex-network-error` | 请求发送失败，核对网络和所选代理是否可用 |
| `codex-proxy-invalid` | 本机端口设置无效，关闭或重新设置 |

检查两端的 `reading`、`checked`、有效窗口和暂停状态，再用 `decide deliver doc` 只做预检。失败不会解除 2% 暂停或延长 90 秒有效期。不要重发旧任务。

## 额度、账户和数据去向

各客户端使用各自登录账户的服务，额度互不通用。百分比无法精确换算成剩余任务数。

**订阅额度保护。** 实际返回的 5 小时或周额度只要有一项剩余 ≤2%，就暂停对应订阅。即使关闭了该窗口的常规提醒，2% 也不能靠单次确认或更低的自定义阈值放行。余额、赠金和按量计费的助手不套用这条规则。

- Codex 触线时，AgentLink 停止发起新协作、代派和自动接话。技能指示主持方保存进度后暂停。仅反重力所选模型组触线时，暂停该组，Codex 额度允许时仍可在本地工作。AgentLink 不能中断已发出的请求，也不能管控在其他客户端独立运行的任务。
- 查看、取消和取件仍可用。下次继续前用 `quota` 刷新，只有 Codex 时可用 `codex-quota`。曾触线的每个窗口都要有更新且高于 2% 的有效读数。读数缺失、到达预计刷新时间和外部公告都不能解除暂停。恢复后只评估新工作，不重放被拦下的任务。
- 自主派发使用 90 秒有效读数。在入队前即将到期（剩余不超过 15 秒）或已过期时，按需刷新一次，最多等 45 秒（含工具首次核验）。重新检查开关、配对和额度后才建任务。`refresh-quota` 表示读数不可用，`auto-quota` 表示真实额度限制，`dispatch-changed` 表示等待期间任务或配对发生变化。遇阻不要重发。
- 多个聊天同时查额度时，符合条件的请求共享进行中的查询。只共享账户读数，任务、回信和授权仍各自独立。`refreshState` 区分组件已回应、等待超时和离线。组件回应后还要看每一端的 `reading`。只有 `timeout` 表示确认超时，`expired` 是过期，`incomplete` 是窗口不全，`unavailable` 是没有可用结果。不要用缓存冒充新读数。

- 反重力按所选模型组核对 5 小时和周窗口，取更紧的一项。默认任一窗口到 10% 就提示并停止自主派发，手动联系在剩余超过 2% 且不超过 5% 时先问，2% 及以下暂停。若 5 小时剩 60%、本周剩 1%，按周额度处理。可分别设置提醒、低量和临界阈值。
- Codex 默认按检测到的套餐切换预警。Plus 看 5 小时和周额度，Pro 系列默认只看周额度。可手动覆盖。检测到升级或降档后按新套餐调整。启用窗口缺失、过期或 Codex 进入临界时不自主派发。Codex 余量紧张但尚未临界且 Google 正常时，讨论最多一轮。
- 主动查询、派发前、回信后和有任务等待时按需检查。空闲时不轮询账户。X 公告监测 `xMonitor` 默认关闭，开启后会访问公开索引。预告不能代替实际余额或解除限额。
- 发送咨询时，Google 会收到经过选择的内容及完成本次收发所需的任务信息。执行测试还会涉及选定文件、测试入口、临时运行参数和结果。不要把不宜共享的名称或内容放进任务。配对关系、设置、任务、回信、讨论摘要和额度采样会保留在本机。桌面回信或运行测试可能向客户端提供所需的本地路径。DeepSeek 的工作区名称、路径、原生会话和收发内容由 Harness 管理，AgentLink 另存配对、状态和回信校验值。桌面原生会话还会受其自身上下文和配置影响。各端服务可能保留原生会话记录。关掉开关不会删除这些记录。

### 按剩余额度调整分工

提醒和增加分工可以分别设置。直接在 Codex 里说「当 Codex 剩 15% 时提醒我，低于 8% 就多交一块独立工作给反重力，给反重力的两个窗口各留 25%」。这些数字是示例。可以随时说「关闭额度紧张时的额外分工，保留平时的自主协作」。设置不会打开自主协作、候选交付或静默唤醒。

| 设置 | 初始值 | 生效条件 |
| --- | --- | --- |
| `codexNoticePct` | `null`，沿用原提醒线 | 任一启用的 Codex 窗口到线即提醒。单独设置时不能低于原低量线。 |
| `codexBelowPct` | `null`，关闭额外分工 | 任一启用窗口严格低于设置值才调整，等于时维持原分工。可设大于 0 且不超过 100 的百分数。 |
| `googleReservePct` | 20 | 反重力 5 小时和本周都至少保留该百分比才考虑加派。可设 0 到 100，原有额度保护始终有效。 |

`status`、`quota` 和开通此选项后的 `decide` 会说明当前分工建议。Codex 在处理合适的复杂任务时，优先把一块能独立验收的实现、单测、文档或已审测试交给反重力。收到后再判断下一步。反重力任一窗口触及提醒、Codex 进入临界或必要读数未知时暂停自主派发。恢复后只考虑当前工作，不补发旧任务。

派发前按交付类型核对当前配对近七天的额度变化。至少有三次可用记录时，参考最近最多二十次中每个窗口的最大降幅。如果可能低于保留量或触及提醒，维持常规分工。样本不足时不估算剩余次数。并行使用同一账号会影响观察值，保留量不保证任务结束后仍有这么多余额。

只有因余额调整而增加的任务才带 `--extra`。程序在入队、取单、发出前核对条件。条件变化时返回 `workload-changed`，不补发。已发出的内容无法撤回。候选稿尚待验收或上一次收尾采样未完成时，也不会建议追加工作。

<a id="google-quota"></a>

## 为什么查额已完成，Google 额度却是空的？

`status` 显示已有记录，不会触发刷新。`quota` 请求一次双端查额。先看 `online` 判断收发组件现在是否在线，再看 `quota` 返回的 `refreshState`。其中 `offline` 表示组件离线，`timeout` 表示客户端没有及时等到回应，`completed` 表示组件已回应。

例如，`refreshState=completed` 时，`quota.google` 仍可能显示 `reading=unavailable`、`reason=network-eof`、`checked=null` 和 `action=check`。这说明 Google 请求在读到额度前中断了。仅凭这条记录，无法判断剩余额度或断开连接的是哪一端。整轮采样的 `quota.checked` 仍会更新。

若返回的样本缺少所选组或某个窗口，或样本已经过期，`quota.google.checked` 仍可能有时间戳。请查看 `reading=incomplete` 或 `reading=expired`，并核对具体窗口。

| `quota.google.reason` | 含义及建议 |
| --- | --- |
| `network-eof`、`network-error` | 响应提前结束或发生其他连接错误。检查网络，保留原任务 |
| `cli-timeout`、`request-timeout`、`timeout` | 分别为本机命令超时、上游请求超时、已确认但未细分的超时。退出时的遥测超时不会推翻有效读数 |
| `service-unavailable`、`rate-limited` | 本次请求遇到服务不可用或请求限制。不能据此推算订阅余额 |
| `auth-required`、`access-denied` | 核对当前账号的登录状态和权限 |
| `cli-missing`、`cli-unverified`、`cli-permission`、`cli-failed` | 核对官方 CLI 是否已安装、版本是否受支持、是否有执行权限。最后一项表示命令失败且没有更具体的原因 |
| `empty-response`、`invalid-response`、`unknown` | 未返回内容、回包不可用或证据不足。不要把缺失读数当成零余额 |

读数恢复时，当前字段显示 `reading=ok` 和 `reason=null`。`durationMs` 是 Google 这次读取耗时，单位为毫秒。`lastFailure` 只保留最近一次失败的原因、时间和已知耗时，`atLocal` 按本机时区显示。历史故障不参与派单。派单前仍须核对有效窗口和 `paused`，不得自动重发受阻任务。

AgentLink 只从本次命令的输出提取固定类别，不扫描其他会话或历史 CLI 日志，也不把原始报错存入状态库。若错误只出现在独立日志里，可能无法细分原因。

## 测试与故障判断

每次只支持一个 `.test.cjs` 和最多 11 个明确指定的 `.cjs` 依赖，总计不超过 1 MiB。测试应在 30 秒内完成，不联网、不安装、不写入项目、不调用外部进程。原生 CLI 配对在对应项目读取核验过的原件，桌面配对使用本机临时副本。运行器的权限限制不能代替源码审核。10 分钟内有效的测试计划只可使用一次，输入变化必须重新审核。

- 显示 `offline` 时先检查收发组件和版本。`busy` 时等原任务完成。同一配对不可并行覆盖，其他配对可独立工作。
- 以收发组件首次读到完整、有效回信的时间判断是否准时。桌面端可能在收信后继续核对模型，最多预留 35 秒，不延长任务执行或自动通知时限。用户明确要查看迟到回信时，`late` 需要原配对和在线收发组件重新核对目标。已拒收的内容不能通过迟到取件恢复。
- `sent` 只表示已投递。只有 `received`、执行记录 `completed`、校验通过且用例范围和统计吻合，才能报告单测通过。执行受阻或只有文字确认不能当作通过。
- 关掉开关后仍希望手动联系，可以直接点名。授权拒绝、额度不足、任务过期或没有可靠回执时，不自动改用另一条会话、不扩大目录权限、不自动重试。

## 本地验证与隐私

macOS 请用上文的 `node --no-warnings --test phase2/macos.test.cjs`，也可附加 `phase2/quota.test.cjs` 和 `phase2/monitor.test.cjs`。以下全量命令仅用于 Windows，在安装包根目录用 Node.js 24 运行。部分测试会在临时目录调用本机 PowerShell，验证只读 Node 运行器。Mac 专属原生测试在 Windows 上会跳过。它们不会向模型提问、注册真实的收发组件或更改你的账户。

~~~powershell
& $node --no-warnings --test --test-concurrency=5 "./phase2/*.test.cjs"
~~~

真实联调时，用两个虚构项目各发不同问题，再到同一个会话追问，不重复给出上次的答案。分别核对原会话、回信、用量和桌面侧栏。问题反馈请只提供版本、脱敏后的错误码和最短复现步骤。请勿粘贴注册文件、账号、数据库、命令输出全文、真实聊天、用户目录、令牌或应用配置备份。

本软件与各模型服务商无隶属关系。第三方软件、接口、服务条款和登录方式可能变化，版本不匹配时请停下核对。使用与分发受 [个人非商业使用许可](LICENSE) 约束。
