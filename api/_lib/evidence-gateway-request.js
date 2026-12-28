"use strict";

function createGatewayRequest({
  gatewayUrl,
  fetchImpl = fetch,
  timeoutMs = 15000
}) {
  const resolveGatewayUrl = typeof gatewayUrl === "function"
    ? gatewayUrl
    : () => gatewayUrl;

  return function gatewayRequest(path, options = {}) {
    const configuredUrl = resolveGatewayUrl();
    if (typeof configuredUrl !== "string" || !configuredUrl.trim()) {
      throw new TypeError("Evidence gateway URL is required");
    }
    const base = configuredUrl.replace(/\\/+$/, "");
    return fetchImpl(base + path, {
      ...options,
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs)
    });
  };
}

module.exports = { createGatewayRequest };
