"use strict";

function parseBody(event) {
  if (!event.body) return {};
  if (event.isBase64Encoded) throw new Error("Base64 request bodies are not accepted");
  const contentType = String(event.headers?.["content-type"] || event.headers?.["Content-Type"] || "");
  if (!contentType.toLowerCase().includes("application/json")) return {};
  const parsed = JSON.parse(event.body);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
}

function errorResponse(statusCode, message) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    },
    body: JSON.stringify({ error: message })
  };
}

function createAdapter(handler) {
  return async function netlifyHandler(event) {
    const reqHeaders = {};
    for (const [key, value] of Object.entries(event.headers || {})) {
      reqHeaders[key.toLowerCase()] = value;
    }

    let req;
    try {
      req = {
        method: event.httpMethod || "GET",
        headers: reqHeaders,
        body: parseBody({ ...event, headers: reqHeaders }),
        query: event.queryStringParameters || {},
        url: event.rawUrl || event.path || "/"
      };
    } catch {
      return errorResponse(400, "Invalid request");
    }

    const headers = {};
    let statusCode = 200;
    let body = "";
    let sent = false;
    const res = {
      setHeader(name, value) { headers[name] = value; },
      status(code) { statusCode = code; return this; },
      json(value) {
        headers["Content-Type"] = "application/json; charset=utf-8";
        body = JSON.stringify(value);
        sent = true;
        return this;
      }
    };

    try {
      await handler(req, res);
      if (!sent) {
        statusCode = statusCode === 200 ? 204 : statusCode;
        body = "";
      }
      return { statusCode, headers, body };
    } catch {
      return errorResponse(500, "Request could not be completed");
    }
  };
}

module.exports = { createAdapter, parseBody };
