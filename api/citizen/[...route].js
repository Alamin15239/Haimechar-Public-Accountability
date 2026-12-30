"use strict";

const handlers = Object.freeze({
  "delete-report": require("../_lib/citizen-handlers/delete-report"),
  "forgot-password": require("../_lib/citizen-handlers/forgot-password"),
  login: require("../_lib/citizen-handlers/login"),
  logout: require("../_lib/citizen-handlers/logout"),
  notifications: require("../_lib/citizen-handlers/notifications"),
  register: require("../_lib/citizen-handlers/register"),
  reports: require("../_lib/citizen-handlers/reports"),
  "reset-password": require("../_lib/citizen-handlers/reset-password"),
  session: require("../_lib/citizen-handlers/session")
});

// Production regression 2026-12-30: plain Vercel functions do not populate
// req.query with catch-all path parameters (only the query string), so
// deriving the route from req.query.route made every /api/citizen/* request
// 404 in production while mocked tests passed. Derive the name from the URL
// pathname first; keep the query forms as fallbacks for other runtimes/tests.
function routeNameFromUrl(url) {
  if (typeof url !== "string" || !url) return null;
  let pathname;
  try {
    pathname = new URL(url, "http://localhost").pathname;
  } catch {
    return null;
  }
  const segments = pathname.split("/").filter(Boolean);
  if (segments[0] !== "api" || segments[1] !== "citizen") return null;
  const rest = segments.slice(2);
  if (rest.length !== 1) return "";
  try {
    return decodeURIComponent(rest[0]);
  } catch {
    return "";
  }
}

function routeNameFromQuery(query) {
  const route = query?.route ?? query?.["...route"];
  if (Array.isArray(route)) return route.length === 1 ? route[0] : "";
  return typeof route === "string" ? route : "";
}

module.exports = async function citizenApiRouter(req, res) {
  const fromUrl = routeNameFromUrl(req.url);
  const name = fromUrl === null ? routeNameFromQuery(req.query) : fromUrl;
  const handler = handlers[name];

  if (!handler) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.status(404).json({ error: "Not found" });
  }

  return handler(req, res);
};
