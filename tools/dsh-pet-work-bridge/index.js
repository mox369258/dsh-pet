/**
 * DSH 桌面版 → 独立版桌宠 的会话事件转发插件（本地自用）。
 *
 * DSH 里工作状态与完成通知由 `session/event` / `agent/error` 驱动；独立版没有这些宿主事件，
 * 本插件把事件精简后 POST 给独立版的 `/dsh-pet-7340/session-event`，让独立版也能联动。
 *
 * 设计要点：
 *   - 每次发送都重读运行状态文件（端口/令牌随独立版启动变化），并按 mtime 缓存；
 *   - 失败节流记日志、绝不 throw——插件不能拖垮 DSH 会话；
 *   - session 只取 id / header.id / header.origin，event 只取 type / seq / data 且做 JSON 净化，
 *     避免把 DSH 内部的活对象（含循环引用、函数）原样序列化。
 */
import { appendFileSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

export const name = 'dsh-pet-work-bridge';

/** 事件诊断日志路径：记录每个转发的事件摘要，便于核对 DSH 发出的真实序列。 */
function eventLogPath() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh');
  return join(home, 'dsh-pet', 'work-bridge-events.log');
}

function trace(line) {
  try {
    appendFileSync(eventLogPath(), `${new Date().toISOString()} ${line}\n`, 'utf8');
  } catch {
    /* 日志失败不影响转发 */
  }
}

/**
 * 运行状态文件候选路径。换电脑时优先用环境变量 DSH_PET_RUNTIME_FILE 显式指定；
 * 未指定时按“默认 DSH_HOME → 常见盘符的程序目录本地数据”顺序发现，全部经 pid 存活校验选中真正在跑的那份。
 */
function runtimeCandidates() {
  const explicit = process.env.DSH_PET_RUNTIME_FILE;
  if (explicit && explicit.trim() !== '') return [explicit.trim()];
  const home = process.env.DSH_HOME || join(homedir(), '.dsh');
  const dirs = [join(home, 'dsh-pet')];
  // 独立版本地数据目录常见位置：各盘符的 Programs\dshpet\data。
  for (const drive of ['C', 'D', 'E', 'F']) {
    dirs.push(`${drive}:\\Programs\\dshpet\\data`);
  }
  return [...new Set(dirs)].map((dir) => join(dir, 'standalone-runtime.json'));
}

/** 净化成可 JSON 序列化的结构：丢函数/undefined/symbol，深度与数组长度设上限，破环。 */
function sanitize(value, depth = 0, seen = new WeakSet()) {
  if (value === null) return null;
  const t = typeof value;
  if (t === 'string' || t === 'boolean' || t === 'number') {
    return Number.isFinite(value) ? value : String(value);
  }
  if (t === 'undefined' || t === 'function' || t === 'symbol' || t === 'bigint') return undefined;
  if (depth > 12) return '[depth]';
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.slice(0, 200).map((v) => sanitize(v, depth + 1, seen));
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const clean = sanitize(v, depth + 1, seen);
      if (clean !== undefined) out[k] = clean;
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

/** 进程是否还活着（pid 0 信号探测；ESRCH 视为已死，EPERM 视为活着）。 */
function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

/**
 * 读运行状态：遍历所有候选，按 mtime 倒序（最新启动的优先），只认 pid 仍存活的那份。
 *
 * 为什么必须校验 pid：本机可能同时留有 DSH 目录与本地数据目录两份 runtime（切换数据目录时
 * 旧文件不会自动清理），固定顺序会连到已退出的旧实例——事件推出去石沉大海，工作动画不生效。
 */
function createRuntimeReader(logger) {
  let cached = null;
  return () => {
    // 缓存命中：文件没变且 pid 还活着
    if (cached) {
      try {
        if (statSync(cached.file).mtimeMs === cached.mtimeMs && pidAlive(cached.pid)) return cached;
      } catch {
        cached = null;
      }
    }
    const candidates = runtimeCandidates()
      .map((file) => {
        try { return { file, mtimeMs: statSync(file).mtimeMs }; } catch { return null; }
      })
      .filter(Boolean)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const { file, mtimeMs } of candidates) {
      try {
        const parsed = JSON.parse(readFileSync(file, 'utf8'));
        if (typeof parsed.port !== 'number' || typeof parsed.token !== 'string') continue;
        if (!pidAlive(parsed.pid)) continue; // 陈旧实例：跳过
        cached = { file, mtimeMs, pid: parsed.pid, port: parsed.port, token: parsed.token };
        logger.info(`[dsh-pet-work-bridge] 已连接独立版端口 ${parsed.port} (pid ${parsed.pid})`);
        return cached;
      } catch {
        // 文件不存在/暂时不可读：换下一个候选
      }
    }
    cached = null;
    return null;
  };
}

