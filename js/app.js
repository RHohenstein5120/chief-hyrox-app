import "./data.js";

(() => {
  const D = window.HYROX;
  const STORE = "chiefs-hyrox-v1";
  const TABS = ["plan", "timer", "strategy", "pacer", "gear"];

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  const defaultState = () => ({
    completed: {},
    logs: {},
    gear: {},
    installDismissed: false,
    pacerPace: "6:00",
    pacerEffort: "steady",
    selectedWeek: null,
    selectedPhase: "all",
  });

  let state = loadState();
  let activeTab = "plan";
  let deferredInstall = null;
  let wakeLock = null;
  let audioCtx = null;

  const stopwatch = {
    running: false,
    startedAt: 0,
    elapsed: 0,
    laps: [],
    raf: 0,
  };

  const interval = {
    running: false,
    mode: "rest90",
    phase: "idle",
    remaining: 90,
    round: 1,
    rounds: 1,
    work: 60,
    rest: 90,
    emomMinutes: 10,
    emomLeft: 10,
    endsAt: 0,
    tick: 0,
  };

  function loadState() {
    try {
      const raw = localStorage.getItem(STORE);
      if (!raw) return defaultState();
      return { ...defaultState(), ...JSON.parse(raw) };
    } catch {
      return defaultState();
    }
  }

  function saveState() {
    localStorage.setItem(STORE, JSON.stringify(state));
  }

  function toast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add("hidden"), 1400);
  }

  function parseISODate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d);
  }

  function startOfDay(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }

  function today() {
    return startOfDay(new Date());
  }

  function currentWeekNumber(now = today()) {
    const start = parseISODate(D.planStart);
    const end = parseISODate(D.planEnd);
    if (now < start) return 1;
    if (now > end) return 15;
    const found = D.weeks.find((w) => now >= parseISODate(w.start) && now <= parseISODate(w.end));
    return found ? found.n : 1;
  }

  function daysUntilRace(now = today()) {
    const race = parseISODate(D.raceDate);
    return Math.round((race - now) / 86400000);
  }

  function allSessions() {
    return D.weeks.flatMap((w) => w.sessions);
  }

  function completion() {
    const sessions = allSessions();
    const done = sessions.filter((s) => state.completed[s.id]).length;
    return { done, total: sessions.length, pct: sessions.length ? Math.round((done / sessions.length) * 100) : 0 };
  }

  function fmtClock(sec, withMs = false) {
    const sign = sec < 0 ? "-" : "";
    const abs = Math.abs(sec);
    const h = Math.floor(abs / 3600);
    const m = Math.floor((abs % 3600) / 60);
    const s = Math.floor(abs % 60);
    const ms = Math.floor((abs % 1) * 100);
    const core = (h > 0 ? h + ":" + String(m).padStart(2, "0") : String(m)) + ":" + String(s).padStart(2, "0");
    return sign + core + (withMs ? "." + String(ms).padStart(2, "0") : "");
  }

  function fmtRace(sec) {
    const s = Math.round(sec);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
    return (h > 0 ? h + ":" : "") + mm + ":" + String(r).padStart(2, "0");
  }

  function parsePace(v) {
    const m = String(v).trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    const sec = Number(m[1]) * 60 + Number(m[2]);
    return sec >= 180 && sec <= 720 ? sec : null;
  }

  function paceFromSeconds(sec) {
    const m = Math.floor(sec / 60);
    const s = Math.round(sec % 60);
    return m + ":" + String(s).padStart(2, "0");
  }

  function estimate(paceText, effortKey) {
    const pace = parsePace(paceText);
    if (pace === null) return null;
    const e = D.efforts[effortKey] || D.efforts.steady;
    const runs = D.runAdj.map((a) => pace + a);
    const runTotal = runs.reduce((a, b) => a + b, 0);
    const stations = D.stations.map((s) => ({ name: s.name, sec: s.sec * e.mult }));
    const stationTotal = stations.reduce((a, b) => a + b.sec, 0);
    return { runs, runTotal, stations, stationTotal, rox: e.rox, total: runTotal + stationTotal + e.rox, pace };
  }

  function updateHeader() {
    const days = daysUntilRace();
    const week = currentWeekNumber();
    const c = completion();
    $("#countdown").textContent = days > 1 ? days + " days" : days === 1 ? "Tomorrow" : days === 0 ? "Race day" : "Done";
    $("#week-badge").textContent = today() < parseISODate(D.planStart) ? "Week 1" : "Week " + week;
    $("#progress-label").textContent = c.done + " / " + c.total + " · " + c.pct + "%";
    $("#progress-bar").style.width = c.pct + "%";
  }

  function setTab(tab) {
    if (!TABS.includes(tab)) tab = "plan";
    activeTab = tab;
    $$(".tab").forEach((btn) => btn.classList.toggle("active", btn.dataset.tab === tab));
    $$(".tab-panel").forEach((panel) => panel.classList.toggle("hidden", panel.dataset.tab !== tab));
    $("#toast").classList.add("hidden");
    if (location.hash !== "#" + tab) history.replaceState(null, "", "#" + tab);
    if (tab === "plan") renderPlan();
    if (tab === "timer") renderTimer();
    if (tab === "strategy") renderStrategy();
    if (tab === "pacer") renderPacer();
    if (tab === "gear") renderGear();
    window.scrollTo(0, 0);
  }

  function weekByNumber(n) {
    return D.weeks.find((w) => w.n === n) || D.weeks[0];
  }

  function renderPlan() {
    const current = currentWeekNumber();
    if (!state.selectedWeek) state.selectedWeek = current;
    const phase = state.selectedPhase || "all";
    const visible = phase === "all" ? D.weeks : D.weeks.filter((w) => w.phase === phase);
    let week = visible.find((w) => w.n === Number(state.selectedWeek)) || visible[0];
    state.selectedWeek = week.n;
    const phaseInfo = D.phases.find((p) => p.id === week.phase);

    const panel = $("#tab-plan");
    panel.innerHTML = `
      <div class="chips" id="phase-chips">
        <button type="button" class="chip ${phase === "all" ? "active" : ""}" data-phase="all">All</button>
        ${D.phases.map((p) => `<button type="button" class="chip ${phase === p.id ? "active" : ""}" data-phase="${p.id}">${p.label}</button>`).join("")}
      </div>
      <div class="week-strip" id="week-strip">
        ${visible.map((w) => `<button type="button" class="week-pill ${w.n === week.n ? "active" : ""}" data-week="${w.n}">W${w.n}<small>${w.n === current ? "Now" : w.miles + " mi"}</small></button>`).join("")}
      </div>

      <article class="card">
        <p class="eyebrow">${phaseInfo.label} · ${phaseInfo.name}</p>
        <h2>Week ${week.n} · ${week.dates}</h2>
        <p class="muted">${week.focus} · about ${week.miles} HYROX running miles</p>
        <p class="small">${phaseInfo.weeks}. ${phaseInfo.aim}</p>
      </article>

      ${week.sessions.map((s) => sessionCard(s)).join("")}

      <article class="card">
        <h3>CrossFit pairing</h3>
        <p>${week.crossfit}</p>
        ${week.n === 9 ? `<button type="button" class="btn btn-amber btn-block" id="open-pacer">Open race pace estimator</button>` : ""}
      </article>

      <details class="card drawer">
        <summary>Traffic-Light & CrossFit Rules <span class="muted">Tap</span></summary>
        <p class="small">${D.playbook.intro}</p>
        ${D.playbook.addons.map((a) => `<div class="rule"><strong>${a.id} · ${a.name}</strong>${a.what}. Best slot: ${a.slot}.</div>`).join("")}
        ${D.traffic.map((r) => `<div class="rule ${r.tone}"><strong>${r.lead}: ${r.title}</strong>${r.detail}</div>`).join("")}
        <div class="callout"><strong>Shin and calf check.</strong> ${D.shinCheck}</div>
      </details>

      <details class="card drawer">
        <summary>Where you're starting, Chief</summary>
        <p>${D.snapshot.body}</p>
        <h3>Already strong</h3>
        <ul>${D.snapshot.strong.map((x) => `<li>${x}</li>`).join("")}</ul>
        <h3>Top focus</h3>
        <ul>${D.snapshot.focus.map((x) => `<li>${x}</li>`).join("")}</ul>
        <p class="small">${D.snapshot.raceNote}</p>
        <p class="small">${D.playbook.milesNote}</p>
      </details>
    `;

    const pacerBtn = $("#open-pacer");
    if (pacerBtn) pacerBtn.addEventListener("click", () => setTab("pacer"));

    $("#phase-chips").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-phase]");
      if (!btn) return;
      state.selectedPhase = btn.dataset.phase;
      const first = state.selectedPhase === "all" ? D.weeks[0] : D.weeks.find((w) => w.phase === state.selectedPhase);
      if (first && !(state.selectedPhase === "all" ? true : weekByNumber(state.selectedWeek).phase === state.selectedPhase)) {
        state.selectedWeek = first.n;
      }
      if (state.selectedPhase !== "all" && weekByNumber(state.selectedWeek).phase !== state.selectedPhase) {
        state.selectedWeek = first.n;
      }
      saveState();
      renderPlan();
    });

    $("#week-strip").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-week]");
      if (!btn) return;
      state.selectedWeek = Number(btn.dataset.week);
      saveState();
      $("#toast").classList.add("hidden");
      renderPlan();
    });

    panel.querySelectorAll("[data-complete]").forEach((box) => {
      box.addEventListener("change", () => {
        state.completed[box.dataset.complete] = box.checked;
        saveState();
        updateHeader();
        box.closest(".session").classList.toggle("done", box.checked);
      });
    });

    panel.querySelectorAll("[data-log-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const form = panel.querySelector(`[data-log-form="${btn.dataset.logToggle}"]`);
        form.classList.toggle("hidden");
      });
    });

    panel.querySelectorAll("[data-log-form]").forEach((form) => {
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const id = form.dataset.logForm;
        const fd = new FormData(form);
        state.logs[id] = {
          distance: fd.get("distance") || "",
          time: fd.get("time") || "",
          pace: fd.get("pace") || "",
          rpe: fd.get("rpe") || "",
          legs: fd.get("legs") || "",
          notes: fd.get("notes") || "",
          savedAt: new Date().toISOString(),
        };
        saveState();
        toast("Session log saved");
        renderPlan();
        const card = panel.querySelector(`[data-complete="${id}"]`);
        if (card) card.closest(".session").scrollIntoView({ block: "center" });
      });
    });
  }

  function sessionCard(s) {
    const done = !!state.completed[s.id];
    const log = state.logs[s.id];
    return `
      <article class="session ${done ? "done" : ""}">
        <div class="session-head">
          <input class="check" type="checkbox" data-complete="${s.id}" ${done ? "checked" : ""} aria-label="Mark ${s.title} complete">
          <div>
            <span class="lead">${s.lead}</span>
            <h3>${s.title}</h3>
            <p>${s.detail}</p>
            ${log ? `<p class="small">Logged: ${[log.distance, log.time, log.pace, log.rpe ? "RPE " + log.rpe : "", log.legs, log.notes].filter(Boolean).join(" · ")}</p>` : ""}
          </div>
        </div>
        <button type="button" class="log-toggle" data-log-toggle="${s.id}">${log ? "Edit session log" : "Log Session"}</button>
        <form class="log-form hidden" data-log-form="${s.id}">
          <div class="grid-2">
            <label class="field">Distance<input name="distance" value="${esc(log?.distance)}" placeholder="e.g. 3.5 mi"></label>
            <label class="field">Time<input name="time" value="${esc(log?.time)}" placeholder="e.g. 32:10"></label>
          </div>
          <div class="grid-2">
            <label class="field">Pace<input name="pace" value="${esc(log?.pace)}" placeholder="e.g. 9:10 /mi"></label>
            <label class="field">RPE 1–10<input name="rpe" type="number" min="1" max="10" value="${esc(log?.rpe)}" placeholder="6"></label>
          </div>
          <label class="field">How legs felt
            <select name="legs">
              ${["", "Fresh", "Good", "Heavy", "Sore", "Sharp pain"].map((v) => `<option value="${v}" ${log?.legs === v ? "selected" : ""}>${v || "Select"}</option>`).join("")}
            </select>
          </label>
          <label class="field">Notes<textarea name="notes" placeholder="Stations, CrossFit, sleep, shins...">${esc(log?.notes)}</textarea></label>
          <button type="submit" class="btn btn-amber btn-block">Save log</button>
        </form>
      </article>
    `;
  }

  function esc(v) {
    return String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  }

  function renderStrategy() {
    const panel = $("#tab-strategy");
    panel.innerHTML = `
      <article class="card">
        <p class="eyebrow">2026/27 season</p>
        <h2>Men's Open standards</h2>
        ${D.standards.map((r) => `
          <article class="standard-card">
            <h3>${r[0]}</h3>
            <p><strong>${r[1]}</strong> · ${r[2]}</p>
            <p class="small">${r[3]}</p>
          </article>
        `).join("")}
        <p class="small">${D.penaltyNote}</p>
        <p class="small">${D.footnote}</p>
      </article>
      <h2>Station-by-station race strategy</h2>
      ${D.strategy.map((row, i) => `
        <article class="acc" data-acc="${i}">
          <button type="button" class="acc-btn">
            <span class="lead">${row.lead}</span>
            <strong>${row.title}</strong>
          </button>
          <div class="acc-body hidden">${row.detail}</div>
        </article>
      `).join("")}
    `;
    panel.querySelectorAll(".acc-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const acc = btn.parentElement;
        acc.classList.toggle("open");
        acc.querySelector(".acc-body").classList.toggle("hidden");
      });
    });
  }

  function renderPacer() {
    const panel = $("#tab-pacer");
    const paceSec = parsePace(state.pacerPace) || 360;
    panel.innerHTML = `
      <article class="card">
        <p class="eyebrow">Finish-time estimator</p>
        <h2>Race pace & splits</h2>
        <p class="small">${D.estimatorNote}</p>
        <label class="field">Average 1 km run pace
          <input id="pace-text" value="${esc(state.pacerPace)}" inputmode="numeric" placeholder="6:00">
        </label>
        <label class="field">Pace slider · ${paceFromSeconds(paceSec)} /km
          <input id="pace-slider" type="range" min="180" max="720" step="5" value="${paceSec}">
        </label>
        <div class="effort-grid" id="effort-seg">
          ${Object.entries(D.efforts).map(([k, v]) => `<button type="button" class="${state.pacerEffort === k ? "active" : ""}" data-effort="${k}">${v.label}<small>${v.hint}</small></button>`).join("")}
        </div>
        <div id="pacer-out"></div>
      </article>
    `;
    const paint = () => {
      const est = estimate(state.pacerPace, state.pacerEffort);
      const out = $("#pacer-out");
      if (!est) {
        out.innerHTML = `<p>Enter a pace between 3:00 and 12:00 per km, like 6:00.</p>`;
        return;
      }
      const rows = [];
      est.runs.forEach((r, i) => {
        rows.push(`<div class="split-row run"><span>Run ${i + 1}</span><strong>${fmtRace(r)}</strong></div>`);
        rows.push(`<div class="split-row"><span>${est.stations[i].name}</span><strong>${fmtRace(est.stations[i].sec)}</strong></div>`);
      });
      rows.push(`<div class="split-row"><span>Roxzone (all transitions)</span><strong>${fmtRace(est.rox)}</strong></div>`);
      out.innerHTML = `
        <div class="finish">
          <span class="stat-label">Projected finish</span>
          <strong id="projected-finish">${fmtRace(est.total)}</strong>
          <p class="small">Runs ${fmtRace(est.runTotal)} · Stations ${fmtRace(est.stationTotal)} · Roxzone ${fmtRace(est.rox)} · about ${fmtRace(est.pace * 1.609344)} per mile average</p>
        </div>
        ${rows.join("")}
      `;
    };
    paint();
    $("#pace-text").addEventListener("input", (e) => {
      state.pacerPace = e.target.value;
      const sec = parsePace(state.pacerPace);
      if (sec) $("#pace-slider").value = String(sec);
      saveState();
      paint();
    });
    $("#pace-slider").addEventListener("input", (e) => {
      state.pacerPace = paceFromSeconds(Number(e.target.value));
      $("#pace-text").value = state.pacerPace;
      saveState();
      paint();
    });
    $("#effort-seg").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-effort]");
      if (!btn) return;
      state.pacerEffort = btn.dataset.effort;
      saveState();
      renderPacer();
    });
  }

  function renderGear() {
    const panel = $("#tab-gear");
    const done = D.raceDay.filter((i) => state.gear[i.id]).length;
    panel.innerHTML = `
      <article class="card">
        <p class="eyebrow">Saturday, April 3</p>
        <h2>Race-day gear & execution</h2>
        <p class="muted">${done} / ${D.raceDay.length} checked</p>
        ${D.raceDay.map((item) => `
          <label class="gear-item ${state.gear[item.id] ? "done" : ""}">
            <input class="check" type="checkbox" data-gear="${item.id}" ${state.gear[item.id] ? "checked" : ""}>
            <span>
              <span class="lead">${item.group}</span>
              <strong>${item.title}</strong>
              <p class="small">${item.detail}</p>
            </span>
          </label>
        `).join("")}
        <button type="button" class="btn btn-ghost btn-block" id="gear-reset">Reset checklist</button>
      </article>
      <div class="callout"><strong>Shin and calf check.</strong> ${D.shinCheck}</div>
      <p class="small">${D.snapshot.raceNote}</p>
    `;
    panel.querySelectorAll("[data-gear]").forEach((box) => {
      box.addEventListener("change", () => {
        state.gear[box.dataset.gear] = box.checked;
        saveState();
        renderGear();
      });
    });
    $("#gear-reset").addEventListener("click", () => {
      state.gear = {};
      saveState();
      renderGear();
      toast("Checklist reset");
    });
  }

  function ensureAudio() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    return audioCtx;
  }

  function beep(freq = 880, dur = 0.16, when = 0) {
    try {
      const ctx = ensureAudio();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      osc.type = "square";
      gain.gain.value = 0.0001;
      osc.connect(gain);
      gain.connect(ctx.destination);
      const t = ctx.currentTime + when;
      gain.gain.exponentialRampToValueAtTime(0.12, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    } catch {
      /* audio unavailable */
    }
  }

  function flash(kind) {
    const el = $("#flash");
    el.className = "flash" + (kind === "rest" ? " rest" : "");
    setTimeout(() => el.classList.add("hidden"), 180);
  }

  async function requestWake() {
    try {
      if ("wakeLock" in navigator) wakeLock = await navigator.wakeLock.request("screen");
    } catch {
      wakeLock = null;
    }
  }

  function releaseWake() {
    if (wakeLock) {
      wakeLock.release().catch(() => {});
      wakeLock = null;
    }
  }

  function stopwatchNow() {
    return stopwatch.elapsed + (stopwatch.running ? (performance.now() - stopwatch.startedAt) / 1000 : 0);
  }

  function renderTimer() {
    const panel = $("#tab-timer");
    if (!panel.dataset.ready) {
      panel.innerHTML = `
        <div class="seg" id="timer-mode">
          <button type="button" class="active" data-mode="stopwatch">Stopwatch</button>
          <button type="button" data-mode="interval">Intervals</button>
        </div>
        <article class="card" id="stopwatch-card">
          <p class="eyebrow">Lap / split</p>
          <div class="timer-display" id="sw-display">0:00.00</div>
          <p class="timer-sub">Use for 1 km repeats, Half Sim, and 75% Sim.</p>
          <div class="timer-actions">
            <button type="button" class="btn btn-amber" id="sw-start">Start</button>
            <button type="button" class="btn btn-ghost" id="sw-lap">Lap</button>
            <button type="button" class="btn btn-ghost" id="sw-reset">Reset</button>
            <button type="button" class="btn btn-ghost" id="sw-clear">Clear laps</button>
          </div>
          <ol class="lap-list" id="lap-list"></ol>
        </article>
        <article class="card hidden" id="interval-card">
          <p class="eyebrow">Interval / rest</p>
          <div class="seg chips" id="interval-presets">
            <button type="button" class="active" data-preset="rest90">90s rest</button>
            <button type="button" data-preset="rest120">2 min rest</button>
            <button type="button" data-preset="rest180">3 min rest</button>
            <button type="button" data-preset="emom">EMOM</button>
            <button type="button" data-preset="custom">Custom</button>
          </div>
          <div id="custom-fields" class="hidden">
            <div class="grid-2">
              <label class="field">Work sec<input id="custom-work" type="number" min="5" value="60"></label>
              <label class="field">Rest sec<input id="custom-rest" type="number" min="0" value="90"></label>
            </div>
            <label class="field">Rounds<input id="custom-rounds" type="number" min="1" value="8"></label>
          </div>
          <div id="emom-fields" class="hidden">
            <label class="field">EMOM minutes<input id="emom-min" type="number" min="1" value="10"></label>
          </div>
          <div class="timer-display" id="iv-display">1:30</div>
          <p class="timer-sub"><span class="phase-pill" id="iv-phase">Ready</span> · <span id="iv-round">Round 1</span></p>
          <div class="timer-actions">
            <button type="button" class="btn btn-amber" id="iv-start">Start</button>
            <button type="button" class="btn btn-ghost" id="iv-reset">Reset</button>
          </div>
        </article>
      `;
      panel.dataset.ready = "1";
      bindTimer(panel);
    }
    paintStopwatch();
    paintInterval();
  }

  function bindTimer(panel) {
    $("#timer-mode", panel).addEventListener("click", (e) => {
      const btn = e.target.closest("[data-mode]");
      if (!btn) return;
      $$("#timer-mode button", panel).forEach((b) => b.classList.toggle("active", b === btn));
      $("#stopwatch-card").classList.toggle("hidden", btn.dataset.mode !== "stopwatch");
      $("#interval-card").classList.toggle("hidden", btn.dataset.mode !== "interval");
    });

    $("#sw-start").addEventListener("click", () => {
      ensureAudio();
      if (stopwatch.running) {
        stopwatch.elapsed = stopwatchNow();
        stopwatch.running = false;
        cancelAnimationFrame(stopwatch.raf);
        $("#sw-start").textContent = "Start";
        if (!interval.running) releaseWake();
      } else {
        stopwatch.running = true;
        stopwatch.startedAt = performance.now();
        $("#sw-start").textContent = "Pause";
        requestWake();
        const loop = () => {
          paintStopwatch();
          if (stopwatch.running) stopwatch.raf = requestAnimationFrame(loop);
        };
        loop();
      }
    });
    $("#sw-lap").addEventListener("click", () => {
      const t = stopwatchNow();
      const prev = stopwatch.laps.length ? stopwatch.laps[stopwatch.laps.length - 1].total : 0;
      stopwatch.laps.push({ total: t, split: t - prev });
      paintStopwatch();
    });
    $("#sw-reset").addEventListener("click", () => {
      stopwatch.running = false;
      stopwatch.elapsed = 0;
      cancelAnimationFrame(stopwatch.raf);
      $("#sw-start").textContent = "Start";
      paintStopwatch();
      if (!interval.running) releaseWake();
    });
    $("#sw-clear").addEventListener("click", () => {
      stopwatch.laps = [];
      paintStopwatch();
    });

    $("#interval-presets").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-preset]");
      if (!btn) return;
      interval.mode = btn.dataset.preset;
      $$("#interval-presets button").forEach((b) => b.classList.toggle("active", b === btn));
      $("#custom-fields").classList.toggle("hidden", interval.mode !== "custom");
      $("#emom-fields").classList.toggle("hidden", interval.mode !== "emom");
      resetInterval();
    });
    $("#iv-start").addEventListener("click", () => {
      ensureAudio();
      if (interval.running) {
        pauseInterval();
      } else {
        startInterval();
      }
    });
    $("#iv-reset").addEventListener("click", resetInterval);
  }

  function paintStopwatch() {
    const display = $("#sw-display");
    if (!display) return;
    display.textContent = fmtClock(stopwatchNow(), true);
    const list = $("#lap-list");
    list.innerHTML = stopwatch.laps.map((lap, i) => `<li><span>Lap ${i + 1} · ${fmtClock(lap.split, true)}</span><strong>${fmtClock(lap.total, true)}</strong></li>`).join("");
  }

  function applyPreset() {
    if (interval.mode === "rest90") { interval.work = 0; interval.rest = 90; interval.rounds = 1; }
    if (interval.mode === "rest120") { interval.work = 0; interval.rest = 120; interval.rounds = 1; }
    if (interval.mode === "rest180") { interval.work = 0; interval.rest = 180; interval.rounds = 1; }
    if (interval.mode === "emom") {
      interval.emomMinutes = Math.max(1, Number($("#emom-min")?.value || 10));
      interval.work = 60;
      interval.rest = 0;
      interval.rounds = interval.emomMinutes;
    }
    if (interval.mode === "custom") {
      interval.work = Math.max(5, Number($("#custom-work")?.value || 60));
      interval.rest = Math.max(0, Number($("#custom-rest")?.value || 0));
      interval.rounds = Math.max(1, Number($("#custom-rounds")?.value || 8));
    }
  }

  function resetInterval() {
    pauseInterval(false);
    applyPreset();
    interval.round = 1;
    interval.phase = interval.work > 0 ? "work" : "rest";
    interval.remaining = interval.work > 0 ? interval.work : interval.rest;
    paintInterval();
  }

  function startInterval() {
    if (interval.phase === "idle" || interval.remaining <= 0) resetInterval();
    applyPreset();
    if (interval.phase === "idle") {
      interval.phase = interval.work > 0 ? "work" : "rest";
      interval.remaining = interval.work > 0 ? interval.work : interval.rest;
    }
    interval.running = true;
    interval.endsAt = Date.now() + interval.remaining * 1000;
    $("#iv-start").textContent = "Pause";
    requestWake();
    beep(interval.phase === "rest" ? 620 : 920, 0.18);
    flash(interval.phase);
    clearInterval(interval.tick);
    interval.tick = setInterval(onIntervalTick, 200);
    paintInterval();
  }

  function pauseInterval(updateBtn = true) {
    if (interval.running) {
      interval.remaining = Math.max(0, (interval.endsAt - Date.now()) / 1000);
    }
    interval.running = false;
    clearInterval(interval.tick);
    if (updateBtn && $("#iv-start")) $("#iv-start").textContent = "Start";
    if (!stopwatch.running) releaseWake();
    paintInterval();
  }

  function onIntervalTick() {
    interval.remaining = Math.max(0, (interval.endsAt - Date.now()) / 1000);
    if (interval.remaining <= 0) advanceInterval();
    paintInterval();
  }

  function advanceInterval() {
    if (interval.phase === "work" && interval.rest > 0) {
      interval.phase = "rest";
      interval.remaining = interval.rest;
      interval.endsAt = Date.now() + interval.rest * 1000;
      beep(620, 0.2);
      flash("rest");
      return;
    }
    if (interval.round >= interval.rounds) {
      interval.phase = "done";
      interval.remaining = 0;
      interval.running = false;
      clearInterval(interval.tick);
      beep(1040, 0.18, 0);
      beep(1040, 0.18, 0.22);
      beep(1320, 0.28, 0.44);
      flash("work");
      if ($("#iv-start")) $("#iv-start").textContent = "Start";
      if (!stopwatch.running) releaseWake();
      toast("Interval complete");
      return;
    }
    interval.round += 1;
    interval.phase = interval.work > 0 ? "work" : "rest";
    interval.remaining = interval.work > 0 ? interval.work : interval.rest;
    interval.endsAt = Date.now() + interval.remaining * 1000;
    beep(920, 0.2);
    flash("work");
  }

  function paintInterval() {
    const display = $("#iv-display");
    if (!display) return;
    display.textContent = fmtClock(Math.ceil(interval.remaining));
    const phase = $("#iv-phase");
    phase.textContent = interval.phase === "idle" ? "Ready" : interval.phase;
    phase.className = "phase-pill " + (interval.phase === "rest" ? "rest" : "work");
    $("#iv-round").textContent = interval.phase === "done" ? "Done" : "Round " + interval.round + " / " + interval.rounds;
  }

  function openModal(html) {
    const root = $("#modal-root");
    root.innerHTML = `<div class="modal-backdrop" id="modal-backdrop"><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`;
    $("#modal-backdrop").addEventListener("click", (e) => {
      if (e.target.id === "modal-backdrop") closeModal();
    });
  }

  function closeModal() {
    $("#modal-root").innerHTML = "";
  }

  function showInstallGuide() {
    openModal(`
      <h2>Install on your phone</h2>
      <p>Put Chief's HYROX on your home screen so it opens like an app at the gym or on a run.</p>
      <div class="card tight">
        <h3>iPhone · Safari</h3>
        <p>Tap the Share button, then <strong>Add to Home Screen</strong>, then Add.</p>
      </div>
      <div class="card tight">
        <h3>Android · Chrome</h3>
        <p>Tap the menu, then <strong>Install app</strong> or <strong>Add to Home screen</strong>.</p>
      </div>
      <div class="stack">
        <button type="button" class="btn btn-amber btn-block" id="install-native">Install now</button>
        <button type="button" class="btn btn-ghost btn-block" id="modal-close">Close</button>
      </div>
    `);
    $("#modal-close").onclick = closeModal;
    $("#install-native").onclick = async () => {
      if (deferredInstall) {
        deferredInstall.prompt();
        await deferredInstall.userChoice;
        deferredInstall = null;
        closeModal();
      } else {
        toast("Use Share or the browser menu to add it");
      }
    };
  }

  function exportBackup() {
    const payload = {
      app: "Chief's HYROX",
      version: 1,
      exportedAt: new Date().toISOString(),
      data: state,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "chiefs-hyrox-backup.json";
    a.click();
    URL.revokeObjectURL(a.href);
    toast("Backup downloaded");
  }

  function importBackup(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        const data = parsed.data || parsed;
        state = { ...defaultState(), ...data };
        saveState();
        updateHeader();
        setTab(activeTab);
        closeModal();
        toast("Backup restored");
      } catch {
        toast("Could not read that backup file");
      }
    };
    reader.readAsText(file);
  }

  function showSettings() {
    openModal(`
      <h2>Settings & backup</h2>
      <p class="small">Checkmarks, session logs, gear checks, and pacer settings stay on this phone. Export a JSON backup so nothing is lost.</p>
      <div class="stack">
        <button type="button" class="btn btn-amber btn-block" id="export-btn">Export JSON backup</button>
        <label class="btn btn-ghost btn-block" style="display:grid;place-items:center">Import JSON backup
          <input id="import-file" type="file" accept="application/json" hidden>
        </label>
        <button type="button" class="btn btn-ghost btn-block" id="install-again">Install on your phone</button>
        <button type="button" class="btn btn-danger btn-block" id="reset-all">Reset all saved data</button>
        <button type="button" class="btn btn-ghost btn-block" id="modal-close">Close</button>
      </div>
    `);
    $("#modal-close").onclick = closeModal;
    $("#export-btn").onclick = exportBackup;
    $("#install-again").onclick = () => { closeModal(); showInstallGuide(); };
    $("#import-file").onchange = (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) importBackup(file);
    };
    $("#reset-all").onclick = () => {
      if (confirm("Reset checkmarks, logs, and gear checks on this phone?")) {
        state = defaultState();
        saveState();
        updateHeader();
        setTab(activeTab);
        closeModal();
        toast("Saved data reset");
      }
    };
  }

  function maybeShowInstall() {
    const standalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone;
    if (standalone || state.installDismissed) {
      $("#install-banner").classList.add("hidden");
      return;
    }
    $("#install-banner").classList.remove("hidden");
  }

  function init() {
    state.selectedWeek = currentWeekNumber();
    state.selectedPhase = "all";
    updateHeader();
    maybeShowInstall();

    $$(".tab").forEach((btn) => btn.addEventListener("click", () => setTab(btn.dataset.tab)));
    $("#settings-btn").addEventListener("click", showSettings);
    $("#install-open").addEventListener("click", showInstallGuide);
    $("#install-dismiss").addEventListener("click", () => {
      state.installDismissed = true;
      saveState();
      $("#install-banner").classList.add("hidden");
    });

    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredInstall = e;
    });

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && (stopwatch.running || interval.running)) requestWake();
    });

    const hash = location.hash.replace("#", "");
    setTab(TABS.includes(hash) ? hash : "plan");

    if ("serviceWorker" in navigator) {
      const base = import.meta.env.BASE_URL;
      navigator.serviceWorker.register(`${base}sw.js`, { scope: base }).catch(() => {});
    }
  }

  window.HYROX_APP = { estimate, parsePace, fmtRace, currentWeekNumber, daysUntilRace, completion };
  init();
})();
