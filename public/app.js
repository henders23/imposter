const app = document.getElementById("app");
const barinfo = document.getElementById("barinfo");
const toastEl = document.getElementById("toast");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const words = (t) => (String(t || "").trim().match(/\S+/g) || []).length;
const SAVE = "imposter-session";
const LEVELS = { 1: "Level 1: foundations", 2: "Level 2: core ideas", 3: "Level 3: building blocks", 4: "Level 4: applying the law", 5: "Level 5: advanced" };
const CATS = { certainty: "Certainty", reporting: "Reporting sources", citation: "Citing", voice: "Voice", register: "Register", precision: "Precision", flow: "Flow" };

let ws = null;
let state = null;
let screen = sessionStorage.getItem("imposter-intro") ? "home" : "intro";
let subjects = [];
let offset = 0;
let rendered = "";
let draftTimer = null;
let retry = 0;

function toast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (toastEl.hidden = true), 4000);
}

function saved() {
  try { return JSON.parse(localStorage.getItem(SAVE)); } catch { return null; }
}

// ---------- connection ----------
function connect() {
  ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  ws.onopen = () => {
    retry = 0;
    const s = saved();
    if (s) send({ t: "rejoin", ...s });
  };
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.t === "joined") {
      localStorage.setItem(SAVE, JSON.stringify({ code: msg.code, playerId: msg.playerId, token: msg.token }));
      screen = "game";
    } else if (msg.t === "gone") {
      localStorage.removeItem(SAVE);
      state = null;
      if (screen === "game") screen = "home";
      render();
    } else if (msg.t === "state") {
      state = msg.state;
      offset = state.now - Date.now();
      screen = "game";
      render();
    } else if (msg.t === "error") {
      toast(msg.message);
    }
  };
  ws.onclose = () => {
    retry = Math.min(retry + 1, 6);
    setTimeout(connect, 500 * retry);
  };
}
function send(msg) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
  else toast("Reconnecting. Try again in a moment.");
}

// ---------- timer ----------
setInterval(() => {
  document.querySelectorAll("[data-deadline]").forEach((el) => {
    const left = Math.max(0, Math.round((+el.dataset.deadline - (Date.now() + offset)) / 1000));
    el.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
    el.classList.toggle("low", left <= 30);
  });
}, 250);

// ---------- render ----------
function render() {
  if (screen === "intro") return intro();
  if (screen === "home" || !state) return home();
  const p = state.phase;
  barinfo.innerHTML = `<span>Room <b>${esc(state.code)}</b></span><span>${esc(state.subject.name)}</span>${state.you ? `<span><span class="dot" style="background:${esc(state.you.color)}"></span>${esc(state.you.name)}</span>` : ""}`;
  const key = `${p}|${state.round}`;
  const full = key !== rendered;
  rendered = key;
  if (p === "lobby") return lobby();
  if (p === "choosing") return choosing();
  if (p === "writing") return full ? writing() : writingUpdate();
  if (p === "guessing") return guessing();
  if (p === "reveal") return reveal();
  if (p === "debrief") return debrief();
}

function intro() {
  barinfo.innerHTML = "";
  rendered = "";
  app.innerHTML = `<section class="band wrap"><div class="intro">
    <div>
      <h1>Can you write like an expert?</h1>
      <p style="font-size:19px;margin-top:12px">Imposter is a writing game for small groups. You and your classmates write about the same idea at the same time. Then your texts are mixed with texts written by real experts in your subject.</p>
      <ol class="steps">
        <li><b>Choose.</b> Pick your subject. One player is chosen at random to pick a concept from a list.</li>
        <li><b>Write.</b> Everyone gets the same two sources and writes a short text before the timer ends.</li>
        <li><b>Guess.</b> Read the line-up. For each text, decide: published by an expert, or written by a classmate? Which one?</li>
        <li><b>Reveal.</b> See who wrote what. You score a point for every correct guess, and two points each time a classmate thinks your text was published.</li>
        <li><b>Learn.</b> A reviewer shows the words that made each text sound like an expert, or gave it away.</li>
      </ol>
      <button class="go" id="play">Let's play</button>
    </div>
    <div class="demo" aria-hidden="true">
      <div class="slip"><span class="tag">1</span>The rule of law requires that all persons and authorities be bound by laws that are publicly made…</div>
      <div class="slip"><span class="tag">2</span>Nowadays the rule of law is very important in every country because nobody can be above the law…</div>
      <div class="slip"><span class="tag">3</span>As Dicey (1885) argued, no one is above the law. Bingham (2010) later identified…</div>
    </div>
  </div></section>`;
  document.getElementById("play").onclick = () => {
    sessionStorage.setItem("imposter-intro", "1");
    screen = "home";
    render();
  };
}

