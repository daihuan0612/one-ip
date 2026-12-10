import assert from "node:assert/strict";
import test from "node:test";
import { fallbackGeo, GEO_FALLBACK_URL } from "../worker/geo-fallback.js";
import { HttpError } from "../worker/http.js";

async function withFetch(handler, run) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
}

const sample = {
  ip: "120.229.48.9",
  success: true,
  country: "中国",
  country_code: "CN",
  region: "广东省",
  city: "深圳",
  latitude: 22.5455447,
  longitude: 114.0682607,
  connection: {
    asn: 9808,
    isp: "China Mobile Communications Group Co., LTD",
    org: "China Mobile Communications Corporation",
  },
  timezone: { id: "Asia/Shanghai" },
};

test("the fallback source maps Chinese location fields onto the Geo shape", async () => {
  await withFetch(
    async (url, init) => {
      assert.equal(
        url,
        `${GEO_FALLBACK_URL}/120.229.48.9?lang=zh-CN&fields=ip,success,country,country_code,region,city,latitude,longitude,connection,timezone`,
      );
      assert.equal(init.headers.Accept, "application/json");
      assert.equal(init.redirect, "manual");
      return Response.json(sample);
    },
    async () => {
      assert.deepEqual(await fallbackGeo("120.229.48.9", {}), {
        ip: "120.229.48.9",
        country: "中国",
        country_code: "CN",
        region: "广东省",
        city: "深圳",
        isp: "China Mobile Communications Group Co., LTD",
        asn: 9808,
        latitude: 22.5455447,
        longitude: 114.0682607,
        timezone: "Asia/Shanghai",
        source: "ipwho.is",
      });
    },
  );
});

test("GEO_FALLBACK_URL overrides the fallback origin", async () => {
  await withFetch(
    async (url) => {
      assert.match(String(url), /^http:\/\/127\.0\.0\.1:27529\/1\.1\.1\.1\?/);
      return Response.json({ ...sample, ip: "1.1.1.1" });
    },
    async () => {
      const result = await fallbackGeo("1.1.1.1", {
        GEO_FALLBACK_URL: "http://127.0.0.1:27529/",
      });
      assert.equal(result.ip, "1.1.1.1");
      assert.equal(result.source, "ipwho.is");
    },
  );
});

test("the fallback source rejects a failure flag, a mismatched address or empty data", async () => {
  for (const body of [
    { ...sample, success: false },
    { ...sample, ip: "8.8.8.8" },
    { ip: "120.229.48.9", success: true },
  ])
    await withFetch(
      async () => Response.json(body),
      async () => {
        await assert.rejects(
          () => fallbackGeo("120.229.48.9", {}),
          (error) => error instanceof HttpError && error.status === 502,
        );
      },
    );
});

test("the fallback source keeps an upstream status and transport failure as a 502", async () => {
  await withFetch(
    async () => new Response(null, { status: 429 }),
    async () => {
      await assert.rejects(
        () => fallbackGeo("1.1.1.1", {}),
        (error) =>
          error instanceof HttpError &&
          error.status === 502 &&
          error.message.includes("429"),
      );
    },
  );
  await withFetch(
    async () => {
      throw new TypeError("unreachable");
    },
    async () => {
      await assert.rejects(
        () => fallbackGeo("1.1.1.1", {}),
        (error) => error instanceof HttpError && error.status === 502,
      );
    },
  );
});