/**
 * 插件入口。用 ctx.effect 挂载监听，保证插件卸载时自动注销。
 */
export function apply(ctx) {
  const logger = ctx.logger ?? console;
  const readRuntime = createRuntimeReader(logger);
  let lastFailureAt = 0;
  let failures = 0;

  const reportFailure = (message) => {
    const now = Date.now();
    // 失败节流：60s 内只打一条，避免独立版没开时刷屏。
    if (now - lastFailureAt > 60_000 || failures === 0) {
      logger.warn(`[dsh-pet-work-bridge] ${message}`);
      lastFailureAt = now;
    }
    failures += 1;
  };

  // 串行队列：DSH 的 session/event 是有状态序列（turnFlags / settle 代际 / toolsInFlight），
  // 并发 fetch 会乱序到达，导致完成态被迟到的工具事件 invalidate、动画卡在 working。
  // 用一条 promise 链保证严格按 DSH 发出的顺序转发（FIFO）。
  let queue = Promise.resolve();
  const enqueue = (task) => {
    queue = queue.then(task, task);
    return queue;
  };

  const send = async (eventName, session, payload) => {
    const runtime = readRuntime();
    if (!runtime) {
      reportFailure('找不到独立版运行状态，事件未转发（独立版是否已启动？）');
      return;
    }
    const event = eventName === 'session/event'
      ? 'session/event'
      : 'agent/error';
    const body = event === 'session/event'
      ? { event, session, payload }
      : { event, payload };
    trace(`SEND ${event} seq=${payload?.seq ?? '-'} type=${payload?.type ?? '-'} reason=${payload?.data?.reason?.kind ?? '-'} -> port ${runtime.port}`);
    try {
      const res = await fetch(`http://127.0.0.1:${runtime.port}/dsh-pet-7340/session-event`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-dsh-pet-token': runtime.token,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) reportFailure(`转发返回 ${res.status}`);
      else failures = 0;
    } catch (error) {
      reportFailure(`转发失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const onSession = (session, event) => {
    trace(`RECV session/event seq=${event?.seq ?? '-'} type=${event?.type ?? '-'} reason=${event?.data?.reason?.kind ?? '-'}`);
    const leanSession = sanitize({
      id: session?.id,
      header: { id: session?.header?.id, origin: session?.header?.origin },
    });
    const leanEvent = sanitize({ type: event?.type, seq: event?.seq, data: event?.data });
    enqueue(() => send('session/event', leanSession, leanEvent));
  };

  const onAgentError = (payload) => {
    enqueue(() => send('agent/error', undefined, sanitize(payload)));
  };

  const mount = (fn, handler) => {
    if (typeof ctx.effect === 'function') ctx.effect(() => fn(handler));
    else {
      const dispose = fn(handler);
      ctx.on?.('dispose', dispose);
    }
  };

  mount((h) => ctx.on('session/event', h), onSession);
  mount((h) => ctx.on('agent/error', onAgentError), (p) => onAgentError(p));

  logger.info('[dsh-pet-work-bridge] 已挂载，等待独立版运行状态…');
}
