/**
 * Azure 语音服务（Speech Services）文本转语音的 REST 封装：不引 SDK，直接 POST SSML，返回 mp3。
 *
 * 终结点由区域拼出（`https://{region}.tts.speech.microsoft.com/cognitiveservices/v1`），所以密钥之外
 * 还必须配区域；区域只接受小写字母、数字与连字符，避免配置值把请求拼到别的主机。
 * 失败都归一成 {@link VoiceSynthError}，密钥与响应正文不进错误信息（日志只记状态码）。
 * @module dsh-pet/src/host/voice/azure
 */
import { VoiceSynthError } from './synth-error.ts';
import type { SynthInput } from './types.ts';

/** Azure 语音资源的密钥与区域（终结点由区域拼出）。 */
export interface AzureSpeechCredentials {
  /** 语音资源的订阅密钥（Ocp-Apim-Subscription-Key）。 */
  readonly key: string;
  /** 资源区域，如 eastasia；小写字母、数字与连字符。 */
  readonly region: string;
}

/** 输出格式：24kHz 48kbps 单声道 mp3，与 edge 实现同格式，直接进现有音频缓存。 */
export const AZURE_OUTPUT_FORMAT = 'audio-24khz-48kbitrate-mono-mp3';

/** 区域名形状：拼进 URL 主机，只允许小写字母、数字与连字符。 */
const AZURE_REGION_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

/** 区域名长度上限：微软的区域名都是短标识（eastasia / southeastasia 等）。 */
const AZURE_REGION_MAX_LENGTH = 40;

/**
 * 校验区域名能否拼出 Azure 语音终结点。
 * @param region - 配置或凭据里的区域。
 * @returns 合法时为 true。
 */
export function isAzureRegion(region: string): boolean {
  return region.length > 0 && region.length <= AZURE_REGION_MAX_LENGTH && AZURE_REGION_PATTERN.test(region);
}

/**
 * 由区域拼出语音合成终结点。
 * @param region - 已校验的区域。
 * @returns REST 终结点 URL。
 */
export function azureEndpoint(region: string): string {
  return `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`;
}

/** XML 转义表：文本与音色名都过一遍，避免正文里的 `&` `<` 破坏 SSML。 */
const XML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

/**
 * 转义 SSML 文本节点。
 * @param value - 原文。
 * @returns 可安全嵌入 XML 的文本。
 */
export function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => XML_ESCAPES[ch] ?? ch);
}

/**
 * 拼 Azure 所需的 SSML：中文固定 xml:lang，语速用百分比的 prosody rate。
 * @param text - 待合成正文（原文，内部转义）。
 * @param voice - 完整音色名（如 zh-CN-XiaoxiaoNeural）。
 * @param rate - 语速偏移百分比，-50..100。
 * @returns SSML 字符串。
 */
export function buildAzureSsml(text: string, voice: string, rate: number): string {
  const sign = rate < 0 ? '-' : '+';
  const rateLabel = `${sign}${Math.abs(Math.round(rate))}%`;
  return (
    '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="zh-CN">' +
    `<voice name="${escapeXml(voice)}">` +
    `<prosody rate="${rateLabel}">${escapeXml(text)}</prosody>` +
    '</voice></speak>'
  );
}

/** fetch 的形状；测试注入替身。 */
export type AzureFetch = typeof fetch;

/**
 * 调 Azure 语音合成 REST 接口，返回 mp3 字节。
 * @param input - 文本、音色（完整 Neural 名）、语速与中止信号。
 * @param credentials - 密钥与区域。
 * @param fetchImpl - 替换 fetch（测试用）。
 * @returns mp3 字节。
 * @throws {VoiceSynthError} 凭据缺失、区域非法、HTTP 非 2xx、空响应或网络失败时。
 */
export async function synthesizeAzure(
  input: SynthInput,
  credentials: AzureSpeechCredentials,
  fetchImpl: AzureFetch = fetch,
): Promise<Uint8Array> {
  if (!credentials.key) throw new VoiceSynthError('azure speech key is not configured');
  if (!isAzureRegion(credentials.region)) throw new VoiceSynthError('azure speech region is missing or invalid');
  let response: Response;
  try {
    response = await fetchImpl(azureEndpoint(credentials.region), {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': credentials.key,
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': AZURE_OUTPUT_FORMAT,
        'User-Agent': 'dsh-pet',
      },
      body: buildAzureSsml(input.text, input.voice, input.rate),
      signal: input.signal,
    });
  } catch (error) {
    throw new VoiceSynthError(error instanceof Error ? error.message : String(error));
  }
  if (!response.ok) {
    // 只带状态码：响应正文可能回显请求细节，密钥更不能进日志与错误信息
    throw new VoiceSynthError(`azure speech request failed: HTTP ${response.status}`);
  }
  const audio = new Uint8Array(await response.arrayBuffer());
  if (audio.length === 0) throw new VoiceSynthError('azure speech returned empty audio');
  return audio;
}
