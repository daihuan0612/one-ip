import { HttpError, publicIp } from "./http.js";

/**
 * ipbot 的免 key 路由（`/geoip`、`/ip/lookup`、`/ip/profile`）按客户端 IP 限流，
 * 而 Worker 的出站 IP 是 Cloudflare 的共享地址，全站访客共用一份配额 —— 打满时整站
 * `/api/geoip/*` 一起 429，卡片就只剩「归属信息暂不可用」。
 *
 * 这里补一个同样免 key、https、支持中文的兜底源，只取归属地基础字段；主源仍然是 ipbot。
 */
export const GEO_FALLBACK_URL = "https://ipwho.is";

const FIELDS =
  "ip,success,country,country_code,region,city,latitude,longitude,connection,timezone";

export async function fallbackGeo(value, env) {
  const ip = publicIp(value);
  const base = (env?.GEO_FALLBACK_URL?.trim() || GEO_FALLBACK_URL).replace(
    /\/+$/,
    "",
  );
  let data;
  try {
    const response = await fetch(
      `${base}/${encodeURIComponent(ip)}?lang=zh-CN&fields=${FIELDS}`,
      {
        headers: { Accept: "application/json" },
        redirect: "manual",
        signal: AbortSignal.timeout(8_000),
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw new HttpError(502, `归属地兜底源暂不可用 (${response.status})`);
    }
    data = await response.json();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(502, "归属地兜底源连接失败或超时");
  }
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
