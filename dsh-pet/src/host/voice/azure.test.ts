/**
 * Azure 语音 REST 封装的单元测试（src/host/voice/azure.ts）。
 *
 * 全部用替身 fetch，不发真实网络请求：钉住终结点拼法、SSML 转义、请求头与失败归一。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AZURE_OUTPUT_FORMAT,
  azureEndpoint,
  buildAzureSsml,
  escapeXml,
  isAzureRegion,
  synthesizeAzure,
  type AzureFetch,
} from './azure.ts';
import { VoiceSynthError } from './synth-error.ts';

/** 造一个最小 Response 替身；ByteArray 复制一份避免共享 buffer。 */
function fakeResponse(bytes: Uint8Array, status = 200): Response {
  const copy = new Uint8Array(bytes);
  return {
    ok: status >= 200 && status < 300,
    status,
    arrayBuffer: async () => copy.buffer,
  } as unknown as Response;
}

test('区域校验：只接受小写字母、数字与连字符，长度有限', () => {
  assert.equal(isAzureRegion('eastasia'), true);
  assert.equal(isAzureRegion('southeastasia'), true);
  assert.equal(isAzureRegion('eastus2'), true);
  assert.equal(isAzureRegion(''), false);
  assert.equal(isAzureRegion('EastAsia'), false, '大写拼不出正确主机');
  assert.equal(isAzureRegion('eastasia.evil.com'), false);
  assert.equal(isAzureRegion('eastasia/path'), false);
  assert.equal(isAzureRegion('-eastasia'), false);
  assert.equal(isAzureRegion('a'.repeat(41)), false);
  assert.equal(isAzureRegion('a'.repeat(40)), true);
});

test('终结点：由区域拼出语音合成地址', () => {
  assert.equal(azureEndpoint('eastasia'), 'https://eastasia.tts.speech.microsoft.com/cognitiveservices/v1');
});

test('XML 转义：五个特殊字符都转，普通文本不动', () => {
  assert.equal(escapeXml(`<a href="x" & 'y'>`), '&lt;a href=&quot;x&quot; &amp; &apos;y&apos;&gt;');
  assert.equal(escapeXml('你好，世界！'), '你好，世界！');
});

test('SSML：含音色、中文语言与百分比语速，正文经过转义', () => {
  const ssml = buildAzureSsml('A & B < C', 'zh-CN-XiaoxiaoNeural', 10);
  assert.equal(
    ssml,
    '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="zh-CN">' +
      '<voice name="zh-CN-XiaoxiaoNeural"><prosody rate="+10%">A &amp; B &lt; C</prosody></voice></speak>',
  );
  assert.match(buildAzureSsml('慢一点', 'zh-CN-YunxiNeural', -30), /rate="-30%"/);
  assert.match(buildAzureSsml('原速', 'zh-CN-YunxiNeural', 0), /rate="\+0%"/);
  // 音色名同样转义，避免异常配置破坏 XML
  assert.match(buildAzureSsml('x', 'a&b', 0), /name="a&amp;b"/);
});

test('合成：POST SSML 到区域终结点，带齐三个鉴权与格式头，返回 mp3 字节', async () => {
  const audio = new Uint8Array([1, 2, 3, 4]);
  let seenUrl = '';
  let seenInit: RequestInit | undefined;
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    seenUrl = String(url);
    seenInit = init;
    return fakeResponse(audio);
  }) as AzureFetch;
  const signal = new AbortController().signal;
  const bytes = await synthesizeAzure(
    { text: '你好 & 再见', voice: 'zh-CN-YunxiNeural', rate: 20, signal },
    { key: 'azure-key-123', region: 'eastus' },
    fetchImpl,
  );
  assert.deepEqual(bytes, audio);
  assert.equal(seenUrl, 'https://eastus.tts.speech.microsoft.com/cognitiveservices/v1');
  assert.equal(seenInit?.method, 'POST');
  const headers = seenInit?.headers as Record<string, string>;
  assert.equal(headers['Ocp-Apim-Subscription-Key'], 'azure-key-123');
  assert.equal(headers['Content-Type'], 'application/ssml+xml');
  assert.equal(headers['X-Microsoft-OutputFormat'], AZURE_OUTPUT_FORMAT);
  assert.equal(seenInit?.body, buildAzureSsml('你好 & 再见', 'zh-CN-YunxiNeural', 20));
  assert.equal(seenInit?.signal, signal);
});

test('合成：密钥为空或区域非法时直接失败，不发请求', async () => {
  let called = 0;
  const fetchImpl = (async () => {
    called += 1;
    return fakeResponse(new Uint8Array([1]));
  }) as AzureFetch;
  const input = { text: '你好', voice: 'zh-CN-XiaoxiaoNeural', rate: 0 };
  await assert.rejects(
    synthesizeAzure(input, { key: '', region: 'eastasia' }, fetchImpl),
    (error: unknown) => error instanceof VoiceSynthError && /key is not configured/.test(error.message),
  );
  await assert.rejects(
    synthesizeAzure(input, { key: 'k', region: 'Bad Region' }, fetchImpl),
    (error: unknown) => error instanceof VoiceSynthError && /region is missing or invalid/.test(error.message),
  );
  assert.equal(called, 0);
});

test('合成：HTTP 非 2xx 只报状态码，不带密钥与响应正文', async () => {
  const fetchImpl = (async () => fakeResponse(new Uint8Array(), 401)) as AzureFetch;
  await assert.rejects(
    synthesizeAzure(
      { text: '你好', voice: 'zh-CN-XiaoxiaoNeural', rate: 0 },
      { key: 'super-secret-key', region: 'eastasia' },
      fetchImpl,
    ),
    (error: unknown) =>
      error instanceof VoiceSynthError &&
      error.message === 'azure speech request failed: HTTP 401' &&
      error.message.includes('super-secret-key') === false,
  );
  const limited = (async () => fakeResponse(new Uint8Array(), 429)) as AzureFetch;
  await assert.rejects(
    synthesizeAzure(
      { text: '你好', voice: 'zh-CN-XiaoxiaoNeural', rate: 0 },
      { key: 'k', region: 'eastasia' },
      limited,
    ),
    /HTTP 429/,
  );
});

test('合成：空响应按失败处理', async () => {
  const fetchImpl = (async () => fakeResponse(new Uint8Array(0))) as AzureFetch;
  await assert.rejects(
    synthesizeAzure(
      { text: '你好', voice: 'zh-CN-XiaoxiaoNeural', rate: 0 },
      { key: 'k', region: 'eastasia' },
      fetchImpl,
    ),
    (error: unknown) => error instanceof VoiceSynthError && /empty audio/.test(error.message),
  );
});

test('合成：网络异常或中止归一成 VoiceSynthError', async () => {
  const fetchImpl = (async () => {
    throw new Error('fetch failed: ECONNRESET');
  }) as AzureFetch;
  await assert.rejects(
    synthesizeAzure(
      { text: '你好', voice: 'zh-CN-XiaoxiaoNeural', rate: 0 },
      { key: 'k', region: 'eastasia' },
      fetchImpl,
    ),
    (error: unknown) => error instanceof VoiceSynthError && /ECONNRESET/.test(error.message),
  );
});
