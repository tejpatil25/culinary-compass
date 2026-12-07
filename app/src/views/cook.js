/* Cook mode: full screen, one step at a time, big text, keyboard or tap, step timers. */
(function () {
  "use strict";
  const CC = window.CC;
  const { h, icon, fmtClock } = CC.util;

  let current = null;

  function beep() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      [0, 0.35, 0.7].forEach((t) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = 880; g.gain.value = 0.08;
        o.connect(g); g.connect(ctx.destination);
        o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.18);
      });
      window.setTimeout(() => ctx.close().catch(() => {}), 1500);
    } catch (e) { /* sound is optional */ }
  }

  function open(db, recipe) {
    close();
    const opener = document.activeElement;
    let i = 0, remaining = 0, running = false, tick = null, wakeLock = null;

    const count = h("p", { class: "cook-count" });
    const text = h("p", { class: "cook-step", id: "cook-step-text" });
    const clock = h("span", { class: "clock", "aria-live": "off" });
    const timerStatus = h("span", { class: "sr-only", "aria-live": "assertive" });
    const playBtn = h("button", { type: "button", class: "btn big", onclick: (e) => { e.stopPropagation(); toggleTimer(); } });
    const resetBtn = h("button", { type: "button", class: "btn", onclick: (e) => { e.stopPropagation(); resetTimer(); } }, icon("reset"), "Reset");
    const timer = h("div", { class: "cook-timer", onclick: (e) => e.stopPropagation() }, clock, playBtn, resetBtn, timerStatus);
    const bar = h("span", {});
    const prevBtn = h("button", { type: "button", class: "btn big", onclick: () => go(-1) }, icon("left"), "Back");
    const nextBtn = h("button", { type: "button", class: "btn primary big", onclick: () => go(1) });
    const closeBtn = h("button", { type: "button", class: "icon-btn", "aria-label": "Leave cook mode", onclick: close }, icon("x"));

    const body = h("div", { class: "cook-body", onclick: () => go(1) }, count, text, timer);
    const overlay = h("div", { class: "cook", role: "dialog", "aria-modal": "true", "aria-labelledby": "cook-title", "aria-describedby": "cook-step-text" },
      h("div", { class: "cook-top" }, h("h2", { class: "cook-title", id: "cook-title" }, "Cooking: " + recipe.name), closeBtn),
      h("div", { class: "cook-progress", "aria-hidden": "true" }, bar),
      body,
      h("div", { class: "cook-nav" }, prevBtn, nextBtn),
      h("p", { class: "kbd-hint" }, "Tap the step or press ", h("kbd", {}, "→"), " or ", h("kbd", {}, "Space"), " for next, ",
        h("kbd", {}, "←"), " for back, ", h("kbd", {}, "T"), " for the timer, ", h("kbd", {}, "Esc"), " to leave."));

    function setPlay() {
      playBtn.replaceChildren(icon(running ? "pause" : "play"), running ? "Pause" : (remaining === 0 ? "Restart timer" : "Start timer"));
    }
    function stopTick() { if (tick) { window.clearInterval(tick); tick = null; } running = false; }
    function resetTimer() {
      stopTick();
      remaining = recipe.steps[i].timer_sec || 0;
      clock.textContent = fmtClock(remaining);
      timer.classList.remove("done");
      setPlay();
    }
    function toggleTimer() {
      const step = recipe.steps[i];
      if (!step.timer_sec) return;
      if (running) { stopTick(); setPlay(); timerStatus.textContent = "Timer paused at " + fmtClock(remaining); return; }
      if (remaining === 0) resetTimer();
      running = true; setPlay();
      timerStatus.textContent = "Timer started for " + fmtClock(remaining);
      const end = Date.now() + remaining * 1000;
      tick = window.setInterval(() => {
        remaining = Math.max(0, Math.round((end - Date.now()) / 1000));
        clock.textContent = fmtClock(remaining);
        if (remaining === 0) {
          stopTick(); setPlay(); timer.classList.add("done");
          timerStatus.textContent = "Time is up for step " + (i + 1) + ".";
          beep();
        }
      }, 250);
    }
    function show() {
      const step = recipe.steps[i];
      count.textContent = "Step " + (i + 1) + " of " + recipe.steps.length;
      text.textContent = step.text;
      bar.style.width = ((i + 1) / recipe.steps.length * 100) + "%";
      prevBtn.disabled = i === 0;
      nextBtn.replaceChildren(i === recipe.steps.length - 1 ? "Finish" : "Next", icon(i === recipe.steps.length - 1 ? "check" : "right"));
      timer.hidden = !step.timer_sec;
      resetTimer();
      CC.util.announce("Step " + (i + 1) + ". " + step.text);
    }
    function go(d) {
      if (d > 0 && i === recipe.steps.length - 1) { close(); CC.util.toast("Enjoy your " + recipe.name + "!"); return; }
      const n = Math.min(recipe.steps.length - 1, Math.max(0, i + d));
      if (n !== i) { i = n; show(); }
    }
    function onKey(e) {
      if (e.key === "Escape") { e.preventDefault(); close(); }
      else if (e.key === "ArrowRight" || e.key === "PageDown" || (e.key === " " && e.target === document.body) || (e.key === " " && !e.target.closest("button"))) { e.preventDefault(); go(1); }
      else if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); go(-1); }
      else if (e.key === "t" || e.key === "T") { e.preventDefault(); toggleTimer(); }
      else if (e.key === "Tab") {
        const f = Array.from(overlay.querySelectorAll("button:not([disabled])")).filter((b) => !b.closest("[hidden]"));
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    }

    document.body.append(overlay);
    document.querySelector(".shell").inert = true;
    document.addEventListener("keydown", onKey);
    if ("wakeLock" in navigator) navigator.wakeLock.request("screen").then((l) => { wakeLock = l; }).catch(() => {});
    show();
    nextBtn.focus();

    current = () => {
      stopTick();
      document.removeEventListener("keydown", onKey);
      if (wakeLock) wakeLock.release().catch(() => {});
      overlay.remove();
      document.querySelector(".shell").inert = false;
      if (opener && document.contains(opener)) opener.focus();
    };
  }

  function close() { if (current) { const c = current; current = null; c(); } }

  CC.views = CC.views || {};
  CC.views.cook = { open, close };
})();
