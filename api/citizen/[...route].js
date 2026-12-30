"use strict";

const handlers = Object.freeze({
  "delete-report": require("../citizen-handlers/delete-report"),
  "forgot-password": require("../citizen-handlers/forgot-password"),
  login: require("../citizen-handlers/login"),
  logout: require("../citizen-handlers/logout"),
  notifications: require("../citizen-handlers/notifications"),
  register: require("../citizen-handlers/register"),
  reports: require("../citizen-handlers/reports"),
  "reset-password": require("../citizen-handlers/reset-password"),
  session: require("../citizen-handlers/session")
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
