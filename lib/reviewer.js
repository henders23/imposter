// The reviewer: after the reveal, Claude reads the students' texts and names the
// words that made each one read like an insider or gave it away.
// It never rewrites a student's text.

import Anthropic from "@anthropic-ai/sdk";

const MODEL = process.env.IMPOSTER_MODEL || "claude-opus-5-5";
const CATEGORIES = ["certainty", "reporting", "citation", "voice", "register", "precision", "flow"];

let client = null;
export function reviewerAvailable() {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}
function getClient() {
  if (!client) client = new Anthropic();
  return client;
}

export function buildPrompt({ subjectName, concept, task, published, students }) {
  return `You are an experienced academic reader in ${subjectName}. A class of international foundation-year students has played a game: each wrote a short text for the same task, and their texts were mixed with published texts by researchers. The class has already seen who wrote what. Now they want to know what made each student text read like the work of an insider in ${subjectName}, and what gave it away.

The task was: ${task}
The concept: ${concept}

Published texts on the same task, for reference (these show how insiders write it):
${published.map((t, i) => `P${i + 1}: ${t}`).join("\n")}

Student texts:
${students.map((s) => `${s.label}: ${s.text}`).join("\n")}

For each student text give exactly two tells: the features that most affected whether it reads as written by a member of the discipline. Prefer one "insider" tell (something it does well) and one "outsider" tell (something that gave it away), unless the text clearly has two of one kind.

Rules:
- Each tell quotes 2 to 10 words exactly as they appear in that student's text.
- category is one of: ${CATEGORIES.join(", ")}.
- note is at most 22 words, in plain English for a student with B2-level English. Say what an insider would notice. Never write a replacement sentence or rewrite the text.
- Ignore spelling, grammar and article errors and other features typical of writers using English as an additional language. Published writers make those too. They are never tells.
- Do not comment on content accuracy unless a legal or factual claim is stated with more certainty than the sources allow.
- verdict is one sentence, at most 20 words, on how the text reads overall.

Return only JSON, no other text:
{"texts":[{"label":"3","verdict":"...","tells":[{"kind":"insider","category":"precision","quote":"exact words","note":"..."},{"kind":"outsider","category":"register","quote":"exact words","note":"..."}]}]}`;
}

function parseJson(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("No JSON in the reviewer's answer");
  return JSON.parse(text.slice(start, end + 1));
}

// Keep only tells whose quote really appears in the text, so students never see invented quotes.
export function cleanReview(raw, students) {
  const out = {};
  for (const s of students) {
    const r = (raw.texts || []).find((x) => String(x.label) === String(s.label));
    if (!r) continue;
    const tells = (r.tells || [])
      .filter((t) => t && typeof t.quote === "string" && s.text.includes(t.quote) && CATEGORIES.includes(t.category))
      .slice(0, 3)
      .map((t) => ({ kind: t.kind === "insider" ? "insider" : "outsider", category: t.category, quote: t.quote, note: String(t.note || "").slice(0, 240) }));
    out[s.entryId] = { verdict: String(r.verdict || "").slice(0, 200), tells };
  }
  return out;
}

export async function review({ subjectName, concept, task, lineup }) {
  const students = lineup.filter((e) => e.kind === "student").map((e) => ({ entryId: e.id, label: String(e.label), text: e.text }));
  const published = lineup.filter((e) => e.kind === "published").map((e) => e.text);
  if (!students.length) return { status: "ready", texts: {} };
  if (!reviewerAvailable()) return { status: "unavailable", reason: "The reviewer isn't connected on this server.", texts: {} };
  const prompt = buildPrompt({ subjectName, concept, task, published, students });
  try {
    const res = await getClient().beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      messages: [{ role: "user", content: prompt }],
    });
    if (res.stop_reason === "refusal") return { status: "unavailable", reason: "The reviewer couldn't comment on this round.", texts: {} };
    const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    return { status: "ready", texts: cleanReview(parseJson(text), students) };
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) return { status: "unavailable", reason: "The reviewer is busy. Try the next round.", texts: {} };
    if (err instanceof Anthropic.AuthenticationError) return { status: "unavailable", reason: "The reviewer's API key isn't valid.", texts: {} };
    console.error("Reviewer failed:", err?.message || err);
    return { status: "unavailable", reason: "The reviewer's notes didn't come through this round.", texts: {} };
  }
}
