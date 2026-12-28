const { neon } = require("@neondatabase/serverless");

function createHandler({ env = process.env, getSql = (url) => neon(url), logger = console } = {}) {
  const headers = {
    "Cache-Control": "no-store, max-age=0",
    "X-Content-Type-Options": "nosniff",
    "Content-Type": "application/json; charset=utf-8"
  };

  return async function handler(event) {
    if (event.httpMethod !== "GET") {
      return { statusCode: 405, headers: { ...headers, Allow: "GET" }, body: JSON.stringify({ status: "error", message: "Method not allowed" }) };
    }
    if (!env.DATABASE_URL) {
      return { statusCode: 503, headers, body: JSON.stringify({ status: "unavailable", database: "not_configured" }) };
    }

    try {
      const sql = getSql(env.DATABASE_URL);
      await sql`SELECT 1`;
      return { statusCode: 200, headers, body: JSON.stringify({ status: "ok", database: "connected" }) };
    } catch (error) {
      logger.error("Database health check failed:", error?.message || "unknown error");
      return { statusCode: 503, headers, body: JSON.stringify({ status: "unavailable", database: "connection_failed" }) };
    }
  };
}

exports.handler = createHandler();
exports.createHandler = createHandler;
