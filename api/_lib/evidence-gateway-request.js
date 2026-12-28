"use strict";

function createGatewayRequest({
  gatewayUrl,
  fetchImpl = fetch,
  timeoutMs = 15000
}) {
  if (typeof gatewayUrl !== "string" || !gatewayUrl.trim()) {
    throw new TypeError("Evidence gateway URL is required");
  }
  const base = gatewayUrl.replace(/\\/+$/, "");
  return function gatewayRequest(path, options = {}) {
    return fetchImpl(base + path, {
      ...options,
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs)
    });
  };
}

module.exports = { createGatewayRequest };
