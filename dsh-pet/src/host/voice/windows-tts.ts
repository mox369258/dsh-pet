/**
 * Windows 内置语音（System.Speech / SAPI）的调用封装：起一个 PowerShell 子进程，
 * 把一段文本合成为 WAV 字节。
 *
 * 解释器优先选 PowerShell 7（pwsh）：它加载的 .NET System.Speech 能同时枚举桌面语音与 OneCore 语音
 * （Win11 自带的瑶瑶 / 康康 / OneCore 慧慧都在 OneCore），系统自带的 Windows PowerShell 5.1 只看得到
 * 3 个桌面语音，选 OneCore 音色必败。没有 pwsh 7 时回落 5.1，此时仅「慧慧（桌面）」可用。
 * 脚本正文纯 ASCII，文本以 UTF-16LE base64 内嵌、其余参数走环境变量，避开引号、换行与代码页问题；
 * 参数数组直传 execFile，不经过 shell，杜绝注入。
 * @module dsh-pet/src/host/voice/windows-tts
 */
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VoiceSynthError } from './synth-error.ts';
import type { SynthInput } from './types.ts';

/** 单次合成的子进程超时（ms）；与 provider.timeoutMs 一致，多一层保险。 */
export const WINDOWS_TTS_RUN_TIMEOUT_MS = 20_000;

/**
 * 路径是否存在：只对路径自身做 lstat，不跟随 reparse point。
 *
 * 不能用 existsSync/stat：Store 版的 pwsh 是 WindowsApps 下的 app execution alias，
 * 跟随到 `Program Files\WindowsApps` 的受保护包目录会 EACCES，existsSync 误报 false。
 */
function pathExists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * 把契约语速（-50..100 百分比）映射成 SAPI 的 Rate 档位（-10..10）。
 *
 * SAPI 的档位不是线性百分比，这里按「每 10% 一档」最近取整并夹取。
 * @param rate - 契约语速偏移百分比。
 * @returns -10..10 的整数档位。
 */
export function toSapiRate(rate: number): number {
  // 先取绝对值再取整，正负两侧对称（Math.round(-2.5) 会得 -2，看起来像丢了一档）
  const steps = Math.round(Math.abs(rate) / 10);
  const signed = rate < 0 ? -steps : steps;
  return Math.min(10, Math.max(-10, signed));
}

/**
 * 找一个可用的 PowerShell 7（pwsh.exe）：先扫 PATH，再看常见安装位置。
 *
 * @param env - 进程环境变量（测试可注入）。
 * @param exists - 文件存在性探测（测试可注入）。
 * @returns pwsh.exe 的绝对路径；没装时返回 undefined。
 */
export function findPwsh(
  env: Record<string, string | undefined> = process.env,
  exists: (path: string) => boolean = pathExists,
): string | undefined {
  // PATH 里的 pwsh.exe：Store 版是 WindowsApps 下的执行别名，MSI 版在安装目录
  for (const raw of (env.PATH ?? env.Path ?? '').split(';')) {
    const dir = raw.trim().replace(/^"|"$/g, '');
    if (!dir) continue;
    const candidate = join(dir, 'pwsh.exe');
    if (exists(candidate)) return candidate;
  }
  // 常见安装位置（PATH 被精简时兜底）
  const candidates: string[] = [];
  const programFiles = env.ProgramFiles || env.PROGRAMFILES || 'C:\\Program Files';
  candidates.push(join(programFiles, 'PowerShell', '7', 'pwsh.exe'));
  const localAppData = env.LOCALAPPDATA ?? '';
  if (localAppData) {
    candidates.push(join(localAppData, 'Microsoft', 'WindowsApps', 'pwsh.exe'));
    candidates.push(join(localAppData, 'Programs', 'PowerShell', '7', 'pwsh.exe'));
  }
  for (const candidate of candidates) {
    if (exists(candidate)) return candidate;
  }
  return undefined;
}

/**
 * 选用的 PowerShell 解释器：优先 pwsh 7（能枚举 OneCore 语音），找不到才回落系统自带的 5.1。
 *
 * @param env - 进程环境变量（测试可注入）。
 * @param exists - 文件存在性探测（测试可注入）。
 * @returns PowerShell 可执行文件的绝对路径。
 */
