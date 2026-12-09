# Imposter

A writing game for small groups of international foundation students. Everyone writes the opening of an academic text about the same concept, against the clock. The student texts are mixed with real published texts, and players guess which texts were published and which classmate wrote the others.

The game is built on a few learning principles: a short, timed task with one clear goal; peer reading that makes expert writing visible; points for sounding like an insider rather than for "correctness"; and a reviewer that quotes the words that mattered without ever rewriting a student's text.

## How a round works

1. **Intro.** A slide explains the game.
2. **Room.** The host creates a room and picks the subject. Other players join with the four-letter code. Two to eight players; four works well.
3. **Choose.** One player, picked at random, chooses a concept from the subject's list of 30, ordered from simpler to harder. Everyone gets a turn before anyone chooses twice.
4. **Write.** Everyone gets the same task and a fact sheet with exactly two sources, and writes 40 to 70 words before the timer ends.
5. **Guess.** The line-up mixes the student texts with the same number of published texts (at least two). Players tag each text as *Published* or with the classmate they think wrote it.
6. **Reveal.** Authors, everyone's tags and the round's scores: 1 point per correct tag, 2 points for each classmate who thought your text was published.
7. **Debrief.** The reviewer quotes the words in each student text that sounded expert or gave it away.

Students need no accounts. Rooms live in the server's memory and are cleared after three idle hours.

## Run it locally

Requires Node 20 or later.

```
npm install
cp .env.example .env    # add your ANTHROPIC_API_KEY
npm start               # http://localhost:3000
npm test
```

Without an API key the game still works; the reviewer's notes are switched off. To try a game alone, open the site in several browser windows (use private windows, because each window remembers its player).

## Deploy on Render

1. In Render, choose **New > Blueprint** and connect this repository. `render.yaml` sets up one web service.
2. Set `ANTHROPIC_API_KEY` when Render asks for it.
3. Share the service's URL with your class.

The free plan sleeps after 15 minutes without visits and takes about a minute to wake, so open the site a few minutes before class. Rooms are lost when the service restarts or sleeps, so a paid instance is better for regular use. WebSockets work on all plans.

Optional settings: `IMPOSTER_MODEL` (default `claude-opus-5-5`), `IMPOSTER_CONTENT` (another content folder).

## Content

`content/subjects.json` lists the subjects. Each subject has a file such as `content/law.json`:

```json
{
  "id": "law", "name": "Law", "wordRange": [40, 70],
  "task": "Write the opening two or three sentences of an academic text about {concept}. ...",
  "concepts": [
    {
      "id": "rule-of-law", "level": 1, "title": "The rule of law", "gloss": "...",
      "sources": [ { "name": "Dicey (1885)", "text": "..." }, { "name": "Bingham (2010)", "text": "..." } ],
      "published": [ { "text": "...", "cite": "Author (Year) Journal", "url": "https://doi.org/...", "licence": "CC BY 4.0" } ]
    }
  ]
}
```

- **Sources:** always exactly two, written in plain English for international students. The tests check this.
- **Published texts:** two or three sentences (about 40 to 80 words) from a real published text about the concept. Use only texts whose licence allows reuse (for example CC BY), remove footnote markers, and keep the citation, link and licence. A concept can be chosen only once it has at least two published texts; until then it shows as "texts coming soon". Four per concept is ideal, so a four-player line-up can hold four published texts.
- A subject appears as playable once at least one concept has two published texts.

## Code

- `server.js`: static files, `/api/subjects`, and the WebSocket game protocol at `/ws`.
- `lib/game.js`: the game rules for one room (no sockets or timers, so it is easy to test).
- `lib/reviewer.js`: the one Claude call per round, made at the reveal. It only keeps notes whose quotes appear word for word in the student's text, and it ignores language errors typical of students writing in an additional language.
- `lib/content.js`: loads the subject files.
- `public/`: the browser app (plain HTML, CSS and JavaScript).