async function home() {
  barinfo.innerHTML = "";
  rendered = "";
  if (!subjects.length) {
    try { subjects = await (await fetch("/api/subjects")).json(); } catch { subjects = [{ id: "law", name: "Law", ready: true }]; }
  }
  const codeFromUrl = (location.hash.match(/^#([A-Za-z]{4})$/) || [])[1] || "";
  app.innerHTML = `<section class="band wrap"><div class="split">
    <div class="card stack">
      <h2>Start a new game</h2>
      <p class="muted">You'll be the host. Share the room code with your group.</p>
      <div><label for="cname">Your name</label><input id="cname" maxlength="24" autocomplete="nickname"></div>
      <div><label for="csubject">Your subject</label><select id="csubject">${subjects.map((s) => `<option value="${esc(s.id)}" ${s.ready ? "" : "disabled"}>${esc(s.name)}${s.ready ? "" : " (coming soon)"}</option>`).join("")}</select></div>
      <button class="go" id="create">Create a room</button>
    </div>
    <div class="card stack">
      <h2>Join a game</h2>
      <p class="muted">Ask your host for the four-letter code.</p>
      <div><label for="jcode">Room code</label><input id="jcode" maxlength="4" autocapitalize="characters" value="${esc(codeFromUrl)}" style="text-transform:uppercase;letter-spacing:.15em"></div>
      <div><label for="jname">Your name</label><input id="jname" maxlength="24" autocomplete="nickname"></div>
      <button class="ink" id="join">Join</button>
    </div>
  </div><p class="small muted" style="margin-top:16px"><a href="#" id="again">How to play</a></p></section>`;
  document.getElementById("create").onclick = () => send({ t: "create", name: document.getElementById("cname").value, subject: document.getElementById("csubject").value });
  document.getElementById("join").onclick = () => send({ t: "join", code: document.getElementById("jcode").value, name: document.getElementById("jname").value });
  document.getElementById("again").onclick = (e) => { e.preventDefault(); screen = "intro"; render(); };
}

function playersHtml(extra = () => "") {
  return `<div class="players">${state.players.map((p) => `<div class="player ${p.connected ? "" : "off"}" style="--c:${esc(p.color)}"><b><span class="dot" style="background:${esc(p.color)}"></span>${esc(p.name)}${p.id === state.you?.id ? " (you)" : ""}</b><span class="small muted">${p.id === state.hostId ? "Host" : p.connected ? "Ready" : "Disconnected"}</span>${extra(p)}</div>`).join("")}</div>`;
}

function lobby() {
  const host = state.you?.isHost;
  app.innerHTML = `<section class="band wall"><div class="wrap">${playersHtml()}</div></section>
  <section class="band wrap"><div class="split">
    <div class="stack">
      <p class="muted">Room code</p><div class="code">${esc(state.code)}</div>
      <p>Players join at <b>${esc(location.host)}</b> with this code. Two to eight players. Four works well.</p>
      ${host ? `<button class="go" id="start" ${state.players.filter((p) => p.connected).length < 2 ? "disabled" : ""}>Start the game</button>` : `<p class="muted">Waiting for the host to start.</p>`}
      <p><button id="leave">Leave room</button></p>
    </div>
    <div class="card stack"><h3>Settings</h3>
      <div><label for="wm">Writing time</label><select id="wm" ${host ? "" : "disabled"}>${[4, 5, 6, 8, 10].map((m) => `<option value="${m}" ${state.settings.writeMinutes === m ? "selected" : ""}>${m} minutes</option>`).join("")}</select></div>
      <div><label for="gm">Guessing time</label><select id="gm" ${host ? "" : "disabled"}>${[3, 4, 5, 6].map((m) => `<option value="${m}" ${state.settings.guessMinutes === m ? "selected" : ""}>${m} minutes</option>`).join("")}</select></div>
      <p class="small muted">Texts: ${esc(state.subject.name)}, 40 to 70 words, two sources each.</p>
    </div>
  </div></section>`;
  if (host) {
    document.getElementById("start").onclick = () => send({ t: "start" });
    document.getElementById("wm").onchange = (e) => send({ t: "settings", writeMinutes: +e.target.value });
    document.getElementById("gm").onchange = (e) => send({ t: "settings", guessMinutes: +e.target.value });
  }
  document.getElementById("leave").onclick = leave;
}

function leave() {
  send({ t: "leave" });
  localStorage.removeItem(SAVE);
  state = null;
  screen = "home";
  render();
}

function choosing() {
  const chooser = state.players.find((p) => p.id === state.chooserId);
  if (!state.you?.isChooser) {
    app.innerHTML = `<section class="band wrap narrow stack"><p class="muted">Round ${state.round + 1}</p><h2><span class="dot" style="background:${esc(chooser?.color)}"></span>${esc(chooser?.name)} is choosing a concept<span class="think"></span></h2><p>When they choose, everyone gets the same task and two sources, and the timer starts.</p></section>`;
    return;
  }
  const byLevel = {};
  state.concepts.forEach((c) => (byLevel[c.level] ||= []).push(c));
  app.innerHTML = `<section class="band wrap"><p class="muted">Round ${state.round + 1}</p><h2>You were picked to choose the concept</h2><p>Everyone will write about the concept you choose. The list goes from simpler to harder ideas.</p>
  <div class="levels">${Object.keys(byLevel).sort().map((l) => `<section><h3>${esc(LEVELS[l] || "Level " + l)}</h3><div class="concepts">${byLevel[l].map((c) => `<button class="concept" data-c="${esc(c.id)}" ${c.playable ? "" : "disabled"}><b>${esc(c.title)}</b><span>${esc(c.gloss)}${c.playable ? "" : " · texts coming soon"}</span></button>`).join("")}</div></section>`).join("")}</div></section>`;
  app.querySelectorAll("[data-c]").forEach((b) => (b.onclick = () => send({ t: "choose", conceptId: b.dataset.c })));
}

function sourcesHtml(c) {
  return `<ul class="facts">${c.sources.map((s) => `<li><b>${esc(s.name)}</b><br>${esc(s.text)}</li>`).join("")}</ul>`;
}

function othersHtml() {
  return state.players.filter((p) => p.id !== state.you?.id).map((p) => `<div style="--c:${esc(p.color)};margin:10px 0"><span class="dot" style="background:${esc(p.color)}"></span>${esc(p.name)} <span class="small muted">${p.submitted ? "submitted" : `${p.words ?? 0} words`}</span><div class="bar2"><i style="width:${Math.min(100, Math.round(((p.words || 0) / 70) * 100))}%"></i></div></div>`).join("");
}

function writing() {
  const c = state.concept;
  const me = state.players.find((p) => p.id === state.you?.id);
  app.innerHTML = `<section class="band wrap"><div class="split">
    <div class="stack">
      <p class="muted">${esc(state.subject.name)} · ${esc(c.title)}</p>
      <h2>${esc(c.task)}</h2>
      <div class="card"><h3>Your two sources</h3>${sourcesHtml(c)}</div>
      <div><label for="w">Your text</label><textarea id="w" ${me?.submitted ? "disabled" : ""} placeholder="Write as an expert in ${esc(state.subject.name.toLowerCase())} would.">${esc(state.draft || "")}</textarea>
      <div class="row between"><span class="small muted" id="wc"></span><button class="go" id="sub" ${me?.submitted ? "disabled" : ""}>${me?.submitted ? "Submitted" : "Submit"}</button></div></div>
    </div>
    <div class="stack">
      <div class="card"><p class="small muted">Time left</p><div class="timer" data-deadline="${state.deadline}">--:--</div><p class="small muted">When the time is up, what you have written goes into the line-up.</p></div>
      <div class="card"><h3>Other players</h3><div id="others">${othersHtml()}</div><p class="small muted">Only word counts are shared while you write.</p></div>
    </div>
  </div></section>`;
  const w = document.getElementById("w"), wc = document.getElementById("wc");
  const [lo, hi] = c.wordRange || [40, 70];
  const upd = () => { const n = words(w.value); wc.textContent = `${n} words (aim for ${lo} to ${hi})`; };
  upd();
  w.oninput = () => {
    upd();
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => send({ t: "draft", text: w.value }), 800);
  };
  document.getElementById("sub").onclick = () => send({ t: "submit", text: w.value });
}

function writingUpdate() {
  const o = document.getElementById("others");
  if (o) o.innerHTML = othersHtml();
  const me = state.players.find((p) => p.id === state.you?.id);
  if (me?.submitted) {
    const w = document.getElementById("w"), b = document.getElementById("sub");
    if (w) w.disabled = true;
    if (b) { b.disabled = true; b.textContent = "Submitted"; }
  }
}

function guessing() {
  const others = state.players.filter((p) => p.id !== state.you?.id);
  const tagged = Object.keys(state.yourTags || {}).length;
  const toTag = state.lineup.filter((e) => !e.mine).length;
  const keep = window.scrollY;
  app.innerHTML = `<section class="band wrap row between"><div><h2>Who wrote what?</h2><p class="muted">For each text, choose <b>Published</b> or the classmate you think wrote it. Yours is marked.</p></div><div class="card" style="padding:10px 16px"><span class="small muted">Time left</span> <span class="timer" style="font-size:34px" data-deadline="${state.deadline}">--:--</span></div></section>
  <section class="band wall"><div class="wrap grid">${state.lineup.map((e) => `<article class="slip ${e.mine ? "mine" : ""}"><span class="tag">${e.label}</span><p>${esc(e.text)}</p>${e.mine ? `<div class="foot">Yours</div>` : `<div class="chips">${["published", ...others.map((p) => p.id)].map((v) => { const on = state.yourTags?.[e.id] === v; const p = others.find((q) => q.id === v); return `<button class="chip ${v === "published" ? "pub" : ""}" data-e="${e.id}" data-v="${esc(v)}" aria-pressed="${on}" ${state.locked ? "disabled" : ""} style="${on && p ? `background:${esc(p.color)}` : ""}">${v === "published" ? "Published" : esc(p.name)}</button>`; }).join("")}</div>`}</article>`).join("")}</div></section>
  <section class="band wrap row"><button class="go" id="lock" ${state.locked ? "disabled" : ""}>${state.locked ? "Locked in" : "Lock in my guesses"}</button><span class="small muted">${tagged} of ${toTag} tagged · ${state.players.filter((p) => p.locked).length} of ${state.players.length} players locked in</span></section>`;
  window.scrollTo(0, keep);
  app.querySelectorAll(".chip[data-e]").forEach((b) => (b.onclick = () => send({ t: "tag", entryId: b.dataset.e, value: b.dataset.v })));
  document.getElementById("lock").onclick = () => send({ t: "lock" });
}

const pname = (id) => state.players.find((p) => p.id === id);

function revealCards() {
  return state.lineup.map((e) => {
    const author = pname(e.authorId);
    const fooled = e.kind === "student" ? Object.values(e.tags || {}).filter((v) => v === "published").length : 0;
    const stamp = e.kind === "published" ? `<span class="stamp ok">PUBLISHED</span>` : fooled ? `<span class="stamp ok">FOOLED ${fooled}</span>` : `<span class="stamp">SPOTTED</span>`;
    const truth = e.kind === "published" ? "published" : e.authorId;
    const tags = state.players.filter((p) => p.id !== e.authorId).map((p) => { const v = e.tags?.[p.id]; const label = !v ? "no guess" : v === "published" ? "Published" : pname(v)?.name || "?"; return `<span class="tagline"><span class="dot" style="background:${esc(p.color)}"></span>${esc(label)}${v === truth ? " ✓" : ""}</span>`; }).join("");
    const who = e.kind === "published" ? `${esc(e.cite)}${e.url ? ` <a href="${esc(e.url)}" target="_blank" rel="noopener">Source</a>` : ""}${e.licence ? ` · ${esc(e.licence)}` : ""}` : `<span class="dot" style="background:${esc(author?.color)}"></span>Written by <b>${esc(author?.name)}</b>${e.mine ? " (you)" : ""}`;
    return `<article class="slip ${e.mine ? "mine" : ""}"><span class="tag">${e.label}</span>${stamp}<p>${esc(e.text)}</p><div class="foot">${who}<div style="margin-top:6px">${tags}</div></div></article>`;
  }).join("");
}

function scoresHtml() {
  const rows = [...state.results.scores].sort((a, b) => b.points - a.points);
  return `<table><thead><tr><th>Player</th><th class="n">Right guesses</th><th class="n">Fooled</th><th class="n">Points</th></tr></thead><tbody>${rows.map((r) => { const p = pname(r.playerId); return `<tr><td><span class="dot" style="background:${esc(p?.color)}"></span>${esc(p?.name)}${r.playerId === state.you?.id ? " (you)" : ""}</td><td class="n">${r.right}</td><td class="n">${r.fooled}</td><td class="n">${r.points}</td></tr>`; }).join("")}</tbody></table>`;
}

function reveal() {
  const host = state.you?.isHost;
  app.innerHTML = `<section class="band wrap"><h2>The reveal</h2><p class="muted">Every text shows who really wrote it and how each player guessed.</p></section>
  <section class="band wall"><div class="wrap grid">${revealCards()}</div></section>
  <section class="band wrap"><div class="split"><div class="card"><h3>This round</h3>${scoresHtml()}<p class="small muted">1 point for each right guess. 2 points each time a classmate thought your text was published.</p></div>
  <div class="stack">${host ? `<button class="go" id="deb">Show the reviewer's notes</button>` : `<p class="muted">The host will open the reviewer's notes.</p>`}<p class="small muted">${state.review?.status === "pending" ? "The reviewer is reading the student texts…" : state.review?.status === "ready" ? "The reviewer's notes are ready." : esc(state.review?.reason || "")}</p></div></div></section>`;
  if (host) document.getElementById("deb").onclick = () => send({ t: "debrief" });
}

function debrief() {
  const host = state.you?.isHost;
  const students = state.lineup.filter((e) => e.kind === "student");
  const r = state.review || {};
  app.innerHTML = `<section class="band wrap"><div class="split"><div class="stack">
    <h2>What gave each text away</h2>
    <p class="muted">The reviewer read the student texts and quotes the words that mattered most.</p>
    ${r.status === "pending" ? `<p class="think">The reviewer is still reading</p>` : ""}
    ${r.status === "unavailable" ? `<p class="muted">${esc(r.reason || "The reviewer's notes aren't available.")}</p>` : ""}
    ${students.map((e) => { const a = pname(e.authorId); const rv = r.texts?.[e.id]; return `<div class="card"><h3><span class="dot" style="background:${esc(a?.color)}"></span>${esc(a?.name)}${e.mine ? " (you)" : ""}</h3><p style="font-family:'Source Serif 4',serif">${esc(e.text)}</p>${rv ? `<p><i>${esc(rv.verdict)}</i></p>${rv.tells.map((t) => `<div class="tell ${t.kind === "insider" ? "in" : ""}"><span class="small muted">${t.kind === "insider" ? "Sounds like an expert" : "Gave it away"} · ${esc(CATS[t.category] || t.category)}</span><br><q>${esc(t.quote)}</q> ${esc(t.note)}</div>`).join("")}` : ""}</div>`; }).join("")}
  </div><div class="stack">
    <div class="card"><h3>This round</h3>${scoresHtml()}</div>
    <div class="card stack"><h3>Before the next round</h3><p>Pick one note from your own text. In the next round, try to use what it taught you without being told.</p>${host ? `<button class="go" id="next">Next round</button>` : `<p class="muted small">The host starts the next round.</p>`}</div>
  </div></div></section>`;
  if (host) document.getElementById("next").onclick = () => send({ t: "next" });
}

document.getElementById("brand").onclick = (e) => {
  e.preventDefault();
  if (!state) { screen = "intro"; render(); }
};

render();
connect();
