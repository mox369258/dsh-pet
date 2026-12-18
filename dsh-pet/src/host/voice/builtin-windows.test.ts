/**
 * 内置 Windows 语音实现的契约测试（src/host/voice/builtin-windows.ts）。
 *
 * 只钉「声明了什么、何时注册、未知音色直接失败」——真实 PowerShell 合成由实机验收覆盖。
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  WINDOWS_TTS_PROVIDER,
  WINDOWS_TTS_PROVIDER_ID,
  WINDOWS_TTS_VOICES,
  ensureWindowsTtsProvider,
} from './builtin-windows.ts';
import { listCatalog, resetVoiceProviders, resolveVoice } from './registry.ts';
import { validateVoiceProvider } from './types.ts';

afterEach(() => {
  resetVoiceProviders();
});

test('声明：通过注册校验，格式为 wav，超时 20 秒，四个中文音色', () => {
  assert.doesNotThrow(() => validateVoiceProvider(WINDOWS_TTS_PROVIDER));
  assert.equal(WINDOWS_TTS_PROVIDER.id, WINDOWS_TTS_PROVIDER_ID);
  assert.equal(WINDOWS_TTS_PROVIDER.name, 'Windows 内置');
  assert.equal(WINDOWS_TTS_PROVIDER.format, 'wav');
  assert.equal(WINDOWS_TTS_PROVIDER.timeoutMs, 20_000);
  assert.equal(WINDOWS_TTS_VOICES.length, 4);
  assert.deepEqual(
    WINDOWS_TTS_PROVIDER.voices.map((voice) => voice.id),
    WINDOWS_TTS_VOICES.map((voice) => voice.id),
  );
  for (const voice of WINDOWS_TTS_VOICES) {
    assert.equal(voice.id.includes('/'), false);
    assert.ok(voice.sapiName.startsWith('Microsoft '), voice.sapiName);
  }
});

test('注册：win32 下 ensure 后目录出现分组，限定 id 可解析', () => {
  ensureWindowsTtsProvider('win32');
  const group = listCatalog().providers.find((item) => item.id === WINDOWS_TTS_PROVIDER_ID);
  assert.equal(group?.name, 'Windows 内置');
  assert.equal(group?.voices.length, 4);
  const resolved = resolveVoice(`${WINDOWS_TTS_PROVIDER_ID}/yaoyao`);
  assert.equal(resolved?.provider.id, WINDOWS_TTS_PROVIDER_ID);
  assert.equal(resolved?.voice.name, '瑶瑶');
  for (const voice of group?.voices ?? []) {
    assert.ok(voice.id.startsWith(`${WINDOWS_TTS_PROVIDER_ID}/`));
  }
});

test('非 Windows 不注册：音色目录里没有这个分组', () => {
  ensureWindowsTtsProvider('linux');
  ensureWindowsTtsProvider('darwin');
  assert.equal(
    listCatalog().providers.some((item) => item.id === WINDOWS_TTS_PROVIDER_ID),
    false,
  );
});

test('幂等：重复调用只登记一份，复位后可重新登记', () => {
  ensureWindowsTtsProvider('win32');
  ensureWindowsTtsProvider('win32');
  assert.equal(listCatalog().providers.filter((item) => item.id === WINDOWS_TTS_PROVIDER_ID).length, 1);
  resetVoiceProviders();
  ensureWindowsTtsProvider('win32');
  assert.equal(resolveVoice(`${WINDOWS_TTS_PROVIDER_ID}/huihui`)?.provider.id, WINDOWS_TTS_PROVIDER_ID);
});

test('未知音色 id：合成直接失败，不静默换成别的音色', async () => {
  await assert.rejects(
    WINDOWS_TTS_PROVIDER.synthesize({ text: '你好', voice: 'nonexistent', rate: 0 }),
    /unknown windows tts voice/,
  );
});
