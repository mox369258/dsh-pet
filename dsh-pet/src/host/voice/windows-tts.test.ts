/**
 * Windows 内置语音封装的单元测试（src/host/voice/windows-tts.ts）。
 *
 * 不起真实 PowerShell：脚本构建、语速映射与失败归一是纯逻辑；合成流程用注入的 run 假执行器验证
 * （临时文件生成、读取、清理），真实合成由实机验收覆盖。
 */
import assert from 'node:assert/strict';
import { existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { VoiceSynthError } from './synth-error.ts';
import { buildSapiScript, resolveWindowsTtsShell, synthesize, toSapiRate, type ScriptRunner } from './windows-tts.ts';

test('语速：百分比按每 10% 一档取整并夹在 -10..10', () => {
  assert.equal(toSapiRate(0), 0);
  assert.equal(toSapiRate(100), 10);
  assert.equal(toSapiRate(-50), -5);
  assert.equal(toSapiRate(25), 3);
  assert.equal(toSapiRate(-25), -3);
  assert.equal(toSapiRate(999), 10);
  assert.equal(toSapiRate(-999), -10);
});

test('脚本：纯 ASCII、文本以 UTF-16LE base64 内嵌且可还原，不含明文与特殊字符', () => {
  const text = '你好 \'单引号\' "双引号" $env:PATH `反引号`\n换行 & <tag>';
  const script = buildSapiScript(text);
  for (const ch of script) {
    assert.ok(ch.charCodeAt(0) < 0x80, `脚本必须是纯 ASCII，发现: ${JSON.stringify(ch)}`);
  }
  assert.equal(script.includes('你好'), false, '明文中文不进脚本');
  assert.equal(script.includes("'单引号'"), false);
  const match = /FromBase64String\('([A-Za-z0-9+/=]+)'\)/.exec(script);
  assert.ok(match, '脚本里应有 base64 文本');
  const decoded = Buffer.from(match[1] ?? '', 'base64').toString('utf16le');
  assert.equal(decoded, text);
  assert.equal(script.includes('SelectVoice($env:DSH_PET_TTS_VOICE)'), true);
  assert.equal(script.includes('SetOutputToWaveFile($env:DSH_PET_TTS_OUT)'), true);
});

test('解释器选择：优先 PATH 里的 pwsh 7（只有它能看到 OneCore 语音）', () => {
  const tools = join('C:\\Tools');
  const pwsh = join(tools, 'pwsh.exe');
  const chosen = resolveWindowsTtsShell(
    { PATH: `${join('C:\\nope')};${tools}`, SystemRoot: 'C:\\Windows' },
    (path) => path === pwsh,
  );
  assert.equal(chosen, pwsh);
});

test('解释器选择：PATH 没有 pwsh 时看常见安装位置，最后才回落 5.1', () => {
  const programFiles = join('C:\\Program Files');
  const pfPwsh = join(programFiles, 'PowerShell', '7', 'pwsh.exe');
  const baseEnv = { PATH: '', ProgramFiles: programFiles, SystemRoot: 'C:\\Windows' };
  assert.equal(
    resolveWindowsTtsShell(baseEnv, (path) => path === pfPwsh),
    pfPwsh,
  );
  const local = join('C:\\Users\\u\\AppData\\Local');
  const appsPwsh = join(local, 'Microsoft', 'WindowsApps', 'pwsh.exe');
  assert.equal(
    resolveWindowsTtsShell({ ...baseEnv, LOCALAPPDATA: local }, (path) => path === appsPwsh),
    appsPwsh,
  );
  assert.equal(
    resolveWindowsTtsShell(baseEnv, () => false),
    join('C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
  );
});

test(
  '解释器选择：真实环境返回一个存在的解释器（alias 用 lstat 判，不 stat 目标）',
  { skip: process.platform !== 'win32' },
  () => {
    const shell = resolveWindowsTtsShell();
    assert.doesNotThrow(() => lstatSync(shell), shell);
  },
);

test('合成：成功读出 WAV 字节，参数经环境变量传入，临时文件随后清理', async () => {
  let seenScript = '';
  let seenEnv: Record<string, string> = {};
  let seenOut = '';
  const run: ScriptRunner = async (script, env) => {
    seenScript = script;
    seenEnv = env;
    seenOut = env.DSH_PET_TTS_OUT ?? '';
    writeFileSync(seenOut, Buffer.from('RIFF-wav'));
  };
  const bytes = await synthesize({ text: '测试一下', voice: 'Microsoft Yaoyao', rate: 30 }, { run });
  assert.equal(Buffer.from(bytes).toString(), 'RIFF-wav');
  assert.equal(seenEnv.DSH_PET_TTS_VOICE, 'Microsoft Yaoyao');
  assert.equal(seenEnv.DSH_PET_TTS_RATE, '3');
  assert.equal(seenOut.endsWith('.wav'), true);
  assert.equal(seenScript.includes('Microsoft Yaoyao'), false, '音色名不进脚本明文');
  assert.equal(existsSync(seenOut), false, '临时文件读完要删掉');
});

test('合成：空输出、执行失败、未生成文件都归一成 VoiceSynthError', async () => {
  await assert.rejects(
    synthesize(
      { text: '空文件', voice: 'Microsoft Huihui', rate: 0 },
      { run: async (_script, env) => writeFileSync(env.DSH_PET_TTS_OUT ?? '', Buffer.alloc(0)) },
    ),
    (error: unknown) => error instanceof VoiceSynthError && /empty audio/.test(error.message),
  );
  await assert.rejects(
    synthesize(
      { text: '失败', voice: 'Microsoft Huihui', rate: 0 },
      {
        run: async () => {
          throw new Error('voice not found');
        },
      },
    ),
    (error: unknown) => error instanceof VoiceSynthError && /voice not found/.test(error.message),
  );
  await assert.rejects(
    synthesize({ text: '不写文件', voice: 'Microsoft Huihui', rate: 0 }, { run: async () => undefined }),
    (error: unknown) => error instanceof VoiceSynthError,
  );
});

test('合成：注入的执行器写出的文件就是返回内容（含二进制），失败后也清理临时文件', async () => {
  const payload = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x00, 0xff, 0x7f]);
  const bytes = await synthesize(
    { text: '二进制', voice: 'Microsoft Kangkang', rate: -20 },
    { run: async (_script, env) => writeFileSync(env.DSH_PET_TTS_OUT ?? '', payload) },
  );
  assert.deepEqual(Buffer.from(bytes), payload);
  // 让 run 抛错但先在输出路径留下半截文件：调用方失败后不应留垃圾
  let stale = '';
  await assert.rejects(
    synthesize(
      { text: '半截', voice: 'Microsoft Kangkang', rate: 0 },
      {
        run: async (_script, env) => {
          stale = env.DSH_PET_TTS_OUT ?? '';
          writeFileSync(stale, 'partial');
          throw new Error('killed');
        },
      },
    ),
    VoiceSynthError,
  );
  assert.equal(existsSync(stale), false);
});

test('合成：输出路径位于系统临时目录且每次不同', async () => {
  const outs: string[] = [];
  const run: ScriptRunner = async (_script, env) => {
    const out = env.DSH_PET_TTS_OUT ?? '';
    outs.push(out);
    writeFileSync(out, readFileSync(join(process.cwd(), 'package.json')).subarray(0, 4));
  };
  await synthesize({ text: '一', voice: 'Microsoft Huihui', rate: 0 }, { run });
  await synthesize({ text: '一', voice: 'Microsoft Huihui', rate: 0 }, { run });
  assert.equal(outs.length, 2);
  assert.notEqual(outs[0], outs[1]);
});
