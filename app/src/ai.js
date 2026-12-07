/* Photo scan and kitchen helper. Requests go to this site's own /api/ai endpoint, which
 * holds the Gemini key on the server, so visitors never need a key. This is the only
 * network call the app makes, and only when the visitor asks for it. */
(function () {
  "use strict";
  const CC = window.CC;
  const ENDPOINT = "/api/ai";
  const TIMEOUT_MS = 30000;
  const MAX_SIDE = 1280;

  class AIError extends Error {
    constructor(kind, message) { super(message); this.kind = kind; }
  }

  /** True when the page is served from a website (photo scan needs the site's server). */
  const available = () => location.protocol === "https:" || location.protocol === "http:";

  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new AIError("file", "This photo format can't be opened here. Try a JPG or PNG.")); };
      img.src = url;
    });
  }

  /** Shrinks the photo on the device so uploads stay small and quick. */
  async function toJpegBase64(file) {
    if (!file || !/^image\//.test(file.type || "image/")) throw new AIError("file", "Choose a photo.");
    if (file.size > 25 * 1024 * 1024) throw new AIError("file", "That photo is too large. Try one under 25 MB.");
    const img = await loadImage(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.82).split(",")[1] || "";
  }

  async function post(payload) {
    if (!available()) throw new AIError("offline-copy", "This works on the website version of Culinary Compass.");
    if (navigator.onLine === false) throw new AIError("offline", "You're offline. Connect to the internet and try again.");
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    let res;
    try {
      res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
    } catch (e) {
      if (e && e.name === "AbortError") throw new AIError("timeout", "That took too long. Try again.");
      throw new AIError("offline", "Couldn't reach the server. Check your connection and try again.");
    } finally {
      window.clearTimeout(timer);
    }
    let body = {};
    try { body = await res.json(); } catch (e) { body = {}; }
    if (res.ok) return body;
    if (res.status === 404 || res.status === 405 || body.error === "not_configured") {
      throw new AIError("unavailable", "Photo scan isn't available on this copy of the site. Type your ingredients instead.");
    }
    if (body.error === "key") throw new AIError("unavailable", "Photo scan isn't working on this site right now. Type your ingredients instead.");
    if (res.status === 429) throw new AIError("busy", "Lots of people are scanning right now. Try again in a minute.");
    if (res.status === 400 || res.status === 413) throw new AIError("file", body.message || "That photo couldn't be read. Try a clearer one.");
    throw new AIError("server", body.message || "Something went wrong. Try again in a moment.");
  }

  async function scanPhoto(file) {
    const data = await toJpegBase64(file);
    const out = await post({ task: "scan", image: { mimeType: "image/jpeg", data } });
    return Array.isArray(out.items) ? out.items : [];
  }

  function recipePayload(recipe) {
    return {
      name: recipe.name,
      cuisine: recipe.cuisine,
      ingredients: recipe.ingredients.map((i) => (CC.util.fmtQty(i, 1) + " " + i.item).trim()),
      steps: recipe.steps.map((s) => s.text),
    };
  }
  async function swaps(recipe, missing, diet) {
    const out = await post({ task: "swaps", recipe: recipePayload(recipe), missing, diet });
    return String(out.text || "");
  }
  async function simplify(recipe) {
    const out = await post({ task: "simplify", recipe: recipePayload(recipe) });
    return String(out.text || "");
  }

  CC.ai = { available, scanPhoto, swaps, simplify, AIError };
})();