export function resolveWindowsTtsShell(
  env: Record<string, string | undefined> = process.env,
  exists: (path: string) => boolean = pathExists,
): string {
  const pwsh = findPwsh(env, exists);
  if (pwsh) return pwsh;
  const root = env.SystemRoot || env.windir || 'C:\\Windows';
  return join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

/**
 * 生成合成脚本（纯 ASCII）：音色、语速与输出路径读环境变量，文本以 UTF-16LE base64 内嵌。
 * @param text - 待合成的正文。
 * @returns PowerShell 脚本文本。
 */
export function buildSapiScript(text: string): string {
  const encoded = Buffer.from(text, 'utf16le').toString('base64');
  return [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Speech',
    '$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    'try {',
    '  try {',
    '    $synth.SelectVoice($env:DSH_PET_TTS_VOICE)',
    '  } catch {',
    "    $names = ($synth.GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name }) -join '; '",
    "    [Console]::Error.WriteLine('voice not found: ' + $env:DSH_PET_TTS_VOICE + ' | installed: ' + $names)",
    '    exit 3',
    '  }',
    '  $synth.Rate = [int]$env:DSH_PET_TTS_RATE',
    '  $synth.SetOutputToWaveFile($env:DSH_PET_TTS_OUT)',
    "  $synth.Speak([System.Text.Encoding]::Unicode.GetString([System.Convert]::FromBase64String('" + encoded + "')))",
    '} finally {',
    '  $synth.Dispose()',
    '}',
  ].join('\n');
}

/** 执行脚本的实际方式；测试可替换。 */
export type ScriptRunner = (script: string, env: Record<string, string>, signal?: AbortSignal) => Promise<void>;

/** PowerShell 5.1 的 stderr 是控制台 OEM 代码页（中文系统为 GBK）：UTF-8 已不合法时按 GBK 解。 */
function decodeConsole(buffer: Buffer): string {
  const utf8 = buffer.toString('utf8');
  if (!utf8.includes('\uFFFD')) return utf8;
  try {
    return new TextDecoder('gbk').decode(buffer);
  } catch {
    return utf8;
  }
}

/** 用 -EncodedCommand 起子进程执行脚本；失败时把 stderr 前两行并入错误信息（便于排障，不落正文）。 */
function runPowerShell(script: string, env: Record<string, string>, signal?: AbortSignal): Promise<void> {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return new Promise((resolve, reject) => {
    execFile(
      resolveWindowsTtsShell(),
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      {
        env: { ...process.env, ...env },
        timeout: WINDOWS_TTS_RUN_TIMEOUT_MS,
        windowsHide: true,
        signal,
        maxBuffer: 1024 * 1024,
        encoding: 'buffer',
      },
      (error, _stdout, stderr) => {
        if (!error) {
          resolve();
          return;
        }
        const raw = Buffer.isBuffer(stderr) ? decodeConsole(stderr) : String(stderr ?? '');
        const detail = raw
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
          .slice(0, 2)
          .join(' | ')
          .slice(0, 240);
        reject(new Error(detail ? `${error.message} (${detail})` : error.message));
      },
    );
  });
}

/**
 * 把一段文本合成为 WAV 字节。
 *
 * 输出先写进系统临时目录的唯一文件，读完即删；失败都归一成 {@link VoiceSynthError}。
 * @param input - 文本、SAPI 音色名（如 `Microsoft Yaoyao`）、语速与中止信号。
 * @param deps.run - 替换子进程执行（测试用）；缺省走真实 powershell.exe。
 * @returns WAV 字节。
 * @throws {VoiceSynthError} 音色不存在、脚本失败、超时或输出为空时。
 */
export async function synthesize(input: SynthInput, deps: { run?: ScriptRunner } = {}): Promise<Uint8Array> {
  const run = deps.run ?? runPowerShell;
  const out = join(tmpdir(), `dsh-pet-tts-${process.pid}-${randomBytes(6).toString('hex')}.wav`);
  try {
    await run(
      buildSapiScript(input.text),
      {
        DSH_PET_TTS_VOICE: input.voice,
        DSH_PET_TTS_RATE: String(toSapiRate(input.rate)),
        DSH_PET_TTS_OUT: out,
      },
      input.signal,
    );
    const bytes = await readFile(out);
    if (bytes.length === 0) throw new VoiceSynthError('windows tts produced empty audio');
    return new Uint8Array(bytes);
  } catch (error) {
    if (error instanceof VoiceSynthError) throw error;
    throw new VoiceSynthError(error instanceof Error ? error.message : String(error));
  } finally {
    await rm(out, { force: true }).catch(() => undefined);
  }
}
