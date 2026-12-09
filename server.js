import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { Game, makeCode } from "./lib/game.js";
import { review, reviewerAvailable } from "./lib/reviewer.js";
import { loadSubjects } from "./lib/content.js";

const here = path.dirname(fileURLToPath(import.meta.url));

// Load .env if present (no dependency needed).
const envFile = path.join(here, ".env");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const PORT = Number(process.env.PORT) || 3000;
const SUBJECTS = loadSubjects(process.env.IMPOSTER_CONTENT || path.join(here, "content"));
const rooms = new Map(); // code -> { game, sockets: Map<ws, playerId> }

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json" };

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/api/health") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ ok: true, rooms: rooms.size, reviewer: reviewerAvailable() }));
  }
  if (url.pathname === "/api/subjects") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify(SUBJECTS.list));
  }
  let file = url.pathname === "/" ? "/index.html" : url.pathname;
  file = path.normalize(file).replace(/^(\.\.[/\\])+/, "");
  const full = path.join(here, "public", file);
  if (!full.startsWith(path.join(here, "public"))) {
    res.writeHead(403);
    return res.end();
  }
  try {
    const body = await readFile(full);
    res.writeHead(200, { "content-type": MIME[path.extname(full)] || "application/octet-stream", "cache-control": "no-cache" });
    res.end(body);
  } catch {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("Not found");
  }
});

const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 16 * 1024 });

function send(ws, msg) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

function broadcast(code) {
  const room = rooms.get(code);
  if (!room) return;
  for (const [ws, pid] of room.sockets) send(ws, { t: "state", state: room.game.view(pid) });
}

async function runReview(code) {
  const room = rooms.get(code);
  if (!room) return;
  const g = room.game;
  const round = g.round;
  const task = g.concept.task || g.subject.task.replace("{concept}", g.concept.title);
  const result = await review({ subjectName: g.subject.name, concept: g.concept.title, task, lineup: g.lineup });
  if (rooms.get(code)?.game === g && g.round === round) {
    g.setReview(result);
    broadcast(code);
  }
}

function afterChange(code, before) {
  const room = rooms.get(code);
  if (!room) return;
  if (before !== "reveal" && room.game.phase === "reveal") runReview(code);
  broadcast(code);
}

wss.on("connection", (ws) => {
  let code = null;
  let pid = null;

  ws.on("message", (data) => {
    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    try {
      if (msg.t === "create") {
        const subject = SUBJECTS.byId[msg.subject];
        if (!subject || !subject.ready) throw new Error("That subject isn't ready yet.");
        let c;
        do c = makeCode();
        while (rooms.has(c));
        const game = new Game({ code: c, subject });
        const p = game.addPlayer(msg.name);
        rooms.set(c, { game, sockets: new Map([[ws, p.id]]) });
        code = c;
        pid = p.id;
        send(ws, { t: "joined", code, playerId: pid, token: p.token });
        return broadcast(code);
      }
      if (msg.t === "join") {
        const c = String(msg.code || "").trim().toUpperCase();
        const room = rooms.get(c);
        if (!room) throw new Error("There's no room with that code.");
        const p = room.game.addPlayer(msg.name);
        room.sockets.set(ws, p.id);
        code = c;
        pid = p.id;
        send(ws, { t: "joined", code, playerId: pid, token: p.token });
        return broadcast(code);
      }
      if (msg.t === "rejoin") {
        const room = rooms.get(String(msg.code || "").toUpperCase());
        const p = room?.game.player(msg.playerId);
        if (!room || !p || p.token !== msg.token) return send(ws, { t: "gone" });
        room.sockets.set(ws, p.id);
        room.game.setConnected(p.id, true);
        code = room.game.code;
        pid = p.id;
        send(ws, { t: "joined", code, playerId: pid, token: p.token });
        return broadcast(code);
      }

      const room = rooms.get(code);
      if (!room || !pid) return;
      const g = room.game;
      const before = g.phase;
      g.touched = Date.now();
      switch (msg.t) {
        case "settings": g.setSettings(pid, msg); break;
        case "start": g.start(pid); break;
        case "choose": g.choose(pid, msg.conceptId); break;
        case "draft": g.draft(pid, msg.text); break;
        case "submit": g.submit(pid, msg.text); break;
        case "tag": g.tag(pid, msg.entryId, msg.value); break;
        case "lock": g.lock(pid); break;
        case "debrief": g.showDebrief(pid); break;
        case "next": g.nextRound(pid); break;
        case "leave":
          g.removePlayer(pid);
          room.sockets.delete(ws);
          pid = null;
          break;
        default: return;
      }
      afterChange(code, before);
    } catch (err) {
      send(ws, { t: "error", message: err.message });
    }
  });

  ws.on("close", () => {
    const room = rooms.get(code);
    if (!room) return;
    room.sockets.delete(ws);
    if (pid && ![...room.sockets.values()].includes(pid)) {
      const before = room.game.phase;
      room.game.setConnected(pid, false);
      afterChange(code, before);
    }
  });
});

// Deadlines, and clearing out old rooms.
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    const before = room.game.phase;
    if (room.game.tick()) afterChange(code, before);
    if (now - room.game.touched > 3 * 60 * 60 * 1000 && room.sockets.size === 0) rooms.delete(code);
  }
}, 1000);

server.listen(PORT, () => {
  console.log(`Imposter is running at http://localhost:${PORT}`);
  if (!reviewerAvailable()) console.log("No ANTHROPIC_API_KEY set: the game works, but the reviewer's notes are switched off.");
});
