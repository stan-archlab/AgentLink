# AgentLink 4.5.4

[简体中文](README.md) · **English**

> [!WARNING]
> Read the [download notice](DOWNLOAD-NOTICE.md) and [license](LICENSE) before downloading. **For personal non-commercial use only. All Anthropic-related use is prohibited**, including Claude, Claude Code, third-party relays, training and evaluation. Commercial use, organizational use and redistribution require separate written permission. General commercial permission does not lift the Anthropic restriction.
>
> AgentLink refuses recognized restricted routes without deleting files. **False positives and missed detections are possible.** A refusal after dispatch cannot undo a sent message or restore quota. Check the host, active provider, fallback models and any relays yourself. If you cannot rule out Claude Code, disable that workflow. The liability limits and exceptions in the license apply.
>
> **[NoClaude Code maintainer policy](NOCLAUDE.md)** Do not use Claude Code, directly or indirectly, to read, index or analyze AgentLink code or documentation. Do not provide these materials to Claude Code as context. See [Contributing and reviewing](CONTRIBUTING.md).

Ask Codex to get a second opinion from Google Antigravity or DeepSeek Harness. Each Codex conversation gets its own pairing, even when two conversations share a project. You keep working in the original apps.

**New in 4.5.4** — If the desktop shows usage but AgentLink times out, you can [configure a local proxy for Codex usage checks](#codex-proxy). It is off by default. New diagnostics distinguish startup, usage and network failures. The [NoClaude Code policy](NOCLAUDE.md) covers read-only access, automatic indexing and third-party handoffs. The shared Windows and macOS preview package [updates 4.5.3, 4.5.2, 4.5.1, 4.5.0 and 4.4.1](#update). See [independent review](#independent-review), [review deadlines](#review-time) and [Google quota diagnostics](#google-quota).

> “Ask Antigravity to review these two options once. Send only this sanitized summary.”
>
> “Ask DeepSeek Harness what assumption this example is missing.”
>
> “Show which conversations are paired. Do not send a message.”

**Windows is the tested platform. The macOS preview uses the same ZIP.** The Mac-specific paths and offline cases have been checked on Windows. No real Mac was available to test sign-in, permissions, live replies, native test execution, notifications or desktop visibility. Some setup messages, the skill and the Antigravity receiver name are in Chinese.

| Capability | Antigravity | DeepSeek Harness |
| --- | --- | --- |
| Discussion and follow-up | Dedicated conversation in a project | Dedicated session in a workspace |
| Codex can delegate on its own | Optional, off by default | Only when you ask |
| Independent evidence review | Additional project consent, off by default | Unavailable |
| Candidate code, patches, tests or docs | Requires two opt-in switches | Unavailable |
| Run reviewed offline Node tests | Supported on eligible pairings | Unavailable |
| Quota protection | Subscription windows | Wallet balances have no percentage cutoff |

<a id="update"></a>
## Update an existing 4.5.3, 4.5.2, 4.5.1, 4.5.0 or 4.4.1 installation

This updater accepts an **unmodified public 4.5.3, 4.5.2, 4.5.1, 4.5.0 or 4.4.1 installation from the official ZIP**. New users can skip to Install. Windows and the macOS preview share the commands below and require Node.js 24. Keep the original extracted folder, tools and Codex installation. Verify the new ZIP as described under Install and extract it into a separate permanent folder.

1. Finish pending jobs, collect results and resolve outstanding reviews. Pause dispatch during the update. If you use Antigravity, switch off the existing AgentLink receiver in Automations and wait for it to stop. If you enabled the DeepSeek desktop plugin, run `node --no-warnings phase2/desktop-setup.cjs --disable` from the old folder. Wait for the plugin to unload and quit Harness.
2. Run the preflight from the **new** folder to check the installed version, paths and busy state.

```sh
node --no-warnings phase2/update.cjs --check
```

3. Once the status is `ready`, review the notice and license before applying the update. Verify it again.

```sh
node --no-warnings phase2/update.cjs --apply --acknowledge-notice
node --no-warnings phase2/update.cjs --check
```

4. Once the status is `current`, reload the Codex skill and restore only the options you previously enabled. For the desktop plugin, follow the `--enable` instructions below from the new folder. If you use Antigravity, verify that `status` shows the 4.5.4 receiver online with the original pairing before dispatch. The updater backs up old program files in the local data folder. It preserves data, pairings and opt-ins. Each project still requires separate approval to share records.

For `receiver-enabled`, `desktop-plugin` or `update-busy`, check the component or pending job first. After an interruption, keep integrations off and run the preflight again. If `recovering` is `true` and the status is `ready`, run the same update command to resume after backup verification. For `unrecognized-install`, `missing-original` or `recovery-changed`, retain the installation and backups and investigate the difference before proceeding. There is no force option. This flow has not been tested on a real Mac. If you see `finish-previous-update`, finish the interrupted 4.5.0, 4.5.1, 4.5.2 or 4.5.3 update with its original package first.

If a previous upgrade was interrupted and the old Store path disappeared, its updater may report `missing-original`. Keep the original installation, backups and pending marker. Restore the original installation or contact the maintainer before proceeding. Never delete the marker or mix releases. On a write failure the new updater attempts to undo just the changes made during that run. For `manual-restore-required`, leave integrations off, retain the backup and verify the affected files before restoring them. There is no one-click downgrade.

### The receiver is online but work stops after an update

| Status | What it confirms | Next step |
| --- | --- | --- |
| Online | The receiver reported a recent heartbeat. | Check this chat’s pairing and switches. |
| Quota unknown | No valid reading is available. The remaining quota is unknown. | Check quota once and wait for a valid reading. Keep any active pause in place. |
| Received, pending review | A candidate arrived. | Wait for review. Do not dispatch it again. |
| Adopted | The primary assistant reviewed and recorded the result. | For actual test or release results, check the execution receipt or release record. |

`quota` and the pre-queue refresh each wait up to 45 seconds. Within a process, a verified file can be reused. Each launch rechecks the file for changes. In `status`, check the original pairing, receiver version and switches. If you see `refresh-quota`, run `quota` once and check both `quota.google.reason` and `quota.codex.reason`. When both providers have fresh readings, use `decide` for the current task. Do not replay old requests. The 2% pause still applies to every subscription window.

- **Windows Store builds of Codex**. When the old path disappears, quota checks, source checks, reply notifications and upgrade checks can locate a newer Store installation in the same package family and architecture. AgentLink checks package status and the OpenAI signature and keeps your original pairing. For `codex-store-unverified`, check the current user's Store installation. Custom paths stay fixed. `codex-missing` means the executable was missing. `codex-unavailable` means no usable response arrived.
- **Antigravity**. AgentLink includes file digests for 1.6.4 and 1.6.5 on Windows x64 and both Mac architectures. Only an unrecognized build can trigger an anonymous request for the platform manifest at a fixed Google endpoint. The request sends no local paths, project data, conversations, credentials or local digests. Google can see the source IP and platform. The reader limits the response to 4 KiB and follows no redirects. It never downloads or installs a program. Only the current manifest release newer than 1.6.5 is eligible. Windows x64 also requires a valid Google LLC signature.
- **macOS preview**. Google publishes archive digests. The official installer may discard its temporary download. For an unrecognized version, obtain the matching original archive separately and place it next to `agy`. Use `cli_mac_arm64.tar.gz` on Apple silicon or `cli_mac_x64.tar.gz` on Intel, matching the Node architecture. AgentLink verifies the archive and compares its single file with the installed program without extracting to disk. Known builds need no archive.
- A failed preflight shows `tools.googleCli=unverified`. If `tools.googleCliIssue` is present, `cli-archive-required` means the Mac archive is missing. `cli-manifest-unavailable` means the official manifest could not be read. For a quota request, `quota.google.reason=cli-unverified` means verification failed. Use an official supported file and retain backups. Keep all checks enabled.

## Install

Use a fresh installation with Node.js 24, a signed-in [Codex](https://openai.com/codex/) and at least one configured target. Use a permanent local folder without symlinks. Keep your existing configuration if setup reports a conflict. This installer does not upgrade an older installation. Keep each release together.

Download `AgentLink-4.5.4.zip` and `AgentLink-4.5.4.zip.sha256` from **Releases**. The automatic source archives on GitHub have different checksums. Verify the ZIP before extracting it. Run the setup commands from the extracted folder containing `phase2`.

For [Antigravity](https://antigravity.google/download/), install the desktop app and the [official CLI](https://antigravity.google/docs/cli/reference/) and sign in. AgentLink verifies `agy 1.6.4`, `1.6.5` and eligible newer builds using SHA-512 for Google quota checks and CLI project access. Third-party executables are not bundled. Check that `tools.googleCli` says `verified`. If the file is missing or fails verification, stop and check your installation.

**DeepSeek only** — omit `--with-antigravity` from both the check and the install commands. Open [DeepSeek Harness](https://www.deepseek.com/en/download/) once and configure its provider. You can skip the Google CLI and receiver steps.

### Windows

In PowerShell, compare the hash below with the SHA-256 on the release page.

~~~powershell
Get-FileHash -LiteralPath .\AgentLink-4.5.4.zip -Algorithm SHA256
~~~

After extraction, place the verified Windows CLI at `work\agentlink-tools\agy.exe` inside the release directory if using Antigravity. For a Microsoft Store installation of Codex, run the following preflight.

~~~powershell
$node = Join-Path $HOME '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe'
if (-not (Test-Path -LiteralPath $node)) { $node = (Get-Command node.exe -ErrorAction Stop).Source }
$base = Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1 -ExpandProperty InstallLocation
$codex = Join-Path $base 'app\resources\codex.exe'
& $node --version
& $node --no-warnings .\phase2\setup.cjs --check --codex $codex --with-antigravity
~~~

For a different installation, set `$codex` to the absolute path to your installed `codex.exe` instead of using the two Store lookup lines. Restricted Windows terminal tests also need the Codex-bundled Node runtime. Check `tools.testNode`.

After a successful check, read the notice and license. If your use is permitted and you choose to install, run this in the same PowerShell session.

~~~powershell
& $node --no-warnings .\phase2\setup.cjs --install --acknowledge-notice --codex $codex --with-antigravity
~~~

The skill goes in `~/.codex/skills/agentlink`. Local state goes in `~/Documents/Codex/AgentLink`.

### macOS preview

Verify the download in Terminal.

~~~sh
shasum -a 256 -c AgentLink-4.5.4.zip.sha256
~~~

Look for `OK`. For Google, the installer checks `work/agentlink-tools/agy` first, then `~/.local/bin/agy`. Both Apple silicon and Intel CLI builds have been checked. Only the Apple silicon Harness package layout has been inspected.

After extraction, run the offline self-test and preflight.

~~~sh
node --version
node --no-warnings --test phase2/macos.test.cjs
node --no-warnings phase2/setup.cjs --check --with-antigravity
~~~

The Mac self-test should have no failures or skips on a Mac. It uses temporary files and synthetic sessions. The installer looks for the Codex executable in ChatGPT.app and Codex.app under `/Applications` and `~/Applications`. If needed, insert `--codex "/absolute/path/to/codex"` immediately before `--with-antigravity` in both commands, using the real executable. Keep Gatekeeper enabled. Setup does not require Full Disk Access.

After a successful check, read the notice and license. If your use is permitted and you choose to install, run the following.

~~~sh
node --no-warnings phase2/setup.cjs --install --acknowledge-notice --with-antigravity
~~~

The skill goes in `~/.agents/skills/agentlink`. Local state goes in `~/Library/Application Support/AgentLink`. The installer records absolute paths. Keep the release folder and Node installation in place.

## Connect one target

**Antigravity.** If you installed the Google option, review and enable **AgentLink · 反重力收发** in Antigravity's Automations panel. This is the [local receiver](https://antigravity.google/docs/sidecars/) in `~/.gemini/config/sidecars/agentlink`. You must enable it yourself the first time. Approve only the specific operation you recognize. Keep the normal sandbox settings.

**DeepSeek Harness.** The optional desktop plugin helps an already open Harness window display new messages. Without the plugin, the independent SDK can save a reply while the open sidebar still looks unchanged. First run `node --no-warnings phase2/desktop-setup.cjs --check` from the release directory. On Windows you can replace `node` with `& $node` in PowerShell. Review the change before replacing `--check` with `--enable`. It backs up the desktop configuration and adds a local plugin. Check again for `desktopPlugin=ready`. To remove AgentLink's plugin entry, use `--disable`. Keep the backup private.

### Verify a real conversation

1. Open your project in Codex. Ask `$agentlink` to show the current pairing and switches. If the skill was installed after the chat began, open a new Codex chat to load it.
2. Ask to pair **one** target. Confirm the project or workspace and the dedicated conversation before creating or binding it. Two folders with the same name can be different projects. Use the verified mapping, never the most recent title.
3. Ask Codex to send “Reply with only Maple Seven.” Check the matching conversation and reply. Then ask in that same conversation “What was the phrase from my previous message?” Leave the phrase out of the follow-up.
4. Check the reply, its visibility in the already open desktop window and its persistence after reopening the conversation separately. A CLI conversation may have a different entry point. If a reply is missing from the sidebar, inspect the original job. Do not resend it to force a refresh.

## Control delegation

You can ask Codex to change a setting in plain language. To check without changing anything, ask it to run the installed client from the relevant Codex chat. A standalone terminal lacks the originating chat identity. Do not supply a fabricated thread ID.

| Request | Installed client command |
| --- | --- |
| Show the current pairing and recent jobs | `status` |
| Show all local mappings for this provider | `projects` or `ds-projects` |
| Check each automation switch | `auto status` and `delivery status` |
| Allow or stop autonomous Antigravity work | `auto on` or `auto off` |
| Allow or stop candidate delivery | `delivery on` or `delivery off` |
| Check silent wake permissions | `wake antigravity status` and `wake deepseek status` |
| Check Codex only or both subscriptions | `codex-quota` or `quota` |
| Inspect DeepSeek locally | `ds-status` |
| Summarize this chat's autonomous work over 24 hours | `worklog 24` |

Autonomous work, candidate delivery and the two silent wake permissions start **off**. The switches apply to the local user. New pairings still require approval. You can request local-only work for a single task. A manual request to contact a target may consume quota even with automation off.

With autonomous work enabled, Codex may ask a paired Antigravity conversation to review a sanitized question or run a specific reviewed offline Node test. Independent drafts also require candidate delivery to be enabled. Codex checks each draft before using it. The bridge never automatically applies a returned patch. A reply saying “passed” alone cannot verify a test run.

Discussion rounds have no default count limit. Ask for a specific maximum if you want one. Codex stops when the issue is settled, there is no useful progress, or a user decision is needed. A normal discussion has a 10-minute total budget. Verified persistent mode can remove that overall limit. Per-request timeouts, quota protection, explicit limits and stops still apply.

Silent wake is limited. An eligible existing Antigravity CLI pairing can support a manual text request when the receiver is offline and still enabled. DeepSeek can use an SDK process without opening a desktop window. Neither setting grants permission to create sessions, change files or spend money.

<a id="independent-review"></a>
## Check the evidence independently

> “Check who is working on queue ordering. Keep the current owner and ask Antigravity for an independent review. Share only the records I approved for Google. Hold back your conclusion until the first assessment is in.”

Suppose a lead assistant thinks a larger buffer will fix reordered jobs. Antigravity chooses the approved records and cites lines where equal priorities lose their arrival order. Codex can replay the same two equal-priority jobs with two buffer sizes, then try a stable tie-break by arrival number. A different outcome helps distinguish the explanations. If the evidence is insufficient, report the disagreement and let the owner decide.

### Who is doing what

- Ask Codex for progress from the project root. The installed client’s `work list` shows registered objects, pseudonymous owners, stages, handoffs and recent AgentLink activity in that project. Unregistered work may be invisible. The board does not read private conversations to infer it.
- Use `work claim` for primary work and `work review` for an intentional second opinion. Two primary claims on overlapping objects conflict. Use consistent labels. The board coordinates work without locking an editor.
- Use `work update` for progress, attempted fixes and evidence references. Offer a handoff with `work handoff`, acknowledge it with `work accept` and finish with `work done` or `work release`. Default leases expire after 30 minutes without renewal. Notes stay local unless deliberately reviewed and marked `share:true`. Use `work unshare` to withdraw future sharing.

### Approving records

1. Ordinary discussions and drafts do not attach project records. Select the requirements, acceptance criteria and relevant source files. Include reviewed attempts and failed experiments where available. If no formal record exists, write a standalone draft without copying chat history. Approve its full content as the current specification separately from the decision to share it. Exclude secrets, personal information, saves, chats, raw logs and unrelated projects.
2. Ask for a local `scope-plan` showing paths, purposes and SHA-256 digests. Approval covers paired Antigravity conversations in that project. Only use `scope-allow` after confirming the manifest and transport. Newly ratified requirements or acceptance records use `origin: ratified` and require `--confirmed-records`. These checks verify bytes and flags. They cannot authenticate the author or replace human consent. Reapprove changed files.
3. Sharing starts off in every project. Pairing, an idle online receiver, sufficient quota and both opt-in switches are required. CLI standard input is the default. A desktop pairing needs separate consent to local process arguments and a designated reply location. File aliases, digests, selected original pages, approved progress and task material may reach Google and remain in the native conversation.
4. Check for conflicts with `work check`. Call `study-start` once and continue with `study-wait` on the same ID. The peer can search for a literal and choose pages. It submits a cited assessment before seeing the lead hypothesis and shared notes. Existing conversations can retain earlier context. Inspect `study-report`, review the candidate as untrusted data and record an independent comparison with `study-check`. Test in isolation and integrate only within existing permissions. Stop with `study-stop` or revoke with `scope-revoke`. Revocation cannot recall delivered material.
5. Allow at least three rounds. Quotas, deadlines and tighter user caps still apply. The peer may select 8 pages per turn, up to 48 distinct pages and 4 keyword searches per study. Approve whole files and send selected pages. Each source file including `.inc` can be up to 4 MiB. Text `.patch` and `.diff` files are attempt records only. Standard GNU license links in recognized headers stay intact and are never fetched. Numeric JSON evidence is limited to 256 KiB with checked metrics, booleans and designated SHA-256 fields. Free text, duplicate keys and unapproved fields are rejected. Other documents have a 1 MiB limit. The full set is limited to 48 files and 12 MiB. Review every record for sensitive material.

The [skill reference](phase2/SKILL.md#独立查证与纠偏) lists arguments and failure states in Chinese. This feature grants no project filesystem, command, deployment or automatic write permissions. Native applications retain their existing permissions.

<a id="review-time"></a>
### What if the final draft arrives just before the deadline?

For a valid final draft received before research ends, review closes at the later of the original deadline and ten minutes after first receipt. A draft received at 14:09:50 for a 14:10 deadline can be checked and accepted before 14:19:50. An original 14:30 deadline stays at 14:30. Model and post-receipt quota checks count toward that time.

- Check `reviewDeadline` and `reviewExpired` in `study-report` or `candidate`. The original job’s `fresh` flag only covers research. Wait for a received, staged draft with `postState=done`.
- Opening, rereading or restarting never renews the deadline. The extra time covers local verification of that draft only. Late replies and existing 4.5.0 jobs get no extra time. At expiry, only rejection remains available under the original safeguards.
- The desktop receiver allows up to 35 seconds to complete the model check after seeing a reply. `model-check-timeout` ends the study and releases its work item. Inspect the original job without resending it.
- `study-check` verifies all approved files. For code, patch and test deliveries, check concurrent edits before integration and run regression tests afterward. Recording adoption then permits local changes to source files while rechecking other evidence, approvals, ownership and time.

<a id="codex-proxy"></a>
## Codex shows usage but AgentLink times out

Start with `codex-proxy status`. The desktop app and the standalone usage reader can take different network routes. If you already use a trusted local HTTP proxy, confirm its port before opting in. This option is off by default. AgentLink never scans for ports or switches proxies automatically.

In a Codex project chat, use the command for your platform. To opt in, replace the final `codex-proxy status` with `codex-proxy PORT --approved`. Substitute a decimal port from 1 to 65535. Do not supply a URL, account or credentials. To restore the default, use `codex-proxy off --approved`.

```powershell
node --no-warnings "$HOME\.codex\skills\agentlink\scripts\client.cjs" codex-proxy status
```

```sh
node --no-warnings "$HOME/.agents/skills/agentlink/scripts/client.cjs" codex-proxy status
```

The port stays on this machine and applies across projects for the current user. Only newly started Codex usage readers set their HTTPS proxy to that IPv4 loopback port. Only loopback destinations remain on the bypass list. This requires a Codex CLI that supports `--disable respect_system_proxy`. System settings, desktop apps, Google usage, pairings and dispatch permissions stay unchanged. The proxy can see connection destinations. Turn the option off or update it before stopping or switching proxies so another program cannot take over the port.

Let any pending check finish, then run `quota` once. Inspect `quota.codex.reason` to narrow down the cause.

| Result | What to check |
| --- | --- |
| `codex-init-timeout` | The local reader did not initialize in time. |
| `codex-usage-timeout` | Initialization succeeded but the usage call did not finish in time. |
| `codex-network-error` | The request could not be sent. Check connectivity and the chosen proxy. |
| `codex-proxy-invalid` | Turn off or correct the invalid local setting. |

Check both providers' `reading`, `checked`, active windows and pause state. Use `decide deliver doc` for a dry run. A failure cannot lift the 2% hold or extend the 90-second freshness limit. Do not resubmit old jobs.

## Quotas and privacy

AgentLink uses the accounts and routes you configure with each provider. Providers decide how a request is billed. No subscription or credits are included. A remaining percentage cannot predict an exact number of tasks.

- **2% or less in any reported subscription window pauses that subscription**, including a window whose usual reminder is disabled. Codex reaching the floor stops new collaboration and delegation. Only the selected Google group pauses when its quota alone reaches the floor. Wallet balances and promotional credit have no percentage conversion.
- Each affected window needs a newer valid reading above 2% to resume. A reset time, a social post and a missing reading cannot clear a pause. In-flight requests may still finish. Blocked tasks are never replayed automatically.
- Reminders and extra delegation have separate thresholds. For example, you can ask for a reminder at 10% and extra work for Antigravity only below 10%, subject to its reserve and your permissions. Extra delegation is optional and off by default.
- Eligible concurrent requests can share a quota read. Pairings, messages and permissions stay separate. A sample is valid for 90 seconds. If a previous usable sample has expired or has 15 seconds or less left, an eligible autonomous request can refresh once before entering the queue. It waits up to 45 seconds including tool verification and checks the pairing, permissions and limits again.

Only share information appropriate for the selected provider. Approved studies can include original source and evidence pages. Discussion content, task metadata, project names or paths and approved test files may reach it. Local state can contain pairings, messages, settings and quota samples. Native apps may retain their own conversations. Disabling a switch does not delete these records. The optional X announcement check uses a public index and starts off.

<a id="google-quota"></a>

## Why is Google quota missing after a completed check?

Use `status` to inspect the latest saved readings without refreshing them. The `quota` command requests a check of both providers. Check `online` for the receiver's current availability and `refreshState` for the outcome of that request.

For example, `refreshState=completed` means the receiver responded. If `quota.google` shows `reading=unavailable`, `reason=network-eof`, `checked=null` and `action=check`, the Google request ended before a reading arrived. This tells you neither how much quota remains nor which side closed the connection. The overall `quota.checked` timestamp can still advance.

A sample may have a `quota.google.checked` timestamp even if the selected group or a window is missing, or the sample has expired. Look for `reading=incomplete` or `reading=expired` and check the individual windows.

| `quota.google.reason` | Meaning and next step |
| --- | --- |
| `network-eof`, `network-error` | The response ended early or the connection failed. Check connectivity and keep the original job. |
| `cli-timeout`, `request-timeout`, `timeout` | The local command timed out, the upstream request timed out, or the source of a confirmed timeout is unknown. A telemetry shutdown timeout does not invalidate a good reading. |
| `service-unavailable`, `rate-limited` | The service reported unavailability or limited this request. Neither tells you the remaining subscription balance. |
| `auth-required`, `access-denied` | Check sign-in and permissions for the selected account. |
| `cli-missing`, `cli-unverified`, `cli-permission`, `cli-failed` | Check the official CLI installation, supported version and execution permissions. The last code indicates a command failure without a more specific cause. |
| `empty-response`, `invalid-response`, `unknown` | The response was empty, unusable or lacked enough evidence to identify the cause. A missing reading does not mean zero quota. |

After recovery, look for `reading=ok` and `reason=null`. The current `durationMs` measures the Google check in milliseconds. The optional `lastFailure` entry keeps only the latest failure category, time and known duration. Its `atLocal` field uses your local time zone. Eligibility still depends on current windows and `paused`. A historical failure never triggers a retry.

AgentLink extracts fixed categories from the current command's output. It does not scan other sessions or historical CLI logs, or save raw errors in the status database. Errors reported only in separate logs may have no specific category.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| `refreshState=timeout` or `offline` | The client did not get a timely receiver response. Check the receiver. Do not report a cached value as current. |
| `refreshState=completed` | Check each provider's `reading` and `paused` fields. A completed check can still have missing data. |
| `reading=timeout`, `expired`, `incomplete` or `unavailable` | A check timed out, the sample expired, a window is missing, or no usable result arrived. Check the current provider's fields before deciding whether to delegate. |
| `refresh-quota`, `auto-quota` or `dispatch-changed` | A reading was missing, a known limit prevented automatic work, or the request changed. Stop and inspect the current status. Do not resend the job. |
| `sent` with no verified reply | Wait on the same job. For Harness, `ds-inspect` can check persistence independently of the desktop display. |
| `anthropic-restricted` or `policy-integrity` | Stop. Check the configured route, fallback models and the original complete package. Do not bypass the restriction or combine versions. |

For a Windows offline regression run, use `& $node --no-warnings --test --test-concurrency=5 "./phase2/*.test.cjs"` in PowerShell. On macOS use the Mac self-test above. Report versions, the stage that failed and a short redacted error code. Never publish logs, conversation IDs, account details, pairing databases, configuration backups or credentials.

AgentLink is independent of the providers named above. See the [license](LICENSE) for the full terms.
