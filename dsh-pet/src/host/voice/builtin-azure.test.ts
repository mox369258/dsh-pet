/**
 * 内置 Azure 语音实现的契约测试（src/host/voice/builtin-azure.ts）。
 *
 * 合成路径用替身 fetch；钉住「注册不依赖凭据、合成时代才解析凭据、无凭据明确失败」。
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { AzureFetch } from './azure.ts';
import { AZURE_PROVIDER_ID, AZURE_VOICES, createAzureProvider, ensureAzureProvider } from './builtin-azure.ts';
import { listCatalog, resetVoiceProviders, resolveVoice } from './registry.ts';
import { VoiceSynthError } from './synth-error.ts';
import { validateVoiceProvider } from './types.ts';

afterEach(() => {
  resetVoiceProviders();
});

test('声明：通过注册校验，名称与格式、超时、五个中文音色', () => {
  const provider = createAzureProvider(() => ({ key: 'k', region: 'eastasia' }));
  assert.doesNotThrow(() => validateVoiceProvider(provider));
  assert.equal(provider.id, AZURE_PROVIDER_ID);
  assert.equal(provider.name, 'Azure 语音');
  assert.equal(provider.format, 'mp3');
  assert.equal(provider.timeoutMs, 20_000);
  assert.equal(AZURE_VOICES.length, 5);
  assert.deepEqual(
    provider.voices.map((voice) => voice.id),
    AZURE_VOICES.map((voice) => voice.id),
  );
  for (const voice of AZURE_VOICES) {
    assert.equal(voice.id.includes('/'), false);
    assert.match(voice.id, /^zh-CN-[A-Za-z]+Neural$/);
  }
});

test('注册：ensure 后目录出现分组，限定 id 可解析；幂等', () => {
  ensureAzureProvider(() => undefined);
  ensureAzureProvider(() => undefined);
  const groups = listCatalog().providers.filter((item) => item.id === AZURE_PROVIDER_ID);
  assert.equal(groups.length, 1);
  assert.equal(groups[0]?.name, 'Azure 语音');
  assert.equal(groups[0]?.voices.length, 5);
  const resolved = resolveVoice(`${AZURE_PROVIDER_ID}/zh-CN-YunxiNeural`);
  assert.equal(resolved?.provider.id, AZURE_PROVIDER_ID);
  assert.equal(resolved?.voice.name, '云希');
  for (const voice of groups[0]?.voices ?? []) {
    assert.ok(voice.id.startsWith(`${AZURE_PROVIDER_ID}/`));
  }
});

test('未配置凭据：注册照样成功，合成时才失败并给出明确原因', async () => {
  const provider = createAzureProvider(() => undefined);
  await assert.rejects(
    provider.synthesize({ text: '你好', voice: 'zh-CN-XiaoxiaoNeural', rate: 0 }),
    (error: unknown) => error instanceof VoiceSynthError && /not configured/.test(error.message),
  );
});

test('凭据每次合成时动态解析：先未配置、后补上就能用', async () => {
  const state: { credentials?: { key: string; region: string } } = {};
  const audio = new Uint8Array([9, 8, 7]);
  let seenHeaders: Record<string, string> = {};
  const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
    seenHeaders = init?.headers as Record<string, string>;
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array(audio).buffer,
    } as unknown as Response;
  }) as AzureFetch;
  const provider = createAzureProvider(() => state.credentials, { fetch: fetchImpl });
  const input = { text: '你好', voice: 'zh-CN-YunxiNeural', rate: 0 };
  await assert.rejects(provider.synthesize(input), VoiceSynthError);
  state.credentials = { key: 'fresh-key', region: 'eastasia' };
  const bytes = await provider.synthesize(input);
  assert.deepEqual(bytes, audio);
  assert.equal(seenHeaders['Ocp-Apim-Subscription-Key'], 'fresh-key');
});
