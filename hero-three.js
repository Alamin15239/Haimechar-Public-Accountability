/* Decorative Three.js hero: abstract Meghna river-delta ribbons.
   Lazy + guarded: the CSS art card underneath is the permanent fallback.
   Nothing here is content; the canvas is aria-hidden and pointer-events none. */
(function () {
  "use strict";
  var card = document.querySelector(".hero-art .art-card");
  if (!card) return;

  function guardsPass() {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
    if (window.matchMedia("(forced-colors: active)").matches) return false;
    var conn = navigator.connection;
    if (conn && conn.saveData) return false;
    if (conn && /(^|-)2g$/.test(conn.effectiveType || "")) return false;
    if (typeof navigator.deviceMemory === "number" && navigator.deviceMemory < 2) return false;
    if (typeof navigator.hardwareConcurrency === "number" && navigator.hardwareConcurrency < 2) return false;
    try {
      var probe = document.createElement("canvas");
      if (!(probe.getContext("webgl2") || probe.getContext("webgl"))) return false;
    } catch (e) { return false; }
    return true;
  }
  if (!guardsPass()) return;

  function start() {
    import("/assets/vendor/three.module.min.js").then(init).catch(function () { /* CSS art stays */ });
  }
  if ("requestIdleCallback" in window) requestIdleCallback(start, { timeout: 2500 });
  else window.addEventListener("load", function () { setTimeout(start, 350); });

  function init(THREE) {
    var renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
    } catch (e) { return; }
    var small = Math.min(window.innerWidth, window.innerHeight) < 700;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small ? 1 : 1.5));
    var canvas = renderer.domElement;
    canvas.className = "hero-canvas";
    canvas.setAttribute("aria-hidden", "true");
    card.insertBefore(canvas, card.firstChild);

    var scene = new THREE.Scene();
    var camera = new THREE.PerspectiveCamera(42, 1, 0.1, 60);
    camera.position.set(0, 2.6, 9.5);
    camera.lookAt(0, 0, 0);
    var group = new THREE.Group();
    scene.add(group);

    /* Layered flowing ribbons: sine-displaced plane strips, delta channels. */
    var palette = [0x2e8f7a, 0x3c9c8a, 0x57b79b, 0x1f6f5c, 0x77c5ad];
    var ribbons = [];
    for (var r = 0; r < 5; r++) {
      var geo = new THREE.PlaneGeometry(11, 0.85, 90, 1);
      var mat = new THREE.MeshBasicMaterial({
        color: palette[r], transparent: true, opacity: 0.34 + r * 0.1,
        side: THREE.DoubleSide, depthWrite: false
      });
      var mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2.35;
      mesh.position.set(0, -0.9 + r * 0.42, -1.6 + r * 0.85);
      mesh.userData = { base: geo.attributes.position.array.slice(), phase: r * 1.35, amp: 0.16 + r * 0.035 };
      group.add(mesh);
      ribbons.push(mesh);
    }
    /* Amber sediment points drifting above the channels. */
    var count = small ? 140 : 260;
    var pos = new Float32Array(count * 3);
    for (var i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 10;
      pos[i * 3 + 1] = Math.random() * 2.6 - 0.6;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 4;
    }
    var pgeo = new THREE.BufferGeometry();
    pgeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    var points = new THREE.Points(pgeo, new THREE.PointsMaterial({
      color: 0xe8a34c, size: 0.055, transparent: true, opacity: 0.85, depthWrite: false
    }));
    group.add(points);
    group.rotation.z = -0.06;

    var targetX = 0, targetY = 0, curX = 0, curY = 0;
    function onPointer(e) {
      var x = (e.touches ? e.touches[0].clientX : e.clientX) / window.innerWidth - 0.5;
      var y = (e.touches ? e.touches[0].clientY : e.clientY) / window.innerHeight - 0.5;
      targetX = x * 0.55; targetY = -y * 0.3;
    }
    window.addEventListener("pointermove", onPointer, { passive: true });

    function resize() {
      var w = card.clientWidth, h = card.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    resize();
    if ("ResizeObserver" in window) new ResizeObserver(resize).observe(card);
    else window.addEventListener("resize", resize);

    var running = true, visible = true, raf = 0, t0 = performance.now();
    function frame(now) {
      if (!running) return;
      raf = requestAnimationFrame(frame);
      if (!visible || document.hidden) return;
      var t = (now - t0) / 1000;
      for (var k = 0; k < ribbons.length; k++) {
        var m = ribbons[k], attr = m.geometry.attributes.position, base = m.userData.base;
        for (var v = 0; v < attr.count; v++) {
          var bx = base[v * 3];
          attr.array[v * 3 + 2] = Math.sin(bx * 0.85 + t * 0.9 + m.userData.phase) * m.userData.amp
            + Math.sin(bx * 0.32 - t * 0.45 + m.userData.phase) * m.userData.amp * 0.7;
        }
        attr.needsUpdate = true;
      }
      points.rotation.y = t * 0.03;
      points.position.y = Math.sin(t * 0.5) * 0.12;
      curX += (targetX - curX) * 0.04;
      curY += (targetY - curY) * 0.04;
      group.rotation.y = curX;
      group.rotation.x = curY;
      renderer.render(scene, camera);
    }
    raf = requestAnimationFrame(frame);
    requestAnimationFrame(function () { canvas.classList.add("is-live"); });

    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (entries) { visible = entries[0].isIntersecting; }).observe(card);
    }
    document.addEventListener("visibilitychange", function () { /* frame() skips while hidden */ });
    window.addEventListener("pagehide", function () {
      running = false;
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", onPointer);
      scene.traverse(function (o) {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
      });
      renderer.dispose();
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    }, { once: true });
  }
})();
