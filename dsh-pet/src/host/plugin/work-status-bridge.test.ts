/**
 * 工作状态桥的抖动窗口契约。
 *
 * 钉住：默认 5000ms（DSH 内防工具秒回刷屏），显式 gapMs 可缩短（独立模式事件经 HTTP 串行转发、
 * 延迟更高，用短窗口避免卡顿）。working→result 在该窗口内被压，到点后补写最新快照。
 * @module dsh-pet/src/host/plugin/work-status-bridge.test
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { PollStateStore } from '../state.ts';
import { WorkStatusStore } from '../work-status.ts';
import { createWorkStatusBridge } from './work-status-bridge.ts';

function setup(gapMs?: number) {
  const state = new PollStateStore();
  const workStatus = new WorkStatusStore();
  const bridge = createWorkStatusBridge({ state, workStatus, EXTERNAL_WORK_SESSION: 'api', gapMs });
  return { state, workStatus, bridge };
}

function workStatusOf(state: PollStateStore): { state: string | null } | null {
  const section = state.read().sections.workStatus as { data: { state: string | null } | null } | undefined;
  return section?.data ?? null;
}

describe('createWorkStatusBridge —— 抖动窗口', () => {
  test('working→result 在默认窗口内被压，到点补写 result', async () => {
    const { state, workStatus, bridge } = setup();
    workStatus.setState('s1', 'working', 1);
    bridge.publishWorkStatus();
    assert.equal(workStatusOf(state)?.state, 'working');

    workStatus.setState('s1', 'result', 2);
    bridge.publishWorkStatus();
    assert.equal(workStatusOf(state)?.state, 'working', '窗口内不写 result');

    // 用短窗口验证补写机制（默认 5s 太久，这里只验证 gapMs 生效，见下一例）
    bridge.stopWorkStatusFlush();
  });

  test('gapMs 缩短后 working→result 在短窗口后补写，不等 5 秒', async () => {
    const { state, workStatus, bridge } = setup(60);
    workStatus.setState('s1', 'working', 1);
    bridge.publishWorkStatus();

    workStatus.setState('s1', 'result', 2);
    bridge.publishWorkStatus();
    assert.equal(workStatusOf(state)?.state, 'working');

    await new Promise((r) => setTimeout(r, 140));
    assert.equal(workStatusOf(state)?.state, 'result', '短窗口到点后应补写 result');
    bridge.stopWorkStatusFlush();
  });

  test('非 working→result 方向（如 thinking→working）不受抖动窗口影响，立即写', () => {
    const { state, workStatus, bridge } = setup(5000);
    workStatus.setState('s1', 'thinking', 1);
    bridge.publishWorkStatus();
    assert.equal(workStatusOf(state)?.state, 'thinking');
    workStatus.setState('s1', 'working', 2);
    bridge.publishWorkStatus();
    assert.equal(workStatusOf(state)?.state, 'working', 'thinking→working 立即写');
    bridge.stopWorkStatusFlush();
  });
});
