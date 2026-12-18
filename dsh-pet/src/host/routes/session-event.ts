/**
 * 会话事件注入：让独立模式也能跑工作联动。
 *
 * DSH 里工作状态与通知由 `session/event`、`agent/error` 驱动；独立模式的伪 ctx 没有宿主事件源，
 * 这里提供一条 HTTP 入口，外部（DSH 转发插件或其他自动化）把事件原样 POST 进来，转成
 * `ctx.emit(...)`，于是宿主半侧那套监听器原样生效，不需要第二套实现。
 *
 * 只做「验形状 → emit」，不生成状态、不渲染气泡（归 session-watch 与 work-status-bridge）。
 * 鉴权由外层服务统一负责（写操作必须带令牌），本模块不重复判断。
 * @module dsh-pet/src/host/routes/session-event
 */
import type { RouteResult } from '../http.ts';
import { failResult, invalidJson, methodNotAllowed, okResult, payloadTooLarge } from './result.ts';
import type { PetRouteDeps, RouteInput } from './types.ts';

/** 单条事件体上限：事件 JSON 通常几百字节，1 MiB 足够且能挡住误投的大对象。 */
const MAX_EVENT_BYTES = 1024 * 1024;

/** 允许注入的事件名白名单：只放行工作联动真正消费的两类，避免外部任意触发宿主内部事件。 */
const ALLOWED_EVENTS = ['session/event', 'agent/error'] as const;
type InjectableEvent = (typeof ALLOWED_EVENTS)[number];

function isInjectableEvent(value: unknown): value is InjectableEvent {
  return typeof value === 'string' && (ALLOWED_EVENTS as readonly string[]).includes(value);
}

/**
 * 会话事件领域：未命中返回 undefined，命中返回应答。
 *
 * @param deps - 路由依赖；只用到 `ctx.emit`。
 * @param input - 本次请求，body 为 `{ event: 事件名, session?, event?, payload? }`。
 * @returns 命中则应答，否则 undefined 交给下一个处理器。
 */
export async function handleSessionEventRoutes(
  deps: PetRouteDeps,
  input: RouteInput,
): Promise<RouteResult | undefined> {
  // 正向比较：契约检查只扫描正向的字面量分支，反向守卫它看不见（注释里也不写字面量）。
  const isSessionEvent = input.rest === 'session-event';
  if (!isSessionEvent) return undefined;
  if (input.method !== 'POST') return methodNotAllowed();
  if (Buffer.byteLength(input.body ?? '', 'utf8') > MAX_EVENT_BYTES) return payloadTooLarge('body too large');

  let parsed: unknown;
  try {
    parsed = JSON.parse(input.body ?? '');
  } catch {
    return invalidJson();
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return invalidJson();

  const body = parsed as {
    event?: unknown;
    session?: unknown;
    payload?: unknown;
  };
  if (!isInjectableEvent(body.event)) {
    return failResult('bad-request', `event 必须是 ${ALLOWED_EVENTS.join(' / ')} 之一`);
  }

  const emit = deps.ctx.emit;
  if (typeof emit !== 'function') {
    return failResult('unsupported', '当前宿主不支持事件注入');
  }

  if (body.event === 'session/event') {
    if (!body.session || typeof body.session !== 'object') {
      return failResult('bad-request', 'session/event 需要提供 session 对象');
    }
    // event 载荷可为任意对象；缺省给空对象，监听器内部各自宽松读取字段（缺 type 会自行忽略）。
    const event = body.payload ?? {};
    if (typeof event !== 'object') return failResult('bad-request', 'payload 必须是对象');
    emit('session/event', body.session, event);
    return okResult({ ok: true, event: 'session/event' });
  }

  // agent/error：载荷只有错误对象，监听器读 payload?.error。
  emit('agent/error', body.payload ?? {});
  return okResult({ ok: true, event: 'agent/error' });
}
