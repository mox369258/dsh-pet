# FORK-CHANGES.md — 本 fork 与上游的差异台账

本仓库是 `PC2005-cloud/dsh-pet` 的长期个人分叉（`mox369258/dsh-pet`），**不向上游提 PR**。
本文件记录每项本地改动的性质、是否可以提 issue、上游一旦合入同款功能时怎么处理。

## 约定

- 分支：只维护 `main`；同步上游用 `git merge origin/main`，不用 rebase、不开分支。
- 发布锚点：每次同步并验证后打 tag `personal-YYYYMMDD-HHmm`（同步脚本自动打）。
- 对上游只提 **issue**（问题现象 / 需求 + 验收标准），不贴私有实现。
  草稿：`ISSUE-local-config-acl.md`（纯 bug，可提）、`ISSUE-tts-windows-azure.md`（含实现，提之前需裁剪成需求版）。
- 上游若做了同款功能：**二选一，优先切上游实现**——删本地对应新增文件与接线，复跑测试，别让两套实现并存。

## 改动台账

| 改动 | 类型 | 提交 | 上游 issue | 上游状态 | 涉及文件 | 上游若实现后的动作 |
|---|---|---|---|---|---|---|
| 独立版恢复 DSH 工作联动（`session/event` 转发 + `work-status-bridge`） | 本地功能（依赖自写转发插件） | `be68cf4` | 不提（插件私有） | — | `src/host/routes/session-event.ts`、`work-status-bridge.ts`、`routes/*`、`app/main.ts` | 永久本地维护 |
| 宽 ACL 启动失败修复（`restrictFile` 清宽 ACE） | 通用 bug 修补 | `be68cf4` | `ISSUE-local-config-acl.md` 待提 | 待提 | `src/standalone/ai-storage.ts`、`ai-storage.test.ts` | 上游修了 → 摘掉对应 hunk；注意 `be68cf4` 还含上一行的联动改动，需手工摘 |
| `deepseek-asr` 的 BlobPart 用 `audio.slice()` 兼容 TS 5.7+ | 通用小修 | `409742c` | 可提 | — | `src/host/voice/builtin-deepseek-asr.ts` | 上游修了 → 摘掉 |
| Windows 内置 TTS（`windows-tts` / 慧慧桌面） | 本地功能 | `8c7908a` | `ISSUE-tts-windows-azure.md` 需求版待提 | 待提 | `src/host/voice/windows-tts.ts`、`builtin-windows.ts`、`synth-error.ts`、`host/index.ts`、`plugin/setup.ts`、设置页/配置/`openapi.yaml` | 上游做了 → 删本地 provider，接线改上游 |
| Azure 语音（`azure` provider，独立模式本地存 key/region） | 本地功能（含 API 凭据存储） | `8c7908a` | 不提（API 语音服务风险） | — | `src/host/voice/azure.ts`、`builtin-azure.ts`、`ai-config.ts`、`settings*.ts`、`settings-page/script/ai.ts`、`ai-storage.ts`、`ai-provider/*`、`context.ts`、`llm-facade.ts`、`openapi.yaml` | 本地维护；若上游做了同名能力，注意别双份注册 |
| DSH 转发插件 `tools/dsh-pet-work-bridge` | 私有 | `be68cf4` | 不提 | — | `tools/dsh-pet-work-bridge/*` | 永久本地维护；DSH 事件协议变了要跟着改 |
| 部署文档 / 推送指南 | fork 专属 | `be68cf4`、`72a23d5` | 不提 | — | `DEPLOY-STANDALONE.md`、`GITHUB-PUSH.md`、`.gitignore` | 永久本地维护 |

## 日常维护流程

1. **常规同步**：双击 `sync-upstream.cmd`（仓库根目录）。
   - 脚本做：`git fetch origin` → 判断有无上游新提交 → 分析上游改动与本地改动是否重叠 → `git merge origin/main` → 跑 `npm run typecheck` + `npm test` → 成功打 tag 并推 `myfork`。
   - 任何一步失败（工作区脏、fetch 断网、合并冲突、测试失败）都会**自动回退到合并前**并提示「需要助手」，不会留下半合并状态。把窗口文字（或 `sync-upstream-last.log`）发给助手。
2. **脚本跑完后代码已合并，但正在运行的桌宠还是旧版**。要生效需重新构建并部署（找助手做，流程见 `.workbuddy/memory/MEMORY.md`）。
3. **这些时候直接找助手，不要只跑脚本**：
   - 脚本提示「需要助手」；
   - 上游大版本升级（如 0.5.x）或改了核心结构；
   - 脚本列出「上游改动与本地改动有重叠文件」且看起来与上面台账的功能重复；
   - 上游 issue 被采纳/关闭，或多条 issue 有回复；
   - 上游改了 DSH 事件协议（`session/event` 等），可能影响 `tools/dsh-pet-work-bridge`；
   - 需要回滚到某个 `personal-*` tag。

## 回滚与备份

- `git tag -l "personal-*"` 查看已验证过的版本锚点。
- 部署备份：`E:\Program\dsh-pet-backup-20261218\`（2026-12-18 上一版 data、exe、app.asar、DSH 启动脚本）。
