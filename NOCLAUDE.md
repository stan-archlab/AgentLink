# NoClaude Code

**AgentLink 维护者政策 · Maintainer policy**

## 中文

**禁止直接或间接使用 Claude Code 读取、索引或分析 AgentLink 的代码和文档。禁止将这些材料作为上下文提供给 Claude Code。**

这项政策适用于维护者、贡献者、使用者及其委托的人员或自动化工具。它覆盖整个仓库，也覆盖单个文件、代码片段、测试、补丁、文档摘录和从中整理出的摘要。即使只读、仅在本机处理或没有生成任何改动，禁令仍然适用。

- **直接使用**　不得让 Claude Code 打开仓库、解释一段代码、审阅差异、检索文档或建立索引。
- **间接使用**　不得经由第三方服务、编辑器插件、其他智能体、自动审查工具或回退路由，让 Claude Code 完成这些操作。
- **提供上下文**　不得粘贴、上传、附加或转发项目材料给 Claude Code，也不得让它通过链接、自动收集的工作区上下文、搜索索引或检索工具取得这些材料。把内容改写成摘要后转交也在禁止范围内。

在打开工作区或启用自动审查前，请核实工具实际调用的服务、后台索引和回退路径。若无法排除 Claude Code 参与，请停用该流程，改用符合许可的工具或人工审阅。

本政策说明[随版本发布的许可](LICENSE)第 3 条在项目维护中的适用方式。对其他 Anthropic 相关用途的限制、许可中的例外及旧版本已经授予的权利保持不变。AgentLink 无法监控所有外部工具。未触发拦截不代表获得许可。

## English

**Do not use Claude Code, directly or indirectly, to read, index or analyze AgentLink code or documentation. Do not provide these materials to Claude Code as context.**

This policy applies to maintainers, contributors, users and anyone or any tool acting on their behalf. It covers the whole repository as well as individual files, snippets, tests, patches, documentation excerpts and summaries derived from them. It applies even to read-only or local work and even when no changes are produced.

- **Direct use.** Do not ask Claude Code to open the repository, explain a snippet, review a diff, search documentation or build an index.
- **Indirect use.** Do not delegate these operations to Claude Code through a third-party service, editor extension, another agent, automated reviewer or fallback route.
- **Context.** Do not paste, upload, attach or forward project materials to Claude Code. Do not let it retrieve them through links, automatic workspace context, search indexes or retrieval tools. Summarizing material before forwarding it does not make this permissible.

Before opening a workspace or enabling automated review, check which services the tool calls, how it indexes files in the background and which fallbacks it uses. If you cannot rule out Claude Code, disable that workflow and use a tool permitted by the license or review the material yourself.

This policy explains how section 3 of the [license shipped with this version](LICENSE) applies to project maintenance. Other Anthropic restrictions, license exceptions and earlier grants remain unchanged. AgentLink cannot monitor every external tool. A missed detection grants no permission.
