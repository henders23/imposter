import { test } from "node:test";
import assert from "node:assert/strict";
import { Game, makeCode } from "../lib/game.js";
import { loadSubjects } from "../lib/content.js";
import { cleanReview } from "../lib/reviewer.js";

const pub = (n) => Array.from({ length: n }, (_, i) => ({ text: `Published text ${i} `.repeat(6), cite: `Author ${i} (2020)`, url: "https://example.org", licence: "CC BY 4.0" }));
const subject = () => ({
  id: "law", name: "Law", wordRange: [40, 70], task: "Write about {concept}.",
  concepts: [
    { id: "a", level: 1, title: "Alpha", gloss: "", sources: [{ name: "S1", text: "x" }, { name: "S2", text: "y" }], published: pub(4) },
    { id: "b", level: 2, title: "Beta", gloss: "", sources: [{ name: "S1", text: "x" }, { name: "S2", text: "y" }], published: pub(1) },
  ],
});
const TEXT = "This is a student text about the concept with more than ten words in it.";

function setup(n = 4) {
  let t = 1_000_000;
  const clock = { now: () => t, advance: (ms) => (t += ms) };
  const g = new Game({ code: "ABCD", subject: subject(), now: clock.now, rand: () => 0.3 });
  const ps = Array.from({ length: n }, (_, i) => g.addPlayer(`P${i}`));
  return { g, ps, clock };
}

test("room codes avoid I and O", () => {
  for (let i = 0; i < 200; i++) assert.match(makeCode(), /^[A-HJ-NP-Z]{4}$/);
});

test("first player hosts; duplicate names are refused", () => {
  const { g, ps } = setup(2);
  assert.equal(g.hostId, ps[0].id);
  assert.throws(() => g.addPlayer("p0"), /already has that name/);
});

test("only the chooser can pick, and only playable concepts", () => {
  const { g, ps } = setup();
  g.start(ps[0].id);
  assert.equal(g.phase, "choosing");
  const other = ps.find((p) => p.id !== g.chooserId);
  assert.throws(() => g.choose(other.id, "a"), /Another player/);
  assert.throws(() => g.choose(g.chooserId, "b"), /published texts/);
  g.choose(g.chooserId, "a");
  assert.equal(g.phase, "writing");
});

test("concept list is only sent while choosing, with two sources in the task", () => {
  const { g, ps } = setup();
  g.start(ps[0].id);
  assert.equal(g.view(ps[1].id).concepts.length, 2);
  g.choose(g.chooserId, "a");
  const v = g.view(ps[1].id);
  assert.equal(v.concepts, undefined);
  assert.equal(v.concept.sources.length, 2);
  assert.equal(v.concept.task, "Write about Alpha.");
});

test("a full round: line-up hides authors until the reveal, then scores", () => {
  const { g, ps } = setup();
  g.start(ps[0].id);
  g.choose(g.chooserId, "a");
  ps.forEach((p) => g.submit(p.id, TEXT + " " + p.name));
  assert.equal(g.phase, "guessing");
  assert.equal(g.lineup.length, 8);
  const v = g.view(ps[0].id);
  assert.ok(v.lineup.every((e) => e.authorId === undefined && e.kind === undefined));
  assert.equal(v.lineup.filter((e) => e.mine).length, 1);

  const mine = (p) => g.lineup.find((e) => e.authorId === p.id);
  assert.throws(() => g.tag(ps[0].id, mine(ps[0]).id, "published"), /yours/);
  // Everyone tags P0's text as published; P1 correctly tags P2.
  ps.slice(1).forEach((p) => g.tag(p.id, mine(ps[0]).id, "published"));
  g.tag(ps[1].id, mine(ps[2]).id, ps[2].id);
  ps.forEach((p) => g.lock(p.id));
  assert.equal(g.phase, "reveal");
  const s = Object.fromEntries(g.results.scores.map((r) => [r.playerId, r]));
  assert.equal(s[ps[0].id].fooled, 3);
  assert.equal(s[ps[0].id].points, 6);
  assert.equal(s[ps[1].id].right, 1);
  assert.ok(g.view(ps[0].id).lineup.every((e) => e.kind));
});

test("deadlines move the game on", () => {
  const { g, ps, clock } = setup(3);
  g.start(ps[0].id);
  g.choose(g.chooserId, "a");
  g.draft(ps[0].id, TEXT);
  g.draft(ps[1].id, "too short");
  clock.advance(6 * 60_000 + 1);
  assert.equal(g.tick(), true);
  assert.equal(g.phase, "guessing");
  assert.equal(g.lineup.filter((e) => e.kind === "student").length, 1);
  assert.equal(g.lineup.filter((e) => e.kind === "published").length, 2);
  clock.advance(4 * 60_000 + 1);
  g.tick();
  assert.equal(g.phase, "reveal");
});

test("the chooser rotates before anyone chooses twice", () => {
  const { g, ps } = setup(3);
  g.start(ps[0].id);
  const seen = new Set();
  for (let i = 0; i < 3; i++) {
    seen.add(g.chooserId);
    g.choose(g.chooserId, "a");
    ps.forEach((p) => g.submit(p.id, TEXT));
    ps.forEach((p) => g.lock(p.id));
    g.showDebrief(g.hostId);
    g.nextRound(g.hostId);
  }
  assert.equal(seen.size, 3);
});

test("host passes on when the host disconnects", () => {
  const { g, ps } = setup(3);
  g.setConnected(ps[0].id, false);
  assert.equal(g.hostId, ps[1].id);
});

test("law content: 30 concepts, levels in order, exactly two sources each", () => {
  const { byId } = loadSubjects(new URL("../content", import.meta.url).pathname);
  const law = byId.law;
  assert.equal(law.concepts.length, 30);
  const levels = law.concepts.map((c) => c.level);
  assert.deepEqual(levels, [...levels].sort((a, b) => a - b));
  for (const c of law.concepts) {
    assert.equal(c.sources.length, 2, c.id);
    for (const p of c.published) assert.ok(p.text && p.cite && p.url && p.licence, c.id);
  }
});

test("reviewer keeps only tells quoted from the student's own text", () => {
  const students = [{ entryId: "e1", label: "3", text: "It is widely argued that the rule of law matters." }];
  const out = cleanReview({ texts: [{ label: 3, verdict: "ok", tells: [
    { kind: "insider", category: "reporting", quote: "It is widely argued", note: "good" },
    { kind: "outsider", category: "voice", quote: "not in the text", note: "made up" },
  ] }] }, students);
  assert.equal(out.e1.tells.length, 1);
});
