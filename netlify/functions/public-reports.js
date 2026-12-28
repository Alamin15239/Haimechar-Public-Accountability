const { neon } = require("@neondatabase/serverless");

function createHandler({ env = process.env, getSql = (url) => neon(url), logger = console } = {}) {
  return async function handler(event) {
    const headers = {
      "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=300",
      "X-Content-Type-Options": "nosniff",
      "Content-Type": "application/json; charset=utf-8"
    };

    if (event.httpMethod !== "GET") {
      return { statusCode: 405, headers: { ...headers, Allow: "GET" }, body: JSON.stringify({ error: "Method not allowed" }) };
    }
    if (!env.DATABASE_URL) {
      return { statusCode: 503, headers, body: JSON.stringify({ error: "Public reports are temporarily unavailable." }) };
    }

    try {
      const sql = getSql(env.DATABASE_URL);
      const reports = await sql`SELECT reference_code, category, title, public_summary, location_text, incident_date, public_approved_at
        FROM public.public_verified_reports ORDER BY public_approved_at DESC LIMIT 100`;
      return { statusCode: 200, headers, body: JSON.stringify({ reports }) };
    } catch (error) {
      logger.error("Public reports query failed:", error?.message || "unknown error");
      return { statusCode: 503, headers, body: JSON.stringify({ error: "Public reports are temporarily unavailable." }) };
    }
  };
}

exports.handler = createHandler();
exports.createHandler = createHandler;
