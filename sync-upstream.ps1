<#
    sync-upstream.ps1 — 一键同步上游 dsh-pet 更新（常规安全路径）

    日常用法：双击同目录下的 sync-upstream.cmd
    步骤：fetch 上游 → 判断有无新提交 → 重叠分析 → merge → typecheck + test
          → 全部通过则打 tag 并推送到 myfork
    任一步不通过都会自动回退到合并前，不会留下半合并状态，并提示「需要助手」。
    请把本窗口文字（或同目录 sync-upstream-last.log）发给助手。

    参数：-NoPush   只合并，不推 myfork
#>
param([switch]$NoPush)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repo = $scriptDir
$pkg  = Join-Path $repo 'dsh-pet'
$logPath = Join-Path $scriptDir 'sync-upstream-last.log'
$nl = [Environment]::NewLine

try { Start-Transcript -Path $logPath -Force | Out-Null } catch {}

function Say([string]$msg) { Write-Host $msg }

function Invoke-Git {
    param([string[]]$GitArgs)
    $out = & git -C $repo @GitArgs 2>&1
    $code = $LASTEXITCODE
    $text = (($out | ForEach-Object { "$_" }) -join $nl).Trim()
    return @{ Code = $code; Text = $text }
}

function Stop-With([string]$msg) {
    Write-Host ""
    Write-Host "================ 需要助手 ================" -ForegroundColor Yellow
    Write-Host $msg -ForegroundColor Yellow
    Write-Host "请把本窗口的内容（或 $logPath）发给助手处理。"
    Write-Host "==========================================" -ForegroundColor Yellow
    try { Stop-Transcript | Out-Null } catch {}
    exit 1
}

function Finish([string]$msg) {
    Write-Host ""
    Write-Host "================ 完成 ================" -ForegroundColor Green
    Write-Host $msg
    Write-Host "======================================" -ForegroundColor Green
    try { Stop-Transcript | Out-Null } catch {}
    exit 0
}

# 0. 基本检查
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Stop-With "找不到 git 命令。" }
if (-not (Test-Path (Join-Path $repo '.git'))) { Stop-With "脚本不在 git 仓库根目录：$repo" }

$st = Invoke-Git -GitArgs @('status', '--porcelain')
$dirty = @($st.Text -split '\r?\n' | Where-Object { $_ -and ($_ -notmatch '^\?\?') })
if ($dirty.Count -gt 0) {
    Stop-With ("本地仓库里有未提交的改动，脚本不做合并（先交给助手处理）：" + $nl + ($dirty -join $nl))
}

# 1. fetch
Write-Host "=== 1/5 获取上游更新 ===" -ForegroundColor Cyan
$r = Invoke-Git -GitArgs @('fetch', 'origin')
if ($r.Code -ne 0) { Stop-With ("git fetch origin 失败（通常是网络/代理波动），没有改动任何东西。输出：" + $nl + $r.Text) }

$before = (Invoke-Git -GitArgs @('rev-parse', 'HEAD')).Text
$up = (Invoke-Git -GitArgs @('rev-parse', 'origin/main')).Text
if ($before -eq $up) { Finish ("已经与上游一致（$before），不需要合并。") }

$anc = Invoke-Git -GitArgs @('merge-base', '--is-ancestor', 'origin/main', 'HEAD')
if ($anc.Code -eq 0) { Finish "已经包含上游最新的全部提交，不需要合并。" }

$newLog = Invoke-Git -GitArgs @('log', '--oneline', "$before..origin/main")
Say "上游新增提交："
Say $newLog.Text

# 2. 重叠分析 + 合并
Write-Host ""
Write-Host "=== 2/5 分析重叠并尝试合并 ===" -ForegroundColor Cyan
$mb = (Invoke-Git -GitArgs @('merge-base', 'HEAD', 'origin/main')).Text
$localFiles = @((Invoke-Git -GitArgs @('diff', '--name-only', "$mb..HEAD")).Text -split '\r?\n' | Where-Object { $_ })
$upFiles = @((Invoke-Git -GitArgs @('diff', '--name-only', "$mb..origin/main")).Text -split '\r?\n' | Where-Object { $_ })
$overlap = @($localFiles | Where-Object { $upFiles -contains $_ })
if ($overlap.Count -gt 0) {
    Say "注意：上游改动碰到了本地也改过的文件（脚本会尝试自动合并，若冲突会回退）："
    foreach ($f in $overlap) { Say ("  - " + $f) }
} else {
    Say "上游改动与本地改动没有重叠文件。"
}

