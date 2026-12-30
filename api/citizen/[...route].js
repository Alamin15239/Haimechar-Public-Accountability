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

module.exports = async function citizenApiRouter(req, res) {
  const route = req.query?.route;
  const name = Array.isArray(route)
    ? (route.length === 1 ? route[0] : "")
    : (typeof route === "string" ? route : "");
  const handler = handlers[name];

  if (!handler) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.status(404).json({ error: "Not found" });
  }

  return handler(req, res);
};
