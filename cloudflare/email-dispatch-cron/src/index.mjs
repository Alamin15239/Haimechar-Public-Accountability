export const WORKER_REQUEST_TIMEOUT_MS = 12000;

export function dispatcherUrl(adminOrigin) {
  if (typeof adminOrigin !== "string" || !adminOrigin.trim()) {
    throw new Error("ADMIN_ORIGIN is not configured");
  }
  let origin;
  try { origin = new URL(adminOrigin); }
  catch { throw new Error("ADMIN_ORIGIN must be a valid HTTPS origin"); }
  if (origin.protocol !== "https:" || !origin.hostname || origin.username || origin.password
      || origin.pathname !== "/" || origin.search || origin.hash) {
    throw new Error("ADMIN_ORIGIN must be an HTTPS origin without a path or credentials");
  }
  return new URL("/api/email-dispatch", origin.origin);
}

export async function invokeEmailDispatcher(env, fetchImpl = globalThis.fetch) {
  if (typeof env?.EMAIL_CRON_SECRET !== "string" || env.EMAIL_CRON_SECRET.length < 32) {
    throw new Error("EMAIL_CRON_SECRET is not configured");
  }
  if (typeof env?.VERCEL_PROTECTION_BYPASS !== "string" || env.VERCEL_PROTECTION_BYPASS.length < 16) {
    throw new Error("VERCEL_PROTECTION_BYPASS is not configured");
  }
  if (typeof fetchImpl !== "function") throw new Error("Fetch is unavailable");
  const url = dispatcherUrl(env.ADMIN_ORIGIN);
  const response = await fetchImpl(url.toString(), {
    method: "GET",
    headers: {
      Authorization: "Bearer " + env.EMAIL_CRON_SECRET,
      "x-vercel-protection-bypass": env.VERCEL_PROTECTION_BYPASS,
      Accept: "application/json"
    },
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.timeout(WORKER_REQUEST_TIMEOUT_MS)
  });
  if (!response || response.status !== 200) {
    const status = Number.isInteger(response?.status) ? response.status : 0;
    throw new Error("Private email dispatcher returned HTTP " + status);
  }
  return { status: response.status };
}

export default {
  async scheduled(controller, env) {
    const result = await invokeEmailDispatcher(env);
    console.info("Email dispatch cron completed", {
      cron: controller?.cron || "*/5 * * * *",
      status: result.status
    });
  },
  async fetch() {
    return new Response("Not found", {
      status: 404,
      headers: { "Cache-Control": "no-store" }
    });
  }
};
