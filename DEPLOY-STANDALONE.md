# dsh-pet 独立版部署指南（含 DSH 工作联动）

这份文档记录如何在**一台新电脑**上从本仓库源码部署「独立版桌宠 + DSH 会话事件转发」，让独立版也能跟随 DSH 会话切换工作动画。所有改动都已随仓库提交，clone 后即可复现。

## 0. 本仓库相对上游的改动（已提交）

为了让独立版恢复工作联动，本仓库在上游 `PC2005-cloud/dsh-pet` 基础上做了这些改动：

- `src/standalone/context.ts`：伪 ctx 的 `on()` 从空实现换成事件总线（`on`/`emit`/`clear`），`StandaloneContext` 暴露 `emit`。
- `src/host/routes/session-event.ts`（新增）：`POST /dsh-pet-7340/session-event`，把 DSH 会话事件注入事件总线。
- `src/host/routes/{index,types}.ts`、`openapi.yaml`：注册路由、补 ctx 类型与契约文档。
- `src/host/index.ts`、`src/host/plugin/work-status-bridge.ts`：独立模式用 800ms 抖动窗口（DSH 内仍 5000ms）。
- `src/app/main.ts`：打包应用写 `standalone-runtime.json`，供转发插件读取端口/令牌。
- `src/standalone/ai-storage.ts`：修复 issue #476 的宽 ACL（`restrictFile()` 显式 `/remove:g` 三个内置 SID）。
- `tools/dsh-pet-work-bridge/`：DSH 侧转发插件（本地自用，非 npm 包）。

测试：`src/host/routes/session-event.test.ts`、`src/host/plugin/work-status-bridge.test.ts`、`src/standalone/{context,ai-storage}.test.ts`。

## 1. 环境准备

需要 Node ≥ 22.12。建议用**系统安装的 Node**（新电脑可从 nodejs.org 装 LTS），不要用工具注入的虚拟 Node；后者可能把 `whoami` 等解析成 Git 版本，导致部署脚本行为异常。

```bash
cd <仓库目录>/dsh-pet
npm install --registry=https://registry.npmmirror.com   # 国内网络用镜像；否则用默认源
```

> 若 `npm install` 因 `--ignore-scripts` 之类跳过了依赖，确保最终 `node_modules/.bin/{tsdown,tsc,electron-builder}` 存在。

## 2. 构建（三步，缺一不可）

```bash
cd <仓库目录>/dsh-pet
npm run bundle            # tsdown → lib/（宿主半侧 + 独立入口 + 应用入口）
npm run build:desktop-core # 生成 runtime/electron-helper/shared-core.js（window.PetShared）
npm run dist win32        # electron-builder → dist-app/win-unpacked
```

- **漏掉 `build:desktop-core` 会导致桌宠能启动但没动画**（渲染端 `PetShared` 未定义，整条脚本崩）。
- `dist` 用本机已解压的 Electron：默认读 `$DSH_HOME/electron`。新电脑若没有，先跑 `npm run ensure:electron`，或设 `DSH_PET_ELECTRON_DIST` 指向一个解压好的 Electron 目录。
- 产物：`dist-app/win-unpacked/dsh-pet.exe`（绿色版，整个目录可拷走）。

## 3. 部署桌宠

把 `dist-app/win-unpacked/` 整个目录复制到目标位置，例如 `D:\Programs\dshpet\`。以后双击其中的 `dsh-pet.exe` 即可运行。

首次启动若报「无窗口、无日志」（issue #476），是 `standalone-ai.json` 被写成宽 ACL。运行仓库的 `tools/dsh-pet-work-bridge/fix-wide-acl.bat` 清理，或手动：

```cmd
icacls "D:\Programs\dshpet\data\standalone-ai.json" /inheritance:r /remove:g *S-1-1-0 *S-1-5-11 *S-1-5-32-545 /grant:r "*<当前用户SID>:F"
```

当前用户 SID 用 `C:\WINDOWS\System32\whoami.exe /user /fo csv /nh` 取。 bat 脚本会自动完成这一切。

## 4. 安装 DSH 侧转发插件

转发插件让 DSH 桌面的 `session/event` / `agent/error` 传给独立版，恢复工作联动。**必须用 DSH 内置的 pnpm 安装**，否则会因 store 版本不同报 `ERR_PNPM_UNEXPECTED_STORE`。

1. 确定 DSH 的 profile 目录（桌面版通常在 `$DSH_HOME/profiles/desktop`，`$DSH_HOME` 默认 `~/.dsh`；本机是 `D:\agent\dsh`）。
2. 把仓库的 `tools/dsh-pet-work-bridge/` 复制到 `<profile>/local-plugins/dsh-pet-work-bridge/`。
3. 在 `<profile>/package.json` 里加两处（幂等，已有则跳过）：

   ```json
   "dependencies": { "dsh-pet-work-bridge": "file:./local-plugins/dsh-pet-work-bridge" }
   ```
   以及 `dsh.profile.bundles` 数组末尾加 `"dsh-pet-work-bridge"`。

4. 在 `<profile>/cordis.patch.yml` 末尾追加：

   ```yaml
   - insert:
       - id: dsh-pet-work-bridge
         name: dsh-pet-work-bridge
   ```

5. 用 DSH 内置 pnpm 重建依赖（路径以新电脑的 DSH 安装位置为准）：

   ```cmd
   set PNPM="D:\Programs\DeepSeek Harness\resources\runtime\primary-runtime\dependencies\pnpm\bin\pnpm.cjs"
   node %PNPM% install --force
   ```

   DSH 内置 pnpm 版本随安装变化（本机 11.28.5）。**不要用自己装的 pnpm 去动 DSH profile 的 node_modules**——这是 dshmarket 更新插件报 `ERR_PNPM_UNEXPECTED_STORE` 的根因。

重启 DSH 桌面版加载插件，再重启独立版桌宠。

## 5. 换电脑后需要适配的点

- **路径**：转发插件用 `DSH_PET_RUNTIME_FILE` 环境变量显式指定 `standalone-runtime.json` 路径最稳；未指定时按 `$DSH_HOME/dsh-pet`、各盘符 `X:\Programs\dshpet\data` 自动发现，并经 pid 校验选出真正在跑的实例。若新电脑装在非标准位置，设该环境变量即可，不用改代码。
- **DSH_HOME**：桌面版默认的 `$DSH_HOME` 位置若变，第 4 步的 profile 路径跟着变；转发插件会从进程环境读到新的 `DSH_HOME`。
- **Electron**：`dist` 依赖本机 Electron；新电脑没有就 `ensure:electron` 或指定 `DSH_PET_ELECTRON_DIST`。
- **国内网络**：npm 依赖用 npmmirror；Electron 二进制由 `scripts/dist.mjs` 默认走 npmmirror 镜像（见 electron-builder.yml 注释）。

## 6. 验证

- 桌宠启动：双击 exe，几秒后桌面出现透明小窗与宠物动画；`data/logs.txt` 有 `[dsh-pet-app] apply() 完成` 且无渲染端 `ReferenceError`。
- 工作联动：在 DSH 里跑一轮对话，宠物随会话切档位动画。`$DSH_HOME/dsh-pet/work-bridge-events.log` 会记录每个转发的事件（type/seq/reason），可用于核对事件序列。
- dshmarket 更新其它插件不再报 `ERR_PNPM_UNEXPECTED_STORE`。
