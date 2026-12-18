# 推送改动到自己的 fork（mox369258/dsh-pet）

## 当前状态（2026-12-18）

- 本机已安装 GitHub CLI v2.108.0：`C:\Users\MQX\AppData\Local\gh-cli\bin\gh.exe`（已加入用户 PATH）。
- 代码已推送到 `mox369258/dsh-pet` 的 `main`：`be68cf4`。
- 本机 git 直连 github.com 走环境变量代理 `127.0.0.1:15175` 会 502；走系统 WinINET 代理 `127.0.0.1:26561` 可通。推送命令：

  ```bash
  git -c http.proxy=http://127.0.0.1:<WinINET端口> -c https.proxy=http://127.0.0.1:<WinINET端口> push myfork main:main
  ```

  端口从「设置 → 网络和 Internet → 代理 → 手动设置代理」的地址取得，或用 `gh` 登录后走其凭据桥（`gh auth setup-git`）。

## 换电脑时：从零开始

本机网络无法直连 github.com（502），GCM 拿不到凭据，所以推送需要你**在新电脑上**装好 GitHub CLI 并登录。下面是从零开始的完整步骤。

## 1. 安装 GitHub CLI（新电脑）

Windows 用 winget：

```powershell
winget install --id GitHub.CLI --exact --accept-source-agreements --accept-package-agreements
```

装完新开一个终端，`gh --version` 能输出版本号即成功。

## 2. 创建 token（二选一）

### 方式 A：gh 浏览器登录（推荐，不用手动建 token）

```bash
gh auth login
```

依次选：`GitHub.com` → `HTTPS` → `Login with a web browser` → 复制显示的一次性码 → 浏览器打开 `github.com/login/device` 粘贴 → 回车确认。完成后 `gh auth status` 显示 `Logged in to github.com account mox369258`。

gh 登录时会把 token 配置给 git，之后 `git push` 自动用它。

### 方式 B：手动创建 Personal Access Token（PAT）

如果浏览器登录不通（比如新电脑网络也限制），手动建：

1. 浏览器打开 <https://github.com/settings/tokens>（GitHub → 右上角头像 → Settings → 左侧 Developer settings → Personal access tokens → Tokens (classic)）。
2. 点 **Generate new token** → **Generate new token (classic)**。
3. 填写：
   - Note：随便起，如 `dsh-pet-push`
   - Expiration：建议 90 days（或 No expiration，但更安全选有限期）
   - 勾选权限：**`repo`**（完整仓库权限，私有/公开推送都需要）。只需推公开仓库的话勾 `public_repo` 也行，但 `repo` 最省事。
4. 点 **Generate token**，**立刻复制那串 `ghp_...`**（页面只显示一次）。
5. 在终端登录（把 `ghp_xxx` 换成你的 token）：

   ```bash
   gh auth login --with-token
   # 粘贴 token 后按 Ctrl+Z（Windows）再回车，或按提示操作
   ```

   或者用环境变量临时推送（不写入配置）：

   ```bash
   git -c http.extraHeader="AUTHORIZATION: bearer ghp_xxx" push https://github.com/mox369258/dsh-pet.git main:main
   ```

> 安全提醒：token 等同于密码，别截图、别发给别人、别提交进仓库。用完可在 Settings → Tokens 里 Revoke。

## 3. 推送

仓库已配置好 `myfork` remote（指向 `mox369258/dsh-pet`），本地有一个待推送提交 `be68cf4`。

**推荐用 gh 设置凭据后直接推：**

```bash
cd <仓库目录>
git push myfork main:main
```

如果 `myfork` remote 走 gh-proxy 导致认证失败（本机能 fetch 但 push 报 `Invalid username or token`），改用 GitHub 直连 URL（新电脑网络通的话）：

```bash
git remote set-url myfork https://github.com/mox369258/dsh-pet.git
git push myfork main:main
```

或者用 gh 自带的 git 凭据桥：

```bash
gh auth setup-git
git push myfork main:main
```

`gh auth setup-git` 会让 git 用 gh 的 token 认证 github.com，这是最稳的。

## 4. 验证

```bash
git ls-remote https://github.com/mox369258/dsh-pet.git HEAD
# 应显示 be68cf4...（与本地 HEAD 一致）
```

或打开 <https://github.com/mox369258/dsh-pet> 看 commit 是否为 `feat(standalone): 独立版恢复 DSH 工作联动，修复宽 ACL 启动失败`。

## 5. 本机为什么推不动（供参考）

- 本机 `git ls-remote` 直连 github.com → 502（CONNECT tunnel failed）。
- gh-proxy 能转发 fetch，但 push 需要认证；GCM 把 gh-proxy 当 generic 主机用用户名/密码认证，GitHub 已禁用密码推送 → `Invalid username or token`。
- GCM 尝试 GitHub OAuth 时也被 502 拦，拿不到 token。
- 没有 SSH key，22 端口不通。
- 所以：换到网络正常的电脑 + gh CLI 登录，是最省事的路径。
