const { neon } = require("@neondatabase/serverless");

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "public, max-age=60, s-maxage=60, stale-while-revalidate=300");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }
  try {
    const sql = neon(process.env.DATABASE_URL);
    const reports = await sql`SELECT reference_code, category, title, public_summary, location_text, incident_date, public_approved_at, division, district, upazila_area
      FROM public.public_verified_reports ORDER BY public_approved_at DESC LIMIT 100`;
    return res.status(200).json({ reports });
  } catch (error) {
    console.error("Public reports query failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "Public reports are temporarily unavailable." });
  }
};
