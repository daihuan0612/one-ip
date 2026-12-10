import assert from "node:assert/strict";
import test from "node:test";
import {
  fallbackGeo,
  GEO_FALLBACK_URL,
  GEO_GUIDE_URL,
} from "../worker/geo-fallback.js";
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

const whoisBody = {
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

const guideBody = {
  ip: "120.229.48.9",
  network: {
    cidr: "120.229.48.0/20",
    autonomous_system: {
      asn: 9808,
      name: "CHINAMOBILE-CN",
      organization: "China Mobile Backbone",
      country: "CN",
    },
  },
  location: {
    city: "Shenzhen",
    country: "China",
    timezone: "Asia/Shanghai",
    latitude: 22.5455,
    longitude: 114.0683,
  },
};

const routed = (handlers) => async (url) => {
  const value = String(url);
  if (value.startsWith(GEO_FALLBACK_URL)) return handlers.whois();
  if (value.startsWith(GEO_GUIDE_URL)) return handlers.guide();
  throw new Error(`unexpected ${value}`);
};

test("the Chinese source wins and its fields are kept", async () => {
  await withFetch(
    routed({
      whois: () => Response.json(whoisBody),
      guide: () => Response.json(guideBody),
    }),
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

test("the Cloudflare source covers a limited or failing Chinese source", async () => {
  await withFetch(
    routed({
      whois: () => new Response(null, { status: 429 }),
      guide: () => Response.json(guideBody),
    }),
    async () => {
      assert.deepEqual(await fallbackGeo("120.229.48.9", {}), {
        ip: "120.229.48.9",
        country: "China",
        city: "Shenzhen",
        isp: "China Mobile Backbone",
        asn: 9808,
        latitude: 22.5455,
        longitude: 114.0683,
        timezone: "Asia/Shanghai",
        source: "ip.guide",
      });
    },
  );
});

test("a field the first source omits is filled from the second", async () => {
  await withFetch(
    routed({
      whois: () =>
        Response.json({
          ip: "120.229.48.9",
          success: true,
          country: "中国",
          country_code: "CN",
          connection: { asn: 9808, isp: "China Mobile" },
        }),
      guide: () => Response.json(guideBody),
    }),
    async () => {
      const result = await fallbackGeo("120.229.48.9", {});
      assert.equal(result.country, "中国");
      assert.equal(result.country_code, "CN");
      assert.equal(result.city, "Shenzhen");
      assert.equal(result.latitude, 22.5455);
    },
  );
});

test("both fallback sources failing keeps the first reason", async () => {
  await withFetch(
    routed({
      whois: () => new Response(null, { status: 429 }),
      guide: () => new Response(null, { status: 500 }),
    }),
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
});

test("the fallback sources reject a failure flag, a mismatched address or empty data", async () => {
  for (const body of [
    { ...whoisBody, success: false },
    { ...whoisBody, ip: "8.8.8.8" },
    { ip: "120.229.48.9", success: true },
  ])
    await withFetch(
      routed({
        whois: () => Response.json(body),
        guide: () => Response.json({ ...guideBody, ip: "8.8.8.8" }),
      }),
      async () => {
        await assert.rejects(
          () => fallbackGeo("120.229.48.9", {}),
          (error) => error instanceof HttpError && error.status === 502,
        );
      },
    );
});

test("both fallback origins can be overridden", async () => {
  const seen = [];
  await withFetch(
    async (url) => {
      seen.push(String(url));
      if (String(url).startsWith("http://127.0.0.1:27529/"))
        return Response.json({ ...whoisBody, ip: "1.1.1.1" });
      return Response.json({ ...guideBody, ip: "1.1.1.1" });
    },
    async () => {
      const result = await fallbackGeo("1.1.1.1", {
        GEO_FALLBACK_URL: "http://127.0.0.1:27529/",
        GEO_GUIDE_URL: "http://127.0.0.1:27530/",
      });
      assert.equal(result.ip, "1.1.1.1");
    },
  );
  assert.ok(seen.some((url) => url.startsWith("http://127.0.0.1:27529/")));
  assert.ok(seen.some((url) => url.startsWith("http://127.0.0.1:27530/")));
});
