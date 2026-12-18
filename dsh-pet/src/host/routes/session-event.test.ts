/**
 * 会话事件注入路由的契约。
 *
 * 钉住两件事：事件被原样 emit 给宿主监听器（工作联动链路的入口），
 * 以及只放行白名单事件、验形状——外部程序不该能借这条路由触发任意宿主内部事件。
 * @module dsh-pet/src/host/routes/session-event.test
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { handleSessionEventRoutes } from './session-event.ts';
import type { PetRouteDeps, RouteInput } from './types.ts';

/** 最小依赖桩：只需一个记录调用的 emit。 */
function deps(emitted: Array<{ name: string; args: unknown[] }>): PetRouteDeps {
  return {
    ctx: {
      emit: (name: string, ...args: unknown[]) => {
        emitted.push({ name, args });
      },
    },
  } as unknown as PetRouteDeps;
}

/** 构造一次 POST 请求。 */
function input(body: unknown): RouteInput {
  return {
    url: new URL('http://127.0.0.1/dsh-pet-7340/session-event'),
    rest: 'session-event',
    method: 'POST',
    body: JSON.stringify(body),
  };
}

describe('handleSessionEventRoutes —— 会话事件注入', () => {
  test('未命中路径返回 undefined，交给下一个处理器', async () => {
    const emitted: Array<{ name: string; args: unknown[] }> = [];
    const result = await handleSessionEventRoutes(deps(emitted), {
      ...input({ event: 'session/event', session: {} }),
      rest: 'other',
    });
    assert.equal(result, undefined);
  });

  test('session/event：session 与 payload 原样 emit，含 seq 与工具详情字段', async () => {
    const emitted: Array<{ name: string; args: unknown[] }> = [];
    const session = { id: 'session-1', header: { id: 'session-1' } };
    const payload = { type: 'tool/call', seq: 7, data: { name: 'read_file' } };
    const result = await handleSessionEventRoutes(deps(emitted), input({ event: 'session/event', session, payload }));
    assert.equal(result?.kind, 'json');
    assert.equal(emitted.length, 1);
    assert.equal(emitted[0]?.name, 'session/event');
    assert.deepEqual(emitted[0]?.args, [session, payload]);
  });

  test('agent/error：payload 作为单个错误实参 emit', async () => {
    const emitted: Array<{ name: string; args: unknown[] }> = [];
    await handleSessionEventRoutes(
      deps(emitted),
      input({ event: 'agent/error', payload: { error: { message: 'boom' } } }),
    );
    assert.equal(emitted[0]?.name, 'agent/error');
    assert.deepEqual(emitted[0]?.args, [{ error: { message: 'boom' } }]);
  });

  test('非白名单事件名被拒，不 emit', async () => {
    const emitted: Array<{ name: string; args: unknown[] }> = [];
    const result = await handleSessionEventRoutes(deps(emitted), input({ event: 'command/execute', session: {} }));
    assert.equal(result?.kind, 'json');
    assert.deepEqual(result, {
      kind: 'json',
      status: 200,
      obj: {
        ok: false,
        reason: 'bad-request',
        message: 'event 必须是 session/event / agent/error 之一',
      },
    });
    assert.equal(emitted.length, 0);
  });

  test('session/event 缺 session 对象被拒', async () => {
    const emitted: Array<{ name: string; args: unknown[] }> = [];
    const result = await handleSessionEventRoutes(deps(emitted), input({ event: 'session/event' }));
    assert.equal((result as { obj: { reason: string } })?.obj?.reason, 'bad-request');
    assert.equal(emitted.length, 0);
  });

  test('非 POST 方法返回 405', async () => {
    const emitted: Array<{ name: string; args: unknown[] }> = [];
    const result = await handleSessionEventRoutes(deps(emitted), {
      ...input({ event: 'session/event', session: {} }),
      method: 'GET',
    });
    assert.ok(result && result.kind === 'json');
    assert.equal(result.status, 405);
    assert.equal(emitted.length, 0);
  });

  test('坏 JSON 返回 400', async () => {
    const emitted: Array<{ name: string; args: unknown[] }> = [];
    const result = await handleSessionEventRoutes(deps(emitted), {
      ...input({}),
      body: '{bad json',
    });
    assert.ok(result && result.kind === 'json');
    assert.equal(result.status, 400);
    assert.equal(emitted.length, 0);
  });
});
