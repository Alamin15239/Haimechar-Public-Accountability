"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { buildPublicSite } = require("./build-netlify-public");
const { buildAdmin } = require("../admin/scripts/build-netlify-admin");

const SITE_IDS = Object.freeze({
  public: "6359cc68-462d-49b8-86f7-70b5242aad1a",
  admin: "a863fe9e-256b-47c7-bdbd-1d6a91025999"
});

const ADMIN_HEADERS = `/*
  X-Content-Type-Options: nosniff
  X-Robots-Tag: noindex, nofollow, noarchive, nosnippet
  X-Frame-Options: DENY
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Content-Security-Policy: default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-src 'none'
  Strict-Transport-Security: max-age=31536000; includeSubDomains; preload
  Cache-Control: no-store
`;

async function copyFunctionSet(source, destination) {
  await fs.mkdir(destination, { recursive: true });
  await fs.cp(source, destination, { recursive: true, errorOnExist: true });
}

async function buildNetlifySite({ root = process.cwd(), siteId = process.env.SITE_ID } = {}) {
  const kind = siteId === SITE_IDS.public ? "public" : siteId === SITE_IDS.admin ? "admin" : null;
  if (!kind) throw new Error("Unrecognized Netlify SITE_ID; refusing to publish an unclassified site.");

  const publish = path.join(root, "dist", "netlify-site");
  const functions = path.join(root, "dist", "netlify-functions");
  await fs.rm(path.join(root, "dist"), { recursive: true, force: true });
  await fs.mkdir(publish, { recursive: true });

  if (kind === "public") {
    const built = await buildPublicSite(root);
    await fs.cp(built.output, publish, { recursive: true });
    await copyFunctionSet(path.join(root, "netlify", "functions"), functions);
  } else {
    const built = await buildAdmin(path.join(root, "admin"));
    await fs.cp(built.output, publish, { recursive: true });
    await fs.writeFile(path.join(publish, "_headers"), ADMIN_HEADERS, { flag: "wx" });
    await copyFunctionSet(path.join(root, "admin", "netlify", "functions"), functions);
  }

  const publishedFiles = await fs.readdir(publish);
  const functionFiles = await fs.readdir(functions);
  if (kind === "public" && (publishedFiles.includes("admin") || functionFiles.some((name) => name.startsWith("auth-")))) {
    throw new Error("Public build contains private admin material; refusing to publish.");
  }
  if (kind === "admin" && (publishedFiles.includes("api") || functionFiles.includes("public-reports.js"))) {
    throw new Error("Admin build contains public app material; refusing to publish.");
  }
  return { kind, publish, functions, publishedFiles, functionFiles };
}

if (require.main === module) {
  buildNetlifySite().then((result) => {
    process.stdout.write(`Built isolated Netlify ${result.kind} site: ${result.publishedFiles.length} static files, ${result.functionFiles.length} function entries.\\n`);
  }).catch((error) => {
    process.stderr.write(`Netlify site build failed: ${error.message}\\n`);
    process.exitCode = 1;
  });
}

module.exports = { SITE_IDS, buildNetlifySite };
