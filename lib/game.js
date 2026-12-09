// Room state for one game of Imposter. Pure logic: no sockets, no timers.
// The server calls these methods and broadcasts view(playerId) to each player.

import { randomBytes } from "node:crypto";

export const MAX_PLAYERS = 8;
export const MIN_PLAYERS = 2;
const COLORS = ["#2f6fdf", "#d9822b", "#2a9d8f", "#9b5de5", "#c8102e", "#6a994e", "#b5838d", "#3d5a80"];
const MAX_TEXT = 1500;
const MIN_WORDS = 10;

export const words = (t) => (String(t || "").trim().match(/\S+/g) || []).length;
const id = (n = 6) => randomBytes(n).toString("base64url");

function shuffle(a, rand) {
  const b = [...a];
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
}

export function makeCode(rand = Math.random) {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  return Array.from({ length: 4 }, () => letters[Math.floor(rand() * letters.length)]).join("");
}

export class Game {
  constructor({ code, subject, now = Date.now, rand = Math.random }) {
    this.code = code;
    this.subject = subject; // the subject's content object
    this.now = now;
    this.rand = rand;
    this.players = [];
    this.hostId = null;
    this.phase = "lobby";
    this.settings = { writeMinutes: 6, guessMinutes: 4 };
    this.round = 0;
    this.chooserId = null;
    this.chosenBy = new Set();
    this.concept = null;
    this.deadline = null;
    this.lineup = [];
    this.tags = {}; // playerId -> { entryId: "published" | playerId }
    this.locked = new Set();
    this.results = null;
    this.review = null; // { status: "pending" | "ready" | "unavailable", texts: { entryId: {...} } }
    this.touched = now();
  }

  // ---- players ----
  addPlayer(name) {
    if (this.phase !== "lobby") throw new Error("This game has already started. Ask the host to wait for the next round.");
    if (this.players.length >= MAX_PLAYERS) throw new Error("This room is full.");
    const clean = String(name || "").trim().replace(/\s+/g, " ").slice(0, 24);
    if (!clean) throw new Error("Type your name first.");
    if (this.players.some((p) => p.name.toLowerCase() === clean.toLowerCase())) throw new Error("Someone in this room already has that name.");
    const p = { id: id(), token: id(12), name: clean, color: COLORS[this.players.length % COLORS.length], connected: true, draft: "", submitted: false };
    this.players.push(p);
    if (!this.hostId) this.hostId = p.id;
    this.touched = this.now();
    return p;
  }

  player(pid) {
    return this.players.find((p) => p.id === pid);
  }

  setConnected(pid, connected) {
    const p = this.player(pid);
    if (!p) return;
    p.connected = connected;
    if (!connected && pid === this.hostId) {
      const next = this.players.find((q) => q.connected);
      if (next) this.hostId = next.id;
    }
    if (!connected && this.phase === "choosing" && pid === this.chooserId && this.players.some((q) => q.connected)) {
      this.chosenBy.delete(pid);
      this.startChoosing();
    }
  }

  removePlayer(pid) {
    if (this.phase !== "lobby") return this.setConnected(pid, false);
    this.players = this.players.filter((p) => p.id !== pid);
    if (this.hostId === pid) this.hostId = this.players[0]?.id || null;
  }

  requireHost(pid) {
    if (pid !== this.hostId) throw new Error("Only the host can do that.");
  }

  // ---- lobby ----
  setSettings(pid, { writeMinutes, guessMinutes }) {
    this.requireHost(pid);
    if (this.phase !== "lobby") throw new Error("Settings can only change in the lobby.");
    const ok = (v, lo, hi) => Number.isFinite(+v) && +v >= lo && +v <= hi;
    if (writeMinutes !== undefined && ok(writeMinutes, 2, 15)) this.settings.writeMinutes = +writeMinutes;
    if (guessMinutes !== undefined && ok(guessMinutes, 2, 10)) this.settings.guessMinutes = +guessMinutes;
  }

  start(pid) {
    this.requireHost(pid);
    if (this.phase !== "lobby") throw new Error("The game has already started.");
    if (this.players.filter((p) => p.connected).length < MIN_PLAYERS) throw new Error(`You need at least ${MIN_PLAYERS} players.`);
    this.startChoosing();
  }

  startChoosing() {
    const live = this.players.filter((p) => p.connected);
    let pool = live.filter((p) => !this.chosenBy.has(p.id));
    if (!pool.length) {
      this.chosenBy.clear();
      pool = live;
    }
    const chooser = pool[Math.floor(this.rand() * pool.length)];
    this.chooserId = chooser.id;
    this.chosenBy.add(chooser.id);
    this.phase = "choosing";
    this.concept = null;
    this.deadline = null;
  }

  playable(concept) {
    return (concept.published || []).length >= 2;
  }

  choose(pid, conceptId) {
    if (this.phase !== "choosing") throw new Error("It isn't time to choose a concept.");
    if (pid !== this.chooserId) throw new Error("Another player is choosing this round.");
    const c = this.subject.concepts.find((x) => x.id === conceptId);
    if (!c) throw new Error("That concept isn't on the list.");
    if (!this.playable(c)) throw new Error("That concept doesn't have published texts yet. Choose another.");
    this.concept = c;
    this.round += 1;
    this.phase = "writing";
    this.deadline = this.now() + this.settings.writeMinutes * 60_000;
    for (const p of this.players) {
      p.draft = "";
      p.submitted = false;
    }
    this.lineup = [];
    this.tags = {};
    this.locked = new Set();
    this.results = null;
    this.review = null;
  }

  // ---- writing ----
  draft(pid, text) {
    if (this.phase !== "writing") return;
    const p = this.player(pid);
    if (!p || p.submitted) return;
    p.draft = String(text || "").slice(0, MAX_TEXT);
  }

