import { cachedJson } from "./cache.js";
import { fallbackGeo } from "./geo-fallback.js";
import { cfGeo } from "./geo.js";
import { clientIp, HttpError, json, publicIp } from "./http.js";
import { siteIcon } from "./icons.js";
import {
  geoIp,
  ipNetwork,
  ipProfile,
  lookupIp,
  lookupRegistration,
  serviceStatus,
} from "./ipbot.js";
import { mapConfig } from "./map.js";
import { rateLimit } from "./rate-limit.js";
import services from "./services.json";
import { tlsFingerprint } from "./tls-fingerprint.js";
import { registrationTarget } from "./whois.js";

/** @type {ExportedHandler<Env>} */
const KNOWN_PATHS = new Set(["/me", "/map/config", "/browser/tls-fingerprint"]);
const KNOWN_PREFIXES = [
  "/icons/",
  "/geoip/",
  "/ip/network/",
  "/ip/lookup/",
  "/ip/profile/",
  "/whois/lookup/",
  "/status/",
  "/dns",
  "/dns/",
];

const isKnownPath = (path) =>
  KNOWN_PATHS.has(path) ||
  KNOWN_PREFIXES.some((prefix) =>
    prefix.endsWith("/")
      ? path.startsWith(prefix)
      : path === prefix || path.startsWith(`${prefix}/`),
  );

/**
 * 访客自己的归属地，`request.cf` 里就有，不依赖外部数据源。
 * 拿不到真实公网 IP（本地调试、无 CF-Connecting-IP）时返回 undefined。
 */
function ownGeo(request) {
  try {
    const data = cfGeo(request);
    return publicIp(data.ip) === data.ip ? data : undefined;
  } catch {
    return undefined;
  }
}

/** 带扩展名的静态资源（含哈希文件）可以长缓存；页面外壳、目录路径和版本清单不行。 */
const SHELL_PATHS = new Set(["/app-version.json"]);
const isShellPath = (path) =>
  SHELL_PATHS.has(path) ||
  path.endsWith("/") ||
  !/\.[a-z][a-z0-9]*$/i.test(path) ||
  /\.html?$/i.test(path);

/**
 * 页面外壳（以及版本清单）不进边缘缓存：部署后各节点若还派发旧 index.html，
 * 旧 bundle 里内联的构建时间会跟新 app-version.json 对不上，前端就会一直提示“发现新版本”。
 */
