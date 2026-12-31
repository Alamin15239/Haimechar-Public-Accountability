# Vendored libraries (pinned, MIT)

No CDN runtime dependency: these files are served same-origin so the
Content-Security-Policy stays `script-src 'self'` and the site works if a
CDN is down. Update deliberately: download the new tarball from npm,
replace the file + license, update version/hash below, run the full suite.

| Library | Version | File | Bytes | gzip | SHA-256 |
|---|---|---|---:|---:|---|
| three (Three.js) | 0.160.0 | three.module.min.js | 670681 | ~166748 | 3e690ac7d180b0aadf0891bea39eec643e29e2d3e75c99b18689518665f69ba6 |
| motion (Motion, vanilla) | 15.0.4 | motion.min.js | 208151 | ~71707 | 8a51db706889d6b293d85da4fe3542f96ca39f52970b11c57a48a8683938b6fa |

Why three 0.160.0 and not latest: newer three releases split the module
build across `three.module.js` + `three.core.js` (~2.17 MB raw / ~433 KB
gzip). 0.160.0 is the last single-file module build (671 KB / ~167 KB
gzip) and covers everything the hero scene uses. Revisit when a scene
needs newer features.

Licenses: `three.LICENSE`, `motion.LICENSE.md` (both MIT), copied from
the official npm tarballs (`three@0.160.0`, `motion@15.0.4`).

Loading: neither library is eager. `hero-three.js` dynamic-imports three
only after load/idle and only when guards pass (no reduced-motion, no
Save-Data, capable device, WebGL present). `motion-animations.js`
injects motion.min.js after idle; content is visible without it.
Admin intentionally does not load either library (SSO work tool; CSS-only
micro-transitions keep it light).
