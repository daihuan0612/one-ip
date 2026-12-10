import { json } from "./http.js";

/**
 * 缓存条目活得比 TTL 长：上游（ipbot）限流或超时时，最后一次成功的结果仍然能顶上去，
 * 前端就不会把“归属信息暂不可用”当成常态。
 */
const STALE_TTL = 60 * 60 * 24 * 7;
/** 同一个 key 并发冷启动只回源一次，避免限流期间自己把上游打爆。 */
const inflight = new Map();

const isEntry = (value) =>
  Boolean(value) &&
  typeof value === "object" &&
  value.v === 1 &&
  "data" in value;

export async function cachedJson(url, ttl, load, cacheable = () => true) {
  const cache = globalThis.caches?.default;
  const cacheUrl = new URL(url);
  cacheUrl.search = "";
  cacheUrl.hash = "";
  const key = new Request(cacheUrl);
  const stored = await cache?.match(key).catch(() => undefined);
  const entry = await stored?.json().catch(() => undefined);
  if (isEntry(entry) && Date.now() - entry.at < ttl * 1000)
    return json(entry.data);
  const refresh = () => {
    const pending = inflight.get(cacheUrl.href);
    if (pending) return pending;
    const promise = (async () => {
      try {
        const data = await load();
        if (cache && cacheable(data)) {
          const body = JSON.stringify({ v: 1, at: Date.now(), data });
          const saved = new Response(body, {
            headers: {
              "Content-Type": "application/json",
              "Cache-Control": `public, max-age=${STALE_TTL}`,
            },
          });
          await cache.put(key, saved).catch(() => {});
        }
        return data;
      } finally {
        inflight.delete(cacheUrl.href);
      }
    })();
    inflight.set(cacheUrl.href, promise);
    return promise;
  };
  try {
    return json(await refresh());
  } catch (error) {
    // 过期条目也是真数据：上游这次失败就先拿它顶住，不把错误抛给访客。
    if (isEntry(entry)) return json(entry.data);
    throw error;
  }
}
