import { HttpError, publicIp, upstream } from "./http.js";

/**
 * ipbot (https://ipbot.net) is the only data source: IP data, WHOIS,
 * network routing and service status.
 */
export const IPBOT_API_URL = "https://api.ipbot.net";

function sameIp(value, ip) {
  try {
    return publicIp(value) === ip;
  } catch {
    return false;
  }
}

function base(env) {
  return (env?.IPBOT_API_URL?.trim() || IPBOT_API_URL).replace(/\/+$/, "");
}

/** This site's origin as ipbot sees it; huzhihui.com is on ipbot's partner whitelist. */
export const IPBOT_ORIGIN = "https://ip.huzhihui.com";

/**
 * ipbot whitelists partner domains by `Origin` (`PARTNER_DOMAINS` on ipbot): those calls
 * need no page session and are not rate limited. `IPBOT_ORIGIN` overrides it for a fork
 * on another whitelisted domain.
 *
 * `Origin` is opt-in: ipbot answers a request *with* `Origin` using
 * `Cache-Control: no-store`, so every such call bypasses its CDN and hits the origin,
 * where the shared Cloudflare egress IP is rate limited (429). Keyless routes therefore
 * go out without `Origin` and are served from ipbot's own `s-maxage=21600` cache.
 */
function headers(env, extra = {}, whitelisted = false) {
  const value = { Accept: "application/json", ...extra };
  if (whitelisted) value.Origin = env?.IPBOT_ORIGIN?.trim() || IPBOT_ORIGIN;
  return value;
}

/**
 * GET one of ipbot's public IP routes. `IPBOT_API_URL` points at a self-hosted ipbot;
 * it defaults to the public instance.
 *
 * `whitelisted` decides whether `Origin` goes out: `/ip/profile` and `/ip/lookup` answer
 * 403 to anonymous callers, so they need it; `/geoip` is keyless either way, and without
 * `Origin` ipbot serves it from its own CDN cache instead of the rate-limited origin.
 */
export async function ipbot(env, path, maxBytes, whitelisted = false) {
  return upstream(
    `${base(env)}/api${path}`,
    { headers: headers(env, {}, whitelisted), redirect: "manual" },
    maxBytes,
  );
}

/**
 * Calls a whitelist-only route (status, WHOIS, network). ipbot's own 4xx messages
 * (invalid target, unknown service) reach the visitor; anything else is a 502.
 */
async function partner(env, path, init = {}, maxBytes = 2_000_000) {
  let response;
  try {
    response = await fetch(`${base(env)}/api${path}`, {
      ...init,
      headers: headers(env, init.headers, true),
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new HttpError(502, "外部数据源连接失败或超时");
  }
  if (!response.ok) {
    const error = await response.json().catch(() => undefined);
    const status = response.status;
    if (status === 429) throw new HttpError(429, "外部数据源限流，请稍后重试");
    // 401/403 mean this origin is not whitelisted: an operator problem, not the visitor's.
    if (
      status >= 400 &&
      status < 500 &&
      status !== 401 &&
      status !== 403 &&
      error?.error
    )
      throw new HttpError(status, String(error.error).slice(0, 200));
    throw new HttpError(502, `外部数据源暂不可用 (${status})`);
  }
  const length = Number(response.headers.get("Content-Length"));
  if (length > maxBytes) {
    await response.body?.cancel();
    throw new HttpError(502, "外部数据源响应过大");
  }
  const text = await response.text();
  if (text.length > maxBytes) throw new HttpError(502, "外部数据源响应过大");
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(502, "外部数据源返回了无效数据");
  }
}

/** ipbot labels third-party monitors by provider; the site only names ipbot. */
const monitorLabel = /\s*\(UptimeRobot\)\s*$/i;

/** Current state, components and incidents of one catalog service. */
export async function serviceStatus(id, env) {
  const data = await partner(env, `/status/${encodeURIComponent(id)}`);
  if (!data?.status?.status?.indicator)
    throw new HttpError(502, data?.error || "官方状态数据暂不可用");
  const status = { ...data.status };
  if (/uptimerobot\.com/i.test(String(status.source ?? "")))
    delete status.source;
  if (Array.isArray(status.components))
    status.components = status.components.map((component) =>
      typeof component?.name === "string"
        ? { ...component, name: component.name.replace(monitorLabel, "") }
        : component,
    );
  return status;
}

/** Location for one public IP. */
export async function geoIp(value, env) {
  const ip = publicIp(value);
  const data = await ipbot(env, `/geoip/${encodeURIComponent(ip)}`, 64_000);
  if (!sameIp(data?.ip, ip) || (!data.country && !data.isp))
    throw new Error("IP 归属地数据源未返回有效结果");
  return {
    ip,
    country: data.country ?? undefined,
    country_code: data.country_code ?? undefined,
    region: data.region ?? undefined,
    city: data.city ?? undefined,
    isp: data.isp ?? undefined,
    asn: data.asn ?? undefined,
    latitude: data.latitude ?? undefined,
    longitude: data.longitude ?? undefined,
    timezone: data.timezone ?? undefined,
    source: "ipbot",
  };
}

const coordinate = (value, limit) =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  Math.abs(value) <= limit
    ? value
    : undefined;

/** Location, per-dataset sources and RDAP for one public IP. */
export async function lookupIp(value, env) {
  const ip = publicIp(value);
  const data = await ipbot(
    env,
    `/ip/lookup/${encodeURIComponent(ip)}`,
    undefined,
    true,
  );
  const geo = data?.geo;
  if (!sameIp(geo?.ip, ip)) throw new Error("IP 数据源返回的地址不匹配");
  return {
    geo: { ...geo, ip, source: "ipbot" },
    sources: (Array.isArray(data.sources) ? data.sources : []).map(
      (source) => ({
        ip,
        source: `ipbot / ${source?.src ?? "—"}`,
        country: source?.country ?? undefined,
        country_code: source?.country_code ?? undefined,
        region: source?.region ?? undefined,
        city: source?.city ?? undefined,
        latitude: coordinate(source?.lat, 90),
        longitude: coordinate(source?.lon, 180),
      }),
    ),
    rdap: data.rdap ?? undefined,
  };
}

/** Full flat profile: location, network, intel flags, scores, history, rDNS and routing. */
export async function ipProfile(value, env) {
  const ip = publicIp(value);
  const data = await ipbot(
    env,
    `/ip/profile/${encodeURIComponent(ip)}`,
    undefined,
    true,
  );
  if (!sameIp(data?.ip, ip)) throw new Error("IP 数据源返回的地址不匹配");
  return data;
}

/** Prefix, origin ASNs, RPKI, rDNS and upstream topology of one public IP. */
export const ipNetwork = (ip, env) =>
  partner(env, `/ip/network/${encodeURIComponent(ip)}`);

/** RDAP registration for a domain, IP or AS number already checked by `registrationTarget`. */
export const lookupRegistration = (query, env) =>
  partner(env, `/whois/lookup/${encodeURIComponent(query)}`);
