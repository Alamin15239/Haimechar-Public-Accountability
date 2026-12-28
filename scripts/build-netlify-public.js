const fs = require("node:fs/promises");
const path = require("node:path");

const PUBLIC_FILES = Object.freeze([
  "index.html",
  "404.html",
  "privacy.html",
  "styles.css",
  "script.js",
  "robots.txt",
  "sitemap.xml"
]);

const HEADERS = `/*
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Content-Security-Policy: default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; connect-src 'self'
  Strict-Transport-Security: max-age=31536000; includeSubDomains; preload
`;

async function buildPublicSite(root = process.cwd()) {
  const output = path.join(root, "dist", "netlify-public");
  await fs.rm(output, { recursive: true, force: true });
  await fs.mkdir(output, { recursive: true });

  for (const relativePath of PUBLIC_FILES) {
    const source = path.join(root, relativePath);
    const stat = await fs.stat(source);
    if (!stat.isFile()) throw new Error(`Public asset is not a regular file: ${relativePath}`);
    await fs.copyFile(source, path.join(output, relativePath));
  }

  await fs.writeFile(path.join(output, "_headers"), HEADERS, { flag: "wx" });
  return { output, files: [...PUBLIC_FILES, "_headers"] };
}

if (require.main === module) {
  buildPublicSite().then(({ output, files }) => {
    process.stdout.write(`Built isolated public site at ${output} (${files.length} files)\\n`);
  }).catch((error) => {
    process.stderr.write(`Public Netlify build failed: ${error.message}\\n`);
    process.exitCode = 1;
  });
}

module.exports = { PUBLIC_FILES, buildPublicSite };
