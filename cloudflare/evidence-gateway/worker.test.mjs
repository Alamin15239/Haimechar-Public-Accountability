import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.mjs";

const SECRET = "worker-test-secret-with-more-than-32-characters";
const ID = "6d9a8f7e-6b5c-4d3e-8f2a-1b0c9d8e7f6a";
const encoder = new TextEncoder();

class MemoryBucket {
  constructor() { this.items = new Map(); }
  async put(key, value, options = {}) {
    const bytes = new Uint8Array(await new Response(value).arrayBuffer());
    this.items.set(key, {
      bytes,
      size: bytes.byteLength,
      httpMetadata: options.httpMetadata || {},
      customMetadata: options.customMetadata || {}
    });
    return { key, size: bytes.byteLength };
  }
  async get(key) {
    const item = this.items.get(key);
    if (!item) return null;
    return {
      body: new Response(item.bytes).body,
      size: item.size,
      httpMetadata: item.httpMetadata,
      customMetadata: item.customMetadata
    };
  }
  async head(key) {
    const item = this.items.get(key);
    if (!item) return null;
    return {
      size: item.size,
      httpMetadata: item.httpMetadata,
      customMetadata: item.customMetadata
    };
  }
  async delete(key) { this.items.delete(key); }
}

function env(bucket = new MemoryBucket()) {
  return { EVIDENCE_BUCKET: bucket, UPLOAD_GATEWAY_SECRET: SECRET };
}

function request(path, method, body, secret = SECRET) {
  return new Request("https://gateway.test" + path, {
    method,
    headers: {
      Authorization: "Bearer " + secret,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
}

test("gateway rejects requests without the shared secret", async () => {
  const response = await worker.fetch(request("/promote", "POST", { objectKey: "quarantine/" + ID }, "wrong-secret"), env());
  assert.equal(response.status, 401);
});

test("promotion copies only quarantined evidence into the clean namespace", async () => {
  const bucket = new MemoryBucket();
  const sourceKey = "quarantine/" + ID;
  await bucket.put(sourceKey, encoder.encode("private evidence"), {
    httpMetadata: { contentType: "application/pdf" },
    customMetadata: { scanStatus: "pending" }
  });
  const response = await worker.fetch(request("/promote", "POST", { objectKey: sourceKey }), env(bucket));
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.objectKey, "evidence/" + ID);
  assert.equal(bucket.items.has(sourceKey), true);
  assert.equal(bucket.items.get("evidence/" + ID).customMetadata.scanStatus, "clean");
});

test("download is restricted to promoted clean evidence", async () => {
  const bucket = new MemoryBucket();
  const cleanKey = "evidence/" + ID;
  const pendingKey = "evidence/11111111-2222-4333-8444-555555555555";
  await bucket.put(cleanKey, encoder.encode("clean evidence"), {
    httpMetadata: { contentType: "application/pdf" },
    customMetadata: { scanStatus: "clean" }
  });
  await bucket.put(pendingKey, encoder.encode("pending evidence"), {
    httpMetadata: { contentType: "application/pdf" },
    customMetadata: { scanStatus: "pending" }
  });

  const clean = await worker.fetch(request("/download", "POST", { objectKey: cleanKey }), env(bucket));
  assert.equal(clean.status, 200);
  assert.equal(clean.headers.get("Content-Type"), "application/pdf");
  assert.equal(await clean.text(), "clean evidence");

  const pending = await worker.fetch(request("/download", "POST", { objectKey: pendingKey }), env(bucket));
  assert.equal(pending.status, 404);
});

test("download rejects quarantine keys and promotion rejects evidence keys", async () => {
  const bucket = new MemoryBucket();
  const download = await worker.fetch(request("/download", "POST", { objectKey: "quarantine/" + ID }), env(bucket));
  const promote = await worker.fetch(request("/promote", "POST", { objectKey: "evidence/" + ID }), env(bucket));
  assert.equal(download.status, 400);
  assert.equal(promote.status, 400);
});

test("delete only removes quarantined objects and terminal clean or rejected evidence", async () => {
  const bucket = new MemoryBucket();
  const cleanKey = "evidence/" + ID;
  const pendingKey = "evidence/11111111-2222-4333-8444-555555555555";
  await bucket.put(cleanKey, encoder.encode("clean"), { customMetadata: { scanStatus: "clean" } });
  await bucket.put(pendingKey, encoder.encode("pending"), { customMetadata: { scanStatus: "pending" } });

  const bad = await worker.fetch(request("/delete", "DELETE", { objectKey: pendingKey }), env(bucket));
  assert.equal(bad.status, 409);
  assert.equal(bucket.items.has(pendingKey), true);

  const clean = await worker.fetch(request("/delete", "DELETE", { objectKey: cleanKey }), env(bucket));
  assert.equal(clean.status, 200);
  assert.equal(bucket.items.has(cleanKey), false);

  const invalid = await worker.fetch(request("/delete", "DELETE", { objectKey: "evidence/../../secret" }), env(bucket));
  assert.equal(invalid.status, 400);
});

test("deleting a missing object is safe to retry", async () => {
  const bucket = new MemoryBucket();
  const response = await worker.fetch(request("/delete", "DELETE", { objectKey: "quarantine/" + ID }), env(bucket));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).alreadyDeleted, true);
});

