/**
 * 内置 Azure 语音实现：把 azure.ts 接到注册表的 `VoiceProvider` 契约上。
 *
 * 凭据不走 provider 字段，而是装配层注入的解析函数：独立模式读本机保存的密钥与区域，
 * DSH 模式回落到环境变量。provider 注册不依赖凭据（没配也能在设置页看到分组），
 * 只有真正合成时才解析；解析不到就抛错，让上层给出明确的生成失败。
 * @module dsh-pet/src/host/voice/builtin-azure
 */
import { synthesizeAzure, type AzureFetch, type AzureSpeechCredentials } from './azure.ts';
import { registerVoiceProvider, resolveVoice } from './registry.ts';
import { VoiceSynthError } from './synth-error.ts';
import { limitedVoiceId, type SynthInput, type VoiceProvider } from './types.ts';

/** 内置实现的 id；配置里的音色写作 `azure/<音色>`。 */
export const AZURE_PROVIDER_ID = 'azure';

/** Azure 语音的凭据（密钥 + 区域）；由装配层注入。 */
export type ResolveAzureSpeech = () => AzureSpeechCredentials | undefined;

/** 一个 Azure 音色：id 即 Azure 的 Neural voice 名。 */
export interface AzureVoice {
  readonly id: string;
  readonly name: string;
  readonly tag: string;
}

/** 固定的五个中文音色，与 edge 清单同名并多一个「云扬」。 */
export const AZURE_VOICES: readonly AzureVoice[] = [
  { id: 'zh-CN-XiaoxiaoNeural', name: '晓晓', tag: '女 · 通用' },
  { id: 'zh-CN-XiaoyiNeural', name: '晓伊', tag: '女 · 活泼' },
  { id: 'zh-CN-YunxiNeural', name: '云希', tag: '男 · 年轻' },
  { id: 'zh-CN-YunjianNeural', name: '云健', tag: '男 · 沉稳' },
  { id: 'zh-CN-YunyangNeural', name: '云扬', tag: '男 · 专业' },
];

/** 单次合成上限（ms）：REST 合成通常 1–3 秒，留足长句与网络抖动。 */
const AZURE_TIMEOUT_MS = 20_000;

/**
 * 造 Azure 语音实现。
 * @param resolveCredentials - 每次合成时取当前密钥与区域；没有配置时返回 undefined。
 * @param deps.fetch - 替换 fetch（测试用）。
 * @returns 注册表认得的内置实现。
 */
export function createAzureProvider(
  resolveCredentials: ResolveAzureSpeech,
  deps: { fetch?: AzureFetch } = {},
): VoiceProvider {
  async function synthesize(input: SynthInput): Promise<Uint8Array> {
    const credentials = resolveCredentials();
    if (!credentials) throw new VoiceSynthError('azure speech is not configured');
    try {
      return await synthesizeAzure(input, credentials, deps.fetch);
    } catch (error) {
      if (error instanceof VoiceSynthError) throw error;
      throw new VoiceSynthError(error instanceof Error ? error.message : String(error));
    }
  }
  return {
    id: AZURE_PROVIDER_ID,
    name: 'Azure 语音',
    voices: AZURE_VOICES.map((voice) => ({ id: voice.id, name: voice.name, tag: voice.tag })),
    format: 'mp3',
    timeoutMs: AZURE_TIMEOUT_MS,
    synthesize,
  };
}

/**
 * 确保 Azure 语音实现已注册；重复调用无副作用（后调用的解析函数不会覆盖先注册的那份）。
 * @param resolveCredentials - 每次合成时取当前密钥与区域。
 */
export function ensureAzureProvider(resolveCredentials: ResolveAzureSpeech): void {
  if (resolveVoice(limitedVoiceId(AZURE_PROVIDER_ID, AZURE_VOICES[0].id))) return;
  registerVoiceProvider(createAzureProvider(resolveCredentials));
}
