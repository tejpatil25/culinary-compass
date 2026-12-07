/* Photos in the ingredient bar: the + button with Camera and Gallery, an in-app camera that
 * takes one or more photos, and a chip for each photo while its ingredients are read.
 * Photos stay in memory for this visit only. Each one is sent to the site's /api/ai
 * endpoint to be read, and the names go through the same cleaning as typed ingredients. */
(function () {
  "use strict";
  const CC = window.CC;
  const { h, icon, listText } = CC.util;

  const MAX_PHOTOS = 8;      // photos in the bar at one time
  const PARALLEL = 2;        // photos read at the same time
  const SHOT_MAX_SIDE = 1600;

  const photos = [];         // { id, blob, url, status: queued|reading|done|error, found, extra, message }
  let seq = 0;
  const onScreen = new Set();  // photo chips already shown don't replay their pop-in animation
  let reading = 0;
  let batch = null;          // the photos added since the bar was last idle, for one summary message
  let waiters = [];
  let view = null;           // { pantry, slot, button } of the Find screen on show
  let dataset = null;        // the loaded recipe data, for the ingredient normaliser

  const plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");
  const busy = () => photos.some((p) => p.status === "queued" || p.status === "reading" || p.status === "waiting");
  const whenIdle = () => (busy() ? new Promise((resolve) => waiters.push(resolve)) : Promise.resolve());
  const mounted = () => Boolean(view && document.contains(view.slot));
  function setNote(msg, warn) { if (mounted()) view.pantry.setNote(msg, warn); }

  // ---------- photo chips in the bar ----------

  function chipFor(p, n) {
    const label = p.status === "done" ? (p.found.length ? p.found.length + " found" : "None found")
      : p.status === "error" ? "Couldn't read" : "Reading…";
    let title = "";
    if (p.status === "done") {
      title = p.found.length ? "Found " + listText(p.found) + "." : "No ingredients spotted in this photo.";
      if (p.extra.length) title += " Also spotted " + listText(p.extra) + ", which our recipes don't use yet.";
    } else if (p.status === "error") title = p.message;
    const img = h("img", { src: p.url, alt: "", draggable: "false" });
    img.addEventListener("error", () => { img.replaceWith(icon("image", "thumb-fallback")); });
    const chip = h("span", { class: "photo-chip " + p.status, title, "data-photo": String(p.id) },
      h("span", { class: "thumb" }, img,
        p.status === "reading" || p.status === "queued" || p.status === "waiting" ? h("span", { class: "spin", "aria-hidden": "true" }) : null,
        p.status === "done" || p.status === "error" ? h("span", { class: "badge", "aria-hidden": "true" }, p.status === "error" ? "!" : String(p.found.length)) : null),
      h("span", { class: "pc-label" }, h("span", { class: "sr-only" }, "Photo " + (n + 1) + ": "), label));
    if (onScreen.has(p.id)) chip.style.animation = "none";
    if (p.status === "error") {
      chip.append(h("button", {
        type: "button", class: "retry", "aria-label": "Try photo " + (n + 1) + " again", title: "Try again",
        onclick: () => retry(p.id),
      }, icon("reset")));
    }
    chip.append(h("button", {
      type: "button", class: "x", "aria-label": "Remove photo " + (n + 1),
      onclick: () => remove(p.id),
    }, icon("x")));
    return chip;
  }

  function renderTray() {
    if (!mounted()) return;
    view.slot.replaceChildren(...photos.map(chipFor));
    onScreen.clear();
    photos.forEach((p) => onScreen.add(p.id));
  }

  // ---------- reading photos ----------

  function addBlobs(blobs) {
    const list = Array.from(blobs || []).filter(Boolean);
    if (!list.length) return;
    const room = MAX_PHOTOS - photos.length;
    if (room <= 0) { setNote("You already have " + MAX_PHOTOS + " photos here. Remove one to add more.", true); return; }
    const take = list.slice(0, room);
    if (!busy()) batch = { ids: new Set(), added: [], skipped: 0 };
    batch.skipped += list.length - take.length;
    take.forEach((blob) => {
      const p = { id: ++seq, blob, url: URL.createObjectURL(blob), status: "queued", found: [], extra: [], message: "" };
      photos.push(p);
      batch.ids.add(p.id);
    });
    setNote("Reading " + (take.length === 1 ? "your photo" : "your " + take.length + " photos") + "…");
    renderTray();
    pump();
  }

  function pump() {
    while (reading < PARALLEL) {
      const p = photos.find((x) => x.status === "queued");
      if (!p) break;
      reading++;
      p.status = "reading";
      CC.ai.scanPhoto(p.blob)
        .then((names) => { if (photos.includes(p)) apply(p, names); })
        .catch((e) => {
          if (!photos.includes(p)) return;
          const kind = e && e.kind;
          if (!p.retried && (kind === "busy" || kind === "timeout" || kind === "server")) {
            // One quiet retry for a passing hiccup; the chip keeps showing "Reading…".
            p.retried = true;
            p.status = "waiting";
            window.setTimeout(() => {
              if (photos.includes(p) && p.status === "waiting") { p.status = "queued"; pump(); }
            }, kind === "busy" ? 4000 : 2000);
            return;
          }
          p.status = "error";
          p.message = (e && e.message) || "This photo couldn't be read. Try again or take a clearer one.";
        })
        .finally(() => { reading--; renderTray(); pump(); settle(); });
    }
    renderTray();
  }

  function apply(p, names) {
    const db = dataset;
    const found = [], extra = [];
    names.forEach((raw) => {
      const res = db.index.normalizer.normalize(raw);
      if (res.canonical) { if (!found.includes(res.canonical)) found.push(res.canonical); }
      else if (!extra.includes(raw)) extra.push(raw);
    });
    p.found = found; p.extra = extra; p.status = "done";
    const added = [];
    CC.store.update((s) => {
      found.forEach((c) => {
        if (s.pantry.some((x) => x.canonical === c)) return;
        s.pantry.push({ text: c, canonical: c, kind: "photo", expiring: false, photo: true });
        added.push(c);
      });
    });
    if (batch) batch.added.push(...added);
    if (added.length && mounted()) view.pantry.renderChips();
  }

  /** One message for the whole batch, once every photo in it has been read. */
  function settle() {
    if (busy()) return;
    const b = batch; batch = null;
    const done = waiters; waiters = [];
    done.forEach((fn) => fn());
    if (!b) return;
    const mine = photos.filter((p) => b.ids.has(p.id));
    if (!mine.length) return;
    const failed = mine.filter((p) => p.status === "error");
    const seen = Array.from(new Set(mine.flatMap((p) => p.found)));
    const n = mine.length;
    let msg, warn = false;
    if (failed.length === n) { msg = failed[0].message; warn = true; }
    else if (b.added.length) msg = "From " + (n === 1 ? "your photo" : "your " + n + " photos") + ": added " + listText(b.added, 6) + ". Remove anything that's wrong.";
    else if (seen.length) msg = "Your photos show " + listText(seen, 6) + ", already on your list.";
    else { msg = "We couldn't spot any ingredients. Try a closer, brighter photo or type them in."; warn = true; }
    if (failed.length && failed.length < n) msg += " " + plural(failed.length, "photo") + " couldn't be read; tap its retry button.";
    if (b.skipped) msg += " Only " + MAX_PHOTOS + " photos fit at one time, so " + plural(b.skipped, "photo") + " " + (b.skipped === 1 ? "was" : "were") + " left out.";
    setNote(msg, warn);
  }

  function retry(id) {
    const p = photos.find((x) => x.id === id);
    if (!p || p.status !== "error") return;
    if (!busy()) batch = { ids: new Set(), added: [], skipped: 0 };
    batch.ids.add(p.id);
    p.status = "queued"; p.message = ""; p.retried = false;
    setNote("Trying that photo again…");
    pump();
    focusChip(id);
  }

  function remove(id) {
    const i = photos.findIndex((x) => x.id === id);
    if (i < 0) return;
    const [p] = photos.splice(i, 1);
    URL.revokeObjectURL(p.url);
    if (batch) batch.ids.delete(p.id);
    const stillSeen = new Set(photos.flatMap((x) => x.found));
    const gone = [];
    CC.store.update((s) => {
      s.pantry = s.pantry.filter((it) => {
        if (it.photo && p.found.includes(it.canonical) && !stillSeen.has(it.canonical)) { gone.push(it.canonical); return false; }
        return true;
      });
    });
    renderTray();
    if (mounted()) {
      view.pantry.renderChips();
      const next = photos[Math.min(i, photos.length - 1)];
      if (next) focusChip(next.id); else view.pantry.input.focus();
    }
    setNote(gone.length ? "Removed the photo and " + listText(gone, 6) + ", which only that photo showed." : "Removed the photo.");
    settle();
  }

  function focusChip(id) {
    if (!mounted()) return;
    const el = view.slot.querySelector('[data-photo="' + id + '"] .x');
    if (el) el.focus();
  }

  function clear() {
    photos.splice(0).forEach((p) => URL.revokeObjectURL(p.url));
    batch = null;
    renderTray();
    settle();
  }

  // ---------- camera ----------

  let closeCamera = null;

  function openCamera(opts) {
    if (closeCamera) closeCamera();
    const room = opts.room;
    let stream = null, devices = [], devIndex = 0, closed = false;
    const shots = [];

    const video = h("video", { class: "cam-video", "aria-label": "Camera preview" });
    video.muted = true; video.autoplay = true; video.playsInline = true;
    video.setAttribute("playsinline", ""); video.setAttribute("muted", "");
    const flash = h("div", { class: "cam-flash", "aria-hidden": "true" });
    const status = h("div", { class: "cam-status", role: "status" });
    const strip = h("div", { class: "cam-strip" });
    const shutter = h("button", { type: "button", class: "cam-shutter", "aria-label": "Take photo", disabled: true, onclick: take });
    const galleryBtn = h("button", {
      type: "button", class: "cam-round", "aria-label": "Choose from gallery instead", title: "Gallery",
      onclick: () => { close(); opts.onGallery(); },
    }, icon("image"));
    const done = h("button", { type: "button", class: "btn primary cam-done", disabled: true, onclick: finish });
    const switchBtn = h("button", { type: "button", class: "cam-round", hidden: true, "aria-label": "Switch camera", title: "Switch camera", onclick: switchCam }, icon("flip"));
    const closeBtn = h("button", { type: "button", class: "cam-round", "aria-label": "Close camera", title: "Close", onclick: () => close() }, icon("x"));
    const overlay = h("div", { class: "camera", role: "dialog", "aria-modal": "true", "aria-labelledby": "cam-title" },
      h("div", { class: "cam-top" }, closeBtn, h("h2", { id: "cam-title", class: "cam-title" }, "Take photos"), switchBtn),
      h("div", { class: "cam-stage" }, video, flash, status),
      strip,
      h("div", { class: "cam-controls" }, h("div", { class: "cam-left" }, galleryBtn), shutter, h("div", { class: "cam-right" }, done)));

    function renderStrip() {
      strip.replaceChildren();
      if (!shots.length) strip.append(h("p", { class: "cam-hint" }, "Take one or more photos of your fridge, shelves or counter."));
      shots.forEach((s, n) => strip.append(h("button", {
        type: "button", class: "cam-shot", "aria-label": "Remove photo " + (n + 1), title: "Remove",
        onclick: () => {
          shots.splice(n, 1); URL.revokeObjectURL(s.url); renderStrip();
          CC.util.announce("Photo " + (n + 1) + " removed.");
          (strip.querySelector(".cam-shot") || shutter).focus();
        },
      }, h("img", { src: s.url, alt: "" }), h("span", { class: "cam-x", "aria-hidden": "true" }, icon("x")))));
      if (shots.length >= room) strip.append(h("p", { class: "cam-hint" }, room === MAX_PHOTOS ? "That's " + MAX_PHOTOS + " photos, the most at one time." : "That's all the photos that fit for now."));
      const n = shots.length;
      done.disabled = !n;
      done.textContent = n ? "Done (" + n + ")" : "Done";
      done.setAttribute("aria-label", n ? "Use " + plural(n, "photo") : "Done");
      shutter.disabled = !stream || n >= room;
    }

    function showStatus(msg, actions) {
      status.hidden = false;
      status.replaceChildren(h("p", {}, msg));
      if (actions && actions.length) status.append(h("div", { class: "cam-actions" }, actions));
    }
    function showError(msg, canRetry) {
      stopStream();
      shutter.disabled = true;
      showStatus(msg, [
        canRetry ? h("button", { type: "button", class: "btn", onclick: () => start() }, icon("reset"), "Try again") : null,
        h("button", { type: "button", class: "btn primary", onclick: () => { close(); opts.onGallery(); } }, icon("image"), "Choose from gallery"),
      ].filter(Boolean));
      const first = status.querySelector("button");
      if (first) first.focus();
    }

    function stopStream() {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      stream = null;
      video.srcObject = null;
    }

    async function start(deviceId) {
      stopStream();
      shutter.disabled = true;
      showStatus("Allow camera access when your browser asks.");
      const size = { width: { ideal: 1920 }, height: { ideal: 1080 } };
      const video0 = deviceId ? Object.assign({ deviceId: { exact: deviceId } }, size) : Object.assign({ facingMode: { ideal: "environment" } }, size);
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: video0 });
        if (closed) { s.getTracks().forEach((t) => t.stop()); return; }
        stream = s;
        video.srcObject = s;
        try { await video.play(); } catch (e) { /* autoplay of a muted stream normally succeeds */ }
        status.hidden = true;
        const track = s.getVideoTracks()[0];
        if (track) track.addEventListener("ended", () => { if (!closed && stream === s) showError("The camera stopped. Try again, or choose photos from your gallery.", true); });
        if (!devices.length && navigator.mediaDevices.enumerateDevices) {
          devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput" && d.deviceId);
          const current = track && track.getSettings ? track.getSettings().deviceId : "";
          devIndex = Math.max(0, devices.findIndex((d) => d.deviceId === current));
          switchBtn.hidden = devices.length < 2;
        }
        renderStrip();
        shutter.focus();
      } catch (e) {
        if (closed) return;
        const name = e && e.name;
        if (name === "NotAllowedError" || name === "SecurityError") {
          showError("Camera access is blocked. Allow it in your browser's site settings and try again, or choose photos from your gallery.", true);
        } else if (name === "NotFoundError" || name === "OverconstrainedError") {
          showError("No camera was found on this device. You can choose photos from your gallery instead.", false);
        } else if (name === "NotReadableError" || name === "AbortError") {
          showError("The camera is being used by another app. Close it and try again, or choose photos from your gallery.", true);
        } else {
          showError("The camera couldn't start. Try again, or choose photos from your gallery.", true);
        }
      }
    }

    function switchCam() {
      if (devices.length < 2) return;
      devIndex = (devIndex + 1) % devices.length;
      start(devices[devIndex].deviceId);
    }

    function take() {
      if (!stream || shots.length >= room || video.readyState < 2 || !video.videoWidth) return;
      const scale = Math.min(1, SHOT_MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
      flash.classList.remove("on"); void flash.offsetWidth; flash.classList.add("on");
      canvas.toBlob((blob) => {
        if (!blob || closed) return;
        shots.push({ blob, url: URL.createObjectURL(blob) });
        renderStrip();
        CC.util.announce("Photo " + shots.length + " taken.");
        if (shots.length >= room) done.focus();
      }, "image/jpeg", 0.88);
    }

    function finish() {
      if (!shots.length) return;
      const blobs = shots.map((s) => s.blob);
      close();
      opts.onDone(blobs);
    }

    function onKey(e) {
      if (e.key === "Escape") { e.preventDefault(); close(); return; }
      if (e.key !== "Tab") return;
      const f = Array.from(overlay.querySelectorAll("button:not([disabled])")).filter((b) => !b.closest("[hidden]"));
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
    function onVisible() {
      if (document.visibilityState === "visible" && !closed && stream && stream.getVideoTracks().every((t) => t.readyState === "ended")) {
        start(devices[devIndex] && devices[devIndex].deviceId);
      }
    }

    function close() {
      if (closed) return;
      closed = true;
      closeCamera = null;
      stopStream();
      shots.forEach((s) => URL.revokeObjectURL(s.url));
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onVisible);
      overlay.remove();
      const shell = document.querySelector(".shell");
      if (shell) shell.inert = false;
      if (opts.returnFocus && document.contains(opts.returnFocus)) opts.returnFocus.focus();
    }

    document.body.append(overlay);
    const shell = document.querySelector(".shell");
    if (shell) shell.inert = true;
    document.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onVisible);
    renderStrip();
    closeBtn.focus();
    closeCamera = close;
    start();
  }

  // ---------- the + button and its menu ----------

  /** Builds the + button, its menu, the photo slot for the bar and the hidden file inputs. */
  function control(db, pantry) {
    const ready = CC.ai.available();
    const slot = h("span", { class: "photo-chips" });
    const gallery = h("input", { type: "file", accept: "image/*", multiple: true, class: "sr-only", id: "photo-gallery", tabindex: "-1", "aria-hidden": "true" });
    const cameraFile = h("input", { type: "file", accept: "image/*", capture: "environment", class: "sr-only", id: "photo-camera", tabindex: "-1", "aria-hidden": "true" });
    const button = h("button", {
      type: "button", class: "add-btn", id: "photo-add", title: "Add photos",
      "aria-label": "Add photos of your ingredients", "aria-haspopup": "menu", "aria-expanded": "false", "aria-controls": "photo-menu",
    }, icon("plus"));

    function item(name, title, sub, run) {
      return h("button", {
        type: "button", role: "menuitem", class: "menu-item", tabindex: "-1", "aria-disabled": ready ? null : "true",
        onclick: () => { if (!ready) return; closeMenu(false); run(); },
      }, h("span", { class: "mi-icon" }, icon(name)), h("span", { class: "mi-text" }, h("b", {}, title), h("span", {}, sub)));
    }
    const items = [
      item("camera", "Camera", "Take one or more photos", startCamera),
      item("image", "Gallery", "Pick photos from your device", () => gallery.click()),
    ];
    const menu = h("div", { id: "photo-menu", class: "add-menu", role: "menu", "aria-label": "Add photos", hidden: true },
      items,
      ready ? null : h("p", { class: "menu-note" }, "Photo scan works on the website version of Culinary Compass."));

    function openMenu(index) {
      menu.hidden = false;
      button.setAttribute("aria-expanded", "true");
      items[index].focus();
      document.addEventListener("pointerdown", outside, true);
    }
    function closeMenu(returnFocus) {
      if (menu.hidden) return;
      menu.hidden = true;
      button.setAttribute("aria-expanded", "false");
      document.removeEventListener("pointerdown", outside, true);
      if (returnFocus) button.focus();
    }
    function outside(e) { if (!menu.contains(e.target) && !button.contains(e.target)) closeMenu(false); }

    button.addEventListener("click", () => (menu.hidden ? openMenu(0) : closeMenu(true)));
    button.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); openMenu(0); }
      else if (e.key === "ArrowUp") { e.preventDefault(); openMenu(items.length - 1); }
    });
    menu.addEventListener("keydown", (e) => {
      const i = items.indexOf(document.activeElement);
      if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length].focus(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
      else if (e.key === "Home") { e.preventDefault(); items[0].focus(); }
      else if (e.key === "End") { e.preventDefault(); items[items.length - 1].focus(); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeMenu(true); }
      else if (e.key === "Tab") closeMenu(false);
    });

    function startCamera() {
      const room = MAX_PHOTOS - photos.length;
      if (room <= 0) { setNote("You already have " + MAX_PHOTOS + " photos here. Remove one to add more.", true); button.focus(); return; }
      // Without camera access in the page (older browsers), the phone's own camera app opens instead.
      if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) { cameraFile.click(); return; }
      openCamera({ room, onDone: addBlobs, onGallery: () => gallery.click(), returnFocus: button });
    }

    [gallery, cameraFile].forEach((input) => input.addEventListener("change", () => {
      const files = Array.from(input.files || []);
      input.value = "";
      addBlobs(files);
    }));

    dataset = db;
    view = { pantry, slot, button };
    return { slot, button, menu, inputs: [gallery, cameraFile], ready };
  }

  CC.photos = { control, addBlobs, clear, busy, whenIdle, MAX_PHOTOS };
})();