$m = Invoke-Git -GitArgs @('merge', '--no-edit', 'origin/main')
if ($m.Code -ne 0) {
    $conf = Invoke-Git -GitArgs @('diff', '--name-only', '--diff-filter=U')
    $null = Invoke-Git -GitArgs @('merge', '--abort')
    Stop-With ("合并有冲突，已自动回退（你的文件没有任何改动）。冲突文件：" + $nl + $conf.Text)
}
Say "合并成功（无冲突）。"

# 3. typecheck + test
Write-Host ""
Write-Host "=== 3/5 运行类型检查与测试（需要 1~3 分钟）===" -ForegroundColor Cyan
foreach ($v in @('NODE_OPTIONS', 'ELECTRON_RUN_AS_NODE', 'CODEBUDDY_SAFE_DELETE_BULK_GUARD')) {
    if (Test-Path "Env:$v") { Remove-Item "Env:$v" }
}
$npm = 'npm'
$sysNpm = 'D:\Program Files\nodejs\npm.cmd'
if (Test-Path $sysNpm) { $npm = $sysNpm }

function Invoke-Rollback {
    $null = Invoke-Git -GitArgs @('reset', '--hard', $before)
}

$tcOut = ''; $tcCode = 0; $tOut = ''; $tCode = 0
Push-Location $pkg
try {
    $tcOut = & $npm run typecheck 2>&1 | Out-String
    $tcCode = $LASTEXITCODE
    if ($tcCode -eq 0) {
        Say "typecheck 通过。"
        $tOut = & $npm test 2>&1 | Out-String
        $tCode = $LASTEXITCODE
    }
} finally { Pop-Location }

if ($tcCode -ne 0) {
    Invoke-Rollback
    $tail = if ($tcOut.Length -gt 2500) { $tcOut.Substring($tcOut.Length - 2500) } else { $tcOut }
    Stop-With ("类型检查(typecheck)未通过，已回滚到合并前。输出末尾：" + $nl + $tail)
}
if ($tCode -ne 0) {
    Invoke-Rollback
    $tail = if ($tOut.Length -gt 3000) { $tOut.Substring($tOut.Length - 3000) } else { $tOut }
    Stop-With ("测试(test)未通过，已回滚到合并前。输出末尾：" + $nl + $tail)
}
Say "类型检查与测试全部通过。"

# 4. tag
Write-Host ""
Write-Host "=== 4/5 打标签 ===" -ForegroundColor Cyan
$tag = "personal-" + (Get-Date -Format "yyyyMMdd-HHmm")
$tagRes = Invoke-Git -GitArgs @('tag', '-a', $tag, '-m', "sync upstream $up")
if ($tagRes.Code -ne 0) {
    Write-Host ("警告：打标签失败（不影响合并结果）：" + $tagRes.Text) -ForegroundColor Yellow
} else {
    Say ("已打标签：" + $tag)
}

# 5. push
Write-Host ""
Write-Host "=== 5/5 推送到 fork（myfork）===" -ForegroundColor Cyan
if ($NoPush) {
    Say "已跳过 push（-NoPush）。"
} else {
    $p = Invoke-Git -GitArgs @('push', 'myfork', 'main', '--tags')
    if ($p.Code -ne 0) {
        Write-Host ("警告：push 到 myfork 失败（网络/登录问题），本地合并与标签已成功，可稍后手动重推或告诉助手。输出：" + $p.Text) -ForegroundColor Yellow
    } else {
        Say "已推送 main 与标签到 myfork。"
    }
}

Finish "同步完成。注意：代码只是合并了，正在运行的桌面程序仍是旧版；要生效需重新构建并部署（找助手做）。"
