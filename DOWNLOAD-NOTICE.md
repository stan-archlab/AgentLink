# AgentLink 4.5.4 下载前须知 · Before you download

> [!WARNING]
> **仅限个人非商业使用。禁止一切与 Anthropic 相关的使用。**  
> **Personal non-commercial use only. All Anthropic-related use is prohibited.**
>
> **[NoClaude Code 维护者政策](NOCLAUDE.md)**　禁止直接或间接使用 Claude Code 读取、索引或分析 AgentLink 的代码和文档。禁止将这些材料作为上下文提供给 Claude Code。只读访问、后台索引和第三方转交同样受限。
>
> **[NoClaude Code maintainer policy](NOCLAUDE.md)** Do not use Claude Code, directly or indirectly, to read, index or analyze AgentLink code or documentation. Do not provide these materials to Claude Code as context. This includes read-only access, background indexing and third-party handoffs.

下载、安装或接入任何服务前，请阅读随本版本发布的 [许可全文](LICENSE)，特别是第三条的禁止范围和第五条的责任限制。用途不符合时，请勿下载或使用。

## 新版独立查证与数据去向

默认关闭。只有你确认本项目的具体版本、资料和接收方式之后，反重力才能在这些原件里自行选页。SHA-256 用于检查文件变化，不能鉴别作者或替代人工查密。原文页、清单别名、摘要和获批进度可能进入 Google 原生会话。桌面方式还会经过本机进程参数。用 `scope-revoke` 撤回未来查阅，已发内容无法收回。请勿分享私人聊天、凭据、原始日志、存档或无权提供的材料。

**程序更新与联网**　已收录的反重力 1.6.4 和 1.6.5 在本地验证。未收录的程序可能触发一次匿名请求，向固定 Google 官方地址查询当前平台的版本清单。Google 可见 IP 和平台。请求不上传本地摘要、项目、路径、账号或会话，不下载或安装软件。macOS 新版还需同目录官方原包。Windows 商店版 Codex 更新后仅在本机核验同系列较新程序，不改配对。

## 哪些使用被禁止

- Anthropic 及其关联方使用，或由他人代办、为其利益使用。
- 在 Claude、Claude Code 或任何相关产品中使用。通过第三方平台、云服务、代理、转接、兼容接口或自动切换模型也包括在内。
- 把本软件的受保护代码、文档或测试交给这些系统处理，或用于相关训练、微调、蒸馏、评测和改进。

一般商用授权不解除这项禁令。其他商业、组织使用和再分发也需要另行书面授权。适用法律不得排除的权利和托管平台条款要求授予的权利保留。本许可不追溯改变旧版本已授予的权利。

## 识别、误判与责任限制

4.5.4 保留对可见模型别名、上游服务和回退路径的检查，并识别明确的 macOS 相关应用目录。macOS 为预览版，尚未通过实机联调。其他模型仍按现有接入条件使用。仅在聊天里提及某个名称或列出可选模型不会单独触发拦截。

可选的 Codex 查额代理默认关闭。仅限本人批准的可信本机 HTTP 代理端口。端口留在本机并供同一用户各项目使用。代理能看到连接目标。更换或停用代理前，用 `codex-proxy off --approved` 关闭设置。

请核对发行附件的 SHA-256。加载 `use-policy.cjs` 时发现内容变化、版本不符或缺失，官方入口会返回 `policy-integrity` 并停止当前操作。请保留个人数据，重新核对原始发行包。本地检查无法约束重写整个客户端的人。许可第三条同样适用于为受限用途改写或移除检查的行为。

**命中后，AgentLink 拒绝本次操作或拒收结果，返回 `anthropic-restricted`。不会因触发限制而删除、加密或损坏文件，也不会永久锁定设备。**

程序只根据本机可见的宿主标识、路由设置和接口返回的模型信息判断。标识可能过时或缺失，代理可能隐藏模型，自动路由也可能在交题后才选定模型。因此会有误判和漏判。未拦截不等于许可。已发出的内容和已消耗的额度可能无法撤回。请在派发前核实实际服务方和回退模型。

误判时请暂停任务，先核对当前宿主和模型设置，确认用途符合许可后再操作。不要重复发送已派发的任务。报告问题时请只提供版本、操作名称和错误码，切勿上传密钥、配置或聊天内容。

**软件按现状提供。在法律允许的最大范围内，权利人及贡献者不对误判、漏判、操作中断或无法使用造成的损失承担责任。法律不得排除或限制的责任除外。**

## English

**Independent review starts off.** After you approve exact project records, versions and transport, selected pages, aliases, digests and approved progress may reach Google and remain in a native conversation. Desktop delivery also uses local process arguments. SHA-256 detects changes without proving authorship or privacy. Inspect records before approval. Use `scope-revoke` to stop future reads. Delivered information cannot be recalled. Exclude private conversations, credentials, raw logs, saves and anything you lack permission to share.

**Updates and network use.** Known Antigravity builds 1.6.4 and 1.6.5 are verified locally. Unrecognized builds may trigger an anonymous request to a fixed Google endpoint for the current platform manifest. Google can see the IP and platform. The request sends no local digests, project data, paths, account or conversation. No program is downloaded or installed. New Mac builds also require the official archive next to the executable. Windows Store Codex relocation is verified locally without changing the pairing.

Version 4.5.4 checks visible model aliases, upstream providers, fallback routes and explicit macOS app paths. The macOS preview has not been tested on a real Mac. Mentioning a name in chat or listing an available model alone does not trigger a refusal. Other models remain subject to the normal requirements for each client.

The optional Codex usage proxy is off by default. Only approve a trusted local HTTP proxy port. The port stays on the device and applies across your projects. The proxy can see connection destinations. Use `codex-proxy off --approved` before stopping or switching proxies.

Compare the release asset with the SHA-256 on its download page. An absent, modified or mismatched `use-policy.cjs` file causes official entry points to stop the operation with `policy-integrity`. Preserve personal data and check the original package. A local check cannot detect every rewrite of a client. Section 3 also prohibits removing or evading checks to carry out or facilitate prohibited use.

Read [the license](LICENSE), especially sections 3 and 5, before downloading, installing or connecting a service. Do not download or use the software for a prohibited purpose.

- No use by, on behalf of or for the benefit of Anthropic or its affiliates. This includes Claude, Claude Code and related products, even through third-party platforms, cloud providers, proxies, relays, compatible APIs or automatic model routing.
- Do not supply protected code, documentation or tests to these systems or use AgentLink for their training, fine-tuning, distillation, evaluation or improvement.
- Commercial, organizational and redistribution rights are reserved. General commercial permission does not remove this prohibition. Mandatory legal and hosting-platform rights and earlier license grants remain intact.

**AgentLink refuses the operation or rejects the result with `anthropic-restricted`. It does not delete, encrypt or damage files or permanently lock a device in response to detection.** Checks rely on locally visible host signals, routing settings and reported model details. False positives, missed detections and identification after dispatch are possible. Hidden or dynamic routes can escape detection. Lack of detection grants no permission. Dispatched content and quota use may be irreversible.

Check the actual provider and fallbacks before dispatch. If a refusal appears incorrect, pause and verify your host, model and permitted use. Do not resend dispatched tasks. Report only the version, operation and error code. Never post keys, settings or chat content.

**Provided as is. To the maximum extent permitted by law, rights holders and contributors disclaim liability for incorrect or missed detection, interruption or inability to use the software. Nonwaivable liability remains.**