test("promotion refuses rejected or otherwise non-pending objects", async () => {
  const bucket = new MemoryBucket();
  const sourceKey = "quarantine/" + ID;
  await bucket.put(sourceKey, encoder.encode("rejected evidence"), {
    httpMetadata: { contentType: "application/pdf" },
    customMetadata: { scanStatus: "rejected" }
  });
  const response = await worker.fetch(request("/promote", "POST", { objectKey: sourceKey }), env(bucket));
  assert.equal(response.status, 409);
  assert.equal(bucket.items.has("evidence/" + ID), false);
});

test("rescan reads only pending quarantine objects behind the gateway secret", async () => {
  const bucket = new MemoryBucket();
  const key = "quarantine/" + ID;
  const bytes = encoder.encode("%PDF-private-rescan");
  await bucket.put(key, bytes, {
    httpMetadata: { contentType: "application/pdf" },
    customMetadata: { scanStatus: "pending" }
  });
  const response = await worker.fetch(request("/read-quarantine", "POST", { objectKey: key }), env(bucket));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-Evidence-Size"), String(bytes.length));
  assert.equal(response.headers.get("X-Evidence-Content-Type"), "application/pdf");
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
});

test("rescan refuses rejected quarantine objects and invalid namespaces", async () => {
  const bucket = new MemoryBucket();
  const key = "quarantine/" + ID;
  await bucket.put(key, encoder.encode("rejected"), {
    httpMetadata: { contentType: "application/pdf" },
    customMetadata: { scanStatus: "rejected" }
  });
  const rejected = await worker.fetch(request("/read-quarantine", "POST", { objectKey: key }), env(bucket));
  const invalid = await worker.fetch(request("/read-quarantine", "POST", { objectKey: "evidence/" + ID }), env(bucket));
  assert.equal(rejected.status, 409);
  assert.equal(invalid.status, 400);
});

test("rescan can recover a clean object after promotion succeeded but DB reconciliation failed", async () => {
  const bucket = new MemoryBucket();
  const key = "evidence/" + ID;
  const bytes = encoder.encode("%PDF-recover-clean");
  await bucket.put(key, bytes, {
    httpMetadata: { contentType: "application/pdf" },
    customMetadata: { scanStatus: "clean" }
  });
  const response = await worker.fetch(request("/read-quarantine", "POST", {
    objectKey: "quarantine/" + ID
  }), env(bucket));
  assert.equal(response.status, 200);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
});


test("promotion retry confirms an already-promoted clean object when quarantine is absent", async () => {
  const bucket = new MemoryBucket();
  const cleanKey = "evidence/" + ID;
  const bytes = encoder.encode("%PDF-recovered-clean");
  await bucket.put(cleanKey, bytes, {
    httpMetadata: { contentType: "application/pdf" },
    customMetadata: { scanStatus: "clean" }
  });

  const response = await worker.fetch(request("/promote", "POST", {
    objectKey: "quarantine/" + ID
  }), env(bucket));
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.ok, true);
  assert.equal(result.objectKey, cleanKey);
  assert.equal(result.sizeBytes, bytes.length);
  assert.equal(result.contentType, "application/pdf");
  assert.equal(result.alreadyPromoted, true);
  assert.equal(bucket.items.has("quarantine/" + ID), false);
});


test("rejected promoted evidence can be purged but pending promoted evidence remains protected", async () => {
  const bucket = new MemoryBucket();
  const rejectedKey = "evidence/" + ID;
  const pendingKey = "evidence/11111111-2222-4333-8444-555555555555";
  await bucket.put(rejectedKey, encoder.encode("rejected"), {
    customMetadata: { scanStatus: "rejected" }
  });
  await bucket.put(pendingKey, encoder.encode("pending"), {
    customMetadata: { scanStatus: "pending" }
  });

  const rejected = await worker.fetch(request("/delete", "DELETE", {
    objectKey: rejectedKey
  }), env(bucket));
  assert.equal(rejected.status, 200);
  assert.equal(bucket.items.has(rejectedKey), false);

  const pending = await worker.fetch(request("/delete", "DELETE", {
    objectKey: pendingKey
  }), env(bucket));
  assert.equal(pending.status, 409);
  assert.equal(bucket.items.has(pendingKey), true);
});
