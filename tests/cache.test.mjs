import assert from "node:assert/strict";
import test from "node:test";
import { memoryCache } from "../server/memory-cache.mjs";
import { cachedJson } from "../worker/cache.js";
import { HttpError } from "../worker/http.js";

const freshCache = () => {
  globalThis.caches = { default: memoryCache() };
};

test("edge cache serves a fresh entry without asking the upstream again", async () => {
  freshCache();
  const url = new URL("https://ip.example.com/api/geoip/1.1.1.1");
  await cachedJson(url, 3600, async () => ({
    ip: "1.1.1.1",
    country: "China",
  }));
  let calls = 0;
  const response = await cachedJson(url, 3600, async () => {
    calls += 1;
    return { ip: "1.1.1.1", country: "Other" };
  });
  assert.equal(calls, 0);
  assert.deepEqual(await response.json(), { ip: "1.1.1.1", country: "China" });
});

test("a stale entry outlives an upstream rate limit", async () => {
  freshCache();
  const url = new URL("https://ip.example.com/api/geoip/8.8.8.8");
  await cachedJson(url, 60, async () => ({
    ip: "8.8.8.8",
    country: "United States",
  }));
  const response = await cachedJson(url, 0, async () => {
    throw new HttpError(429, "外部数据源限流，请稍后重试");
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ip: "8.8.8.8",
    country: "United States",
  });
});

test("without a stored answer an upstream failure still reaches the caller", async () => {
  freshCache();
  const url = new URL("https://ip.example.com/api/geoip/9.9.9.9");
  await assert.rejects(
    cachedJson(url, 60, async () => {
      throw new HttpError(429, "外部数据源限流，请稍后重试");
    }),
    (error) => error instanceof HttpError && error.status === 429,
  );
});

test("concurrent misses ask the upstream once and share the answer", async () => {
  freshCache();
  const url = new URL("https://ip.example.com/api/geoip/1.0.0.1");
  let calls = 0;
  const responses = await Promise.all(
    Array.from({ length: 5 }, () =>
      cachedJson(url, 60, async () => {
        calls += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return { ip: "1.0.0.1", hit: calls };
      }),
    ),
  );
  assert.equal(calls, 1);
  for (const response of responses)
    assert.deepEqual(await response.json(), { ip: "1.0.0.1", hit: 1 });
});

test("an unfiltered upstream answer is never cached", async () => {
  freshCache();
  const url = new URL("https://ip.example.com/api/geoip/1.0.0.2");
  await cachedJson(
    url,
    60,
    async () => ({ ip: "1.0.0.2", complete: false }),
    (data) => data.complete,
  );
  const response = await cachedJson(url, 60, async () => ({
    ip: "1.0.0.2",
    complete: true,
  }));
  assert.deepEqual(await response.json(), { ip: "1.0.0.2", complete: true });
});

test("entries written by the previous cache format are refreshed once", async () => {
  freshCache();
  const url = new URL("https://ip.example.com/api/geoip/1.0.0.3");
  await globalThis.caches.default.put(
    new Request(url),
    new Response(JSON.stringify({ ip: "1.0.0.3", legacy: true }), {
      headers: {
        "Cache-Control": "public, max-age=604800",
        "Content-Type": "application/json",
      },
    }),
  );
  const response = await cachedJson(url, 60, async () => ({
    ip: "1.0.0.3",
    legacy: false,
  }));
  assert.deepEqual(await response.json(), { ip: "1.0.0.3", legacy: false });
});
