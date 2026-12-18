/**
 * 内置 Windows 语音实现：把 windows-tts.ts 接到注册表的 `VoiceProvider` 契约上。
 *
 * 音色清单是静态的四个 zh-CN 语音（本机 Win11 实测 System.Speech 全部可枚举与合成）：
 * SAPI 桌面语音「慧慧（桌面）」与 OneCore 的「慧慧 / 瑶瑶 / 康康」。
 * 不做启动探测——注册不依赖子进程，启动不额外等待；选了本机没有的音色时由合成脚本报错（归一成 generate-error）。
 * 只在 win32 注册；其他平台设置页不会出现这个分组。
 * @module dsh-pet/src/host/voice/builtin-windows
 */
import { registerVoiceProvider, resolveVoice } from './registry.ts';
import { VoiceSynthError } from './synth-error.ts';
import { limitedVoiceId, type SynthInput, type VoiceProvider } from './types.ts';
import { synthesize } from './windows-tts.ts';

/** 内置实现的 id；配置里的音色写作 `windows-tts/<音色>`。 */
export const WINDOWS_TTS_PROVIDER_ID = 'windows-tts';

/** 一个 Windows 系统语音：`id` 是配置里的音色 id，`sapiName` 是传给 SelectVoice 的 VoiceInfo.Name。 */
export interface WindowsVoice {
  readonly id: string;
  readonly name: string;
  readonly tag: string;
  readonly sapiName: string;
}

/** 本机实测可用的四个中文语音（含必须经 OneCore 才能看到的三个新版语音）。 */
export const WINDOWS_TTS_VOICES: readonly WindowsVoice[] = [
  { id: 'huihui-desktop', name: '慧慧（桌面）', tag: '女 · 系统桌面语音', sapiName: 'Microsoft Huihui Desktop' },
  { id: 'huihui', name: '慧慧', tag: '女 · OneCore', sapiName: 'Microsoft Huihui' },
  { id: 'yaoyao', name: '瑶瑶', tag: '女 · OneCore', sapiName: 'Microsoft Yaoyao' },
  { id: 'kangkang', name: '康康', tag: '男 · OneCore', sapiName: 'Microsoft Kangkang' },
];

/** 单次合成上限（ms）：与 windows-tts 的子进程超时对齐，外层还有 speak.ts 的 withTimeout 兜底。 */
const WINDOWS_TTS_TIMEOUT_MS = 20_000;

/** 音色 id → SAPI 音色名；未知 id 直接失败（契约说必在 voices 内，找不到说明配置坏或注册被改）。 */
function sapiVoiceName(id: string): string {
  const voice = WINDOWS_TTS_VOICES.find((item) => item.id === id);
  if (!voice) throw new VoiceSynthError(`unknown windows tts voice: ${id}`);
  return voice.sapiName;
}

/** 契约合成：把音色 id 换成 SAPI 名再交给 windows-tts。 */
async function synthesizeVoice(input: SynthInput): Promise<Uint8Array> {
  return synthesize({ ...input, voice: sapiVoiceName(input.voice) });
}

/** 内置实现：四个中文音色，输出 WAV。 */
export const WINDOWS_TTS_PROVIDER: VoiceProvider = {
  id: WINDOWS_TTS_PROVIDER_ID,
  name: 'Windows 内置',
  voices: WINDOWS_TTS_VOICES.map((voice) => ({ id: voice.id, name: voice.name, tag: voice.tag })),
  format: 'wav',
  timeoutMs: WINDOWS_TTS_TIMEOUT_MS,
  synthesize: synthesizeVoice,
};

/**
 * 在 Windows 上确保内置语音实现在注册表里；其他平台（或重复调用）无副作用。
 * @param platform - 平台判定，缺省用 process.platform；测试可注入。
 */
export function ensureWindowsTtsProvider(platform: NodeJS.Platform = process.platform): void {
  if (platform !== 'win32') return;
  if (resolveVoice(limitedVoiceId(WINDOWS_TTS_PROVIDER_ID, WINDOWS_TTS_VOICES[0].id))) return;
  registerVoiceProvider(WINDOWS_TTS_PROVIDER);
}