  submit(pid, text) {
    if (this.phase !== "writing") throw new Error("Writing time is over.");
    const p = this.player(pid);
    if (!p) return;
    const t = String(text ?? p.draft).slice(0, MAX_TEXT);
    if (words(t) < MIN_WORDS) throw new Error(`Write at least ${MIN_WORDS} words before you submit.`);
    p.draft = t;
    p.submitted = true;
    if (this.players.filter((q) => q.connected).every((q) => q.submitted)) this.endWriting();
  }

  endWriting() {
    if (this.phase !== "writing") return;
    const writers = this.players.filter((p) => words(p.draft) >= MIN_WORDS);
    const students = writers.map((p) => ({ kind: "student", authorId: p.id, text: p.draft.trim() }));
    const nPub = Math.min(Math.max(students.length, 2), this.concept.published.length);
    const pubs = shuffle(this.concept.published, this.rand).slice(0, nPub).map((x) => ({ kind: "published", text: x.text, cite: x.cite, url: x.url, licence: x.licence }));
    this.lineup = shuffle([...students, ...pubs], this.rand).map((e, i) => ({ ...e, id: "e" + (i + 1), label: i + 1 }));
    this.phase = "guessing";
    this.deadline = this.now() + this.settings.guessMinutes * 60_000;
  }

  // ---- guessing ----
  tag(pid, entryId, value) {
    if (this.phase !== "guessing") throw new Error("Guessing time is over.");
    if (this.locked.has(pid)) throw new Error("You have already locked in your tags.");
    const e = this.lineup.find((x) => x.id === entryId);
    if (!e) throw new Error("That text isn't in the line-up.");
    if (e.authorId === pid) throw new Error("That one is yours.");
    if (value !== "published" && (!this.player(value) || value === pid)) throw new Error("Choose published or a classmate.");
    (this.tags[pid] ||= {})[entryId] = value;
  }

  lock(pid) {
    if (this.phase !== "guessing") return;
    this.locked.add(pid);
    if (this.players.filter((p) => p.connected).every((p) => this.locked.has(p.id))) this.endGuessing();
  }

  endGuessing() {
    if (this.phase !== "guessing") return;
    const truth = (e) => (e.kind === "published" ? "published" : e.authorId);
    const scores = this.players.map((p) => {
      const mine = this.tags[p.id] || {};
      let right = 0;
      for (const [eid, v] of Object.entries(mine)) {
        const e = this.lineup.find((x) => x.id === eid);
        if (e && truth(e) === v) right++;
      }
      const myEntry = this.lineup.find((e) => e.authorId === p.id);
      const fooled = myEntry ? this.players.filter((q) => q.id !== p.id && this.tags[q.id]?.[myEntry.id] === "published").length : 0;
      return { playerId: p.id, right, fooled, points: right + 2 * fooled, wrote: !!myEntry };
    });
    this.results = { scores };
    this.phase = "reveal";
    this.deadline = null;
    this.review = { status: "pending", texts: {} };
  }

  setReview(review) {
    this.review = review;
  }

  showDebrief(pid) {
    this.requireHost(pid);
    if (this.phase !== "reveal") return;
    this.phase = "debrief";
  }

  nextRound(pid) {
    this.requireHost(pid);
    if (this.phase !== "debrief" && this.phase !== "reveal") return;
    this.startChoosing();
  }

  // Advance when a deadline passes. Returns true if the phase changed.
  tick() {
    if (!this.deadline || this.now() < this.deadline) return false;
    if (this.phase === "writing") {
      this.endWriting();
      return true;
    }
    if (this.phase === "guessing") {
      this.endGuessing();
      return true;
    }
    return false;
  }

  // ---- what one player may see ----
  view(pid) {
    const me = this.player(pid);
    const show = ["reveal", "debrief"].includes(this.phase);
    const v = {
      code: this.code,
      subject: { id: this.subject.id, name: this.subject.name },
      phase: this.phase,
      round: this.round,
      settings: this.settings,
      now: this.now(),
      deadline: this.deadline,
      you: me ? { id: me.id, name: me.name, color: me.color, isHost: me.id === this.hostId, isChooser: me.id === this.chooserId } : null,
      hostId: this.hostId,
      chooserId: this.chooserId,
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        connected: p.connected,
        words: this.phase === "writing" ? words(p.draft) : undefined,
        submitted: p.submitted,
        locked: this.locked.has(p.id),
      })),
    };
    if (this.phase === "choosing") {
      v.concepts = this.subject.concepts.map((c) => ({ id: c.id, title: c.title, level: c.level, gloss: c.gloss, playable: this.playable(c) }));
    }
    if (this.concept) {
      v.concept = { id: this.concept.id, title: this.concept.title, level: this.concept.level, task: this.concept.task || this.subject.task.replace("{concept}", this.concept.title), sources: this.concept.sources, wordRange: this.subject.wordRange };
    }
    if (this.phase === "writing" && me) v.draft = me.draft;
    if (["guessing", "reveal", "debrief"].includes(this.phase)) {
      v.lineup = this.lineup.map((e) => {
        const out = { id: e.id, label: e.label, text: e.text, mine: e.authorId === pid };
        if (show) {
          out.kind = e.kind;
          out.authorId = e.authorId;
          if (e.kind === "published") Object.assign(out, { cite: e.cite, url: e.url, licence: e.licence });
          out.tags = Object.fromEntries(this.players.filter((p) => this.tags[p.id]?.[e.id]).map((p) => [p.id, this.tags[p.id][e.id]]));
        }
        return out;
      });
      v.yourTags = this.tags[pid] || {};
      v.locked = this.locked.has(pid);
    }
    if (show) {
      v.results = this.results;
      v.review = this.review;
    }
    return v;
  }
}
