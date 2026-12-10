import { HttpError, publicIp } from "./http.js";

/**
 * ipbot 的免 key 路由（`/geoip`、`/ip/lookup`、`/ip/profile`）按客户端 IP 限流，
 * 而 Worker 的出站 IP 是 Cloudflare 的共享地址，全站访客共用一份配额 —— 打满时整站
 * `/api/geoip/*` 一起 429，卡片就只剩「归属信息暂不可用」。
 *
 * 这里并发问两个同样免 key 的兜底源，字段互补：
 * · ipwho.is —— 中文地名 + `country_code`（国旗要用），但额度按 IP 计；
 * · ip.guide —— Cloudflare 自己的服务，和 Worker 同网络，最不容易被拦，
 *   但只给英文地名、不给国家代码。
 * 主源仍然是 ipbot，这里只在它失败时补位。
 */
export const GEO_FALLBACK_URL = "https://ipwho.is";
export const GEO_GUIDE_URL = "https://ip.guide";

const WHOIS_FIELDS =
  "ip,success,country,country_code,region,city,latitude,longitude,connection,timezone";

async function jsonOf(url, timeoutMs) {
  let response;
  try {
    response = await fetch(url, {
      headers: { Accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new HttpError(502, "归属地兜底源连接失败或超时");
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new HttpError(502, `归属地兜底源暂不可用 (${response.status})`);
  }
  return response.json();
}

async function whoisGeo(ip, env) {
  const base = (env?.GEO_FALLBACK_URL?.trim() || GEO_FALLBACK_URL).replace(
    /\/+$/,
    "",
  );
  const data = await jsonOf(
    `${base}/${encodeURIComponent(ip)}?lang=zh-CN&fields=${WHOIS_FIELDS}`,
    8_000,
  );
  if (
    data?.success === false ||
    data?.ip !== ip ||
    (!data?.country && !data?.connection?.isp)
  )
    throw new HttpError(502, "归属地兜底源未返回有效结果");
  return {
    ip,
    country: data.country ?? undefined,
    country_code: data.country_code ?? undefined,
    region: data.region ?? undefined,
    city: data.city ?? undefined,
    isp: data.connection?.isp ?? data.connection?.org ?? undefined,
    asn: data.connection?.asn ?? undefined,
    latitude: typeof data.latitude === "number" ? data.latitude : undefined,
    longitude: typeof data.longitude === "number" ? data.longitude : undefined,
    timezone: data.timezone?.id ?? undefined,
    source: "ipwho.is",
  };
}

async function guideGeo(ip, env) {
  const base = (env?.GEO_GUIDE_URL?.trim() || GEO_GUIDE_URL).replace(
    /\/+$/,
    "",
  );
  const data = await jsonOf(`${base}/${encodeURIComponent(ip)}`, 5_000);
  if (data?.ip !== ip) throw new HttpError(502, "归属地兜底源未返回有效结果");
  const location = data.location ?? {};
  const system = data.network?.autonomous_system ?? {};
  const isp = system.organization ?? system.name;
  if (!location.country && !isp)
    throw new HttpError(502, "归属地兜底源未返回有效结果");
  return {
    ip,
    country: location.country ?? undefined,
    city: location.city ?? undefined,
    isp: isp ?? undefined,
    asn: typeof system.asn === "number" ? system.asn : undefined,
    latitude:
      typeof location.latitude === "number" ? location.latitude : undefined,
    longitude:
      typeof location.longitude === "number" ? location.longitude : undefined,
    timezone: location.timezone ?? undefined,
    source: "ip.guide",
  };
}

/** 先填的字段优先，后面的只补空缺。 */
function merge(sources) {
  const out = {};
  for (const source of sources) {
    for (const [key, value] of Object.entries(source ?? {}))
      if (value !== undefined && out[key] === undefined) out[key] = value;
  }
  return out;
}

export async function fallbackGeo(value, env) {
  const ip = publicIp(value);
  const [whois, guide] = await Promise.allSettled([
    whoisGeo(ip, env),
    guideGeo(ip, env),
  ]);
  const merged = merge([
    whois.status === "fulfilled" ? whois.value : undefined,
    guide.status === "fulfilled" ? guide.value : undefined,
  ]);
  if (!merged.ip || (!merged.country && !merged.isp))
    throw whois.status === "rejected"
      ? whois.reason
      : new HttpError(502, "归属地兜底源未返回有效结果");
  return merged;
}