function shellResponse(response) {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-cache, no-store, must-revalidate");
  headers.set("CDN-Cache-Control", "no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/worker" || url.pathname.startsWith("/worker/"))
      return new Response("Not found", { status: 404 });
    if (url.pathname !== "/api" && !url.pathname.startsWith("/api/")) {
      if (env.LOCAL_DEV === "true") {
        url.hostname = "127.0.0.1";
        url.port = "5137";
        url.protocol = "http:";
        return fetch(new Request(url, request));
      }
      const response = await env.ASSETS.fetch(request);
      if (request.method === "GET" && isShellPath(url.pathname))
        return shellResponse(response);
      return response;
    }
    try {
      const origin = request.headers.get("Origin");
      if (origin && origin !== url.origin)
        throw new HttpError(403, "仅支持同源调用");
      const path = url.pathname.slice(4).replace(/\/$/, "");
      // Removed features answer 404 for every method, before any method gate.
      if (path === "/dns" || path.startsWith("/dns/"))
        throw new HttpError(404, "接口不存在");
      if (!isKnownPath(path)) throw new HttpError(404, "接口不存在");
      if (request.method !== "GET")
        throw new HttpError(405, "不支持此请求方法");
      const key = clientIp(request) ?? "local";
      const limiter = path.startsWith("/icons/")
        ? (env.ICON_LIMITER ?? env.API_LIMITER)
        : env.API_LIMITER;
      const bucket = path.startsWith("/icons/") ? "icon" : "api";
      if (!(await rateLimit(limiter, key, bucket, 180)))
        throw new HttpError(429, "请求过于频繁，请一分钟后重试");
      if (path === "/browser/tls-fingerprint")
        return json(tlsFingerprint(request));
      if (path.startsWith("/icons/"))
        return await siteIcon(decodeURIComponent(path.slice(7)));
      if (path === "/map/config") return json(mapConfig(env));
      if (path === "/me") {
        const data = cfGeo(request);
        if (!data.ip || key === "local" || env.LOCAL_DEV === "true")
          throw new HttpError(
            503,
            "当前环境没有真实访客公网 IP，请检查部署的访客 IP 配置；不会使用示例 IP。",
          );
        try {
          publicIp(data.ip);
        } catch {
          throw new HttpError(
            503,
            "当前环境没有真实访客公网 IP，请检查部署的访客 IP 配置；不会使用示例 IP。",
          );
        }
        return json(
          request.clientIpSource
            ? await geoIp(data.ip, env).catch(() => data)
            : data,
        );
      }
      if (path.startsWith("/geoip/")) {
        const ip = publicIp(decodeURIComponent(path.slice(7)));
        // 与 ipbot 自己的 CDN 缓存周期一致：归属地数据一天内几乎不变。
        try {
          return await cachedJson(
            new URL(`/api/geoip/${encodeURIComponent(ip)}`, url.origin),
            21_600,
            // 兜底源也失败时保留 ipbot 的原始错误（429 仍报 429），别把限流说成故障。
            () =>
              geoIp(ip, env).catch(async (error) => {
                try {
                  return await fallbackGeo(ip, env);
                } catch {
                  throw error;
                }
              }),
          );
        } catch (error) {
          // 查的是访客自己 → request.cf 就有同一份归属地，不必让卡片空着。
          const own = ownGeo(request);
          if (own && own.ip === ip && (own.country || own.isp))
            return json(own);
          throw error;
        }
      }
      if (path.startsWith("/ip/network/")) {
        const ip = publicIp(decodeURIComponent(path.slice(12)));
        return await cachedJson(
          new URL(`/api/ip/network/${encodeURIComponent(ip)}`, url.origin),
          300,
          () => ipNetwork(ip, env),
          (data) =>
            data.routeAvailable &&
            data.ptrAvailable &&
            data.validations.every((item) => item.status !== "unavailable"),
        );
      }
      if (path.startsWith("/ip/lookup/")) {
        const ip = publicIp(decodeURIComponent(path.slice(11)));
        return await cachedJson(
          new URL(`/api/ip/lookup/v2/${encodeURIComponent(ip)}`, url.origin),
          21_600,
          () => lookupIp(ip, env),
          (data) => data.sources.length > 0 && data.rdap !== undefined,
        );
      }
      if (path.startsWith("/ip/profile/")) {
        const ip = publicIp(decodeURIComponent(path.slice(12)));
        return await cachedJson(
          new URL(`/api/ip/profile/${encodeURIComponent(ip)}`, url.origin),
          300,
          () => ipProfile(ip, env),
        );
      }
      if (path.startsWith("/whois/lookup/")) {
        const query = registrationTarget(decodeURIComponent(path.slice(14)));
        return await cachedJson(
          new URL(`/api/whois/lookup/${encodeURIComponent(query)}`, url.origin),
          3600,
          () => lookupRegistration(query, env),
        );
      }
      if (path.startsWith("/status/")) {
        const service = services.find((s) => s.id === path.slice(8));
        if (!service) throw new HttpError(404, "未知服务");
        if (!service.url)
          throw new HttpError(
            503,
            "该服务未提供已接入的公开状态接口，请查看官方状态页",
          );
        return await cachedJson(
          new URL(`/api/status/${service.id}`, url.origin),
          60,
          () => serviceStatus(service.id, env),
          (data) => Boolean(data.status?.indicator),
        );
      }
      throw new HttpError(404, "接口不存在");
    } catch (error) {
      if (error instanceof HttpError)
        return json({ error: error.message }, error.status);
      if (error instanceof URIError)
        return json({ error: "URL 编码无效" }, 400);
      // Never log visitor IP, request URL, credentials, or upstream error bodies.
      console.error(
        JSON.stringify({ event: "api_error", type: error?.name ?? "Error" }),
      );
      return json({ error: "查询暂时失败，请稍后重试" }, 502);
    }
  },
};
