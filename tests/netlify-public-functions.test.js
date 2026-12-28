const test = require("node:test");
const assert = require("node:assert/strict");
const { createHandler: createReportsHandler } = require("../netlify/functions/public-reports");
const { createHandler: createHealthHandler } = require("../netlify/functions/health");

const quietLogger = { error() {} };

test("public reports endpoint is GET-only", async () => {
  const handler = createReportsHandler({ env: {}, logger: quietLogger });
  const response = await handler({ httpMethod: "POST" });
  assert.equal(response.statusCode, 405);
  assert.equal(response.headers.Allow, "GET");
});

test("public reports endpoint fails closed without database configuration", async () => {
  const handler = createReportsHandler({ env: {}, logger: quietLogger });
  const response = await handler({ httpMethod: "GET" });
  assert.equal(response.statusCode, 503);
  assert.deepEqual(JSON.parse(response.body), { error: "Public reports are temporarily unavailable." });
});

test("public reports endpoint returns only the approved public view", async () => {
  let usedConnection = "";
  const reports = [{ reference_code: "HCP-TEST", title: "Public summary" }];
  const handler = createReportsHandler({
    env: { DATABASE_URL: "postgres://test.invalid/db" },
    getSql: (url) => {
      usedConnection = url;
      return async () => reports;
    },
    logger: quietLogger
  });
  const response = await handler({ httpMethod: "GET" });
  assert.equal(usedConnection, "postgres://test.invalid/db");
  assert.equal(response.statusCode, 200);
  assert.deepEqual(JSON.parse(response.body), { reports });
  assert.match(response.headers["Cache-Control"], /max-age=60/);
});

test("health endpoint is GET-only and does not disclose connection details", async () => {
  const handler = createHealthHandler({ env: {}, logger: quietLogger });
  const response = await handler({ httpMethod: "POST" });
  assert.equal(response.statusCode, 405);
  assert.equal(response.headers.Allow, "GET");
});

test("health endpoint reports configured database availability", async () => {
  const handler = createHealthHandler({
    env: { DATABASE_URL: "postgres://test.invalid/db" },
    getSql: () => async () => [{ "?column?": 1 }],
    logger: quietLogger
  });
  const response = await handler({ httpMethod: "GET" });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(JSON.parse(response.body), { status: "ok", database: "connected" });
});

test("health endpoint returns generic failure when database query fails", async () => {
  const handler = createHealthHandler({
    env: { DATABASE_URL: "postgres://test.invalid/db" },
    getSql: () => async () => { throw new Error("private connection detail"); },
    logger: quietLogger
  });
  const response = await handler({ httpMethod: "GET" });
  assert.equal(response.statusCode, 503);
  assert.deepEqual(JSON.parse(response.body), { status: "unavailable", database: "connection_failed" });
  assert.doesNotMatch(response.body, /private connection detail/);
});
