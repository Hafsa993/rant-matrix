# Architecture

This is for someone new to the project. It explains what the app does, how the pieces fit together, why they are built that way, and how to change them safely. The [README](README.md) covers using and installing the app.

**If you only have an hour:** read sections 1 to 4, get the app running with section 2, then open `shared/types.ts` and `shared/scoring.ts`. Use the rest as reference when you touch that part.

1. [What the app does](#1-what-the-app-does)
2. [Get it running](#2-get-it-running)
3. [The big picture](#3-the-big-picture)
4. [The data model](#4-the-data-model)
5. [What happens to a rant](#5-what-happens-to-a-rant)
6. [Scoring](#6-scoring)
7. [The AI](#7-the-ai)
8. [Safety](#8-safety)
9. [Voice and the phone inbox](#9-voice-and-the-phone-inbox)
10. [Jobs](#10-jobs)
11. [Storage](#11-storage)
12. [The HTTP API](#12-the-http-api)
13. [The screens](#13-the-screens)
14. [Privacy and security](#14-privacy-and-security)
15. [Testing](#15-testing)
16. [How to make common changes](#16-how-to-make-common-changes)
17. [Known limits](#17-known-limits)
18. [When something goes wrong](#18-when-something-goes-wrong)

## 1. What the app does

You rant about a decision, by typing, talking or sending a voice memo from your phone. An AI model running on your own computer finds your **options**, the **factors** that matter to you, how much each one matters, and how each option does on each factor. You get a table you can adjust with sliders, and the ranking updates as you move them. You can then ask the AI for a recommendation and talk it through.

| Word | Meaning |
|---|---|
| Rant | The raw text, typed or transcribed |
| Option | Something you could do: "Take the job" |
| Factor | Something that matters: "Commute" |
| Weight | How much a factor matters, 0 to 10 |
| Score | How good an option is on a factor, 1 to 5, or unknown |
| Must-have | A factor that rules an option out if it scores 1 or 2. Called `dealbreaker` in the code |
| Outcome | One of the 2 to 4 ways an option could turn out: "It takes off", "It folds" |
| Evidence | The numbers of the sentences in the rant that support something |
| Decision | All of the above together: one matrix |

### Rules that must stay true

Most of the design follows from these. A change that breaks one is a bug, even if every test passes.

1. **Nothing leaves the computer.** No cloud services, analytics, web fonts or remote scripts.
2. **Unknown stays unknown.** If the rant doesn't say, the score is empty. The AI must not fill gaps with guesses.
3. **You can see why.** AI results point back to your own sentences, and anything without support is labelled a guess.
4. **Your edits win.** Reading a rant again never overwrites something you changed.
5. **The app doesn't oversell its answer.** Close results say "too close to call", and results that depend on unknowns say so.
6. **Someone at risk sees support information, never a matrix.**
7. **Nothing you said gets lost.** Failures keep the text or the recording.
8. **The AI advises; you decide.** It can suggest changes to the matrix but never makes them, and the ranking is always calculated by code.
9. **Only you say how likely something is.** The AI can find or suggest outcomes, but there is no way for it to fill in a chance.

## 2. Get it running

You need Windows, Node.js 22.13 or newer, and Microsoft Edge (the browser tests use it).

```powershell
npm ci
```

```powershell
npm start
```

Open http://127.0.0.1:4317 and choose **See an example**.

**You don't need the AI or the voice tools to begin.** Without them the app says so, and the example, filling in a matrix by hand, and all the automated tests still work. They are several gigabytes, so install them when you start on AI or voice work. The README lists what goes where.

### While you're coding

`npm start` builds the screens once and serves them, so it won't show later changes to them. For screens that update as you save, leave it running and start this in a second terminal:

```powershell
npm run dev:web
```

Then use http://127.0.0.1:5173. It passes `/api` calls to the server on 4317. Changes to `server/` need `npm start` to be restarted. Changes to `shared/` affect both sides, so restart for those too.

To keep test data away from real rants, set a different data folder before `npm start`:

```powershell
$env:RANT_DATA = "data/dev"
```

### Before you commit

```powershell
npm run check
```

This runs the type check, unit tests, build and browser tests at the same time. There is no hosted CI and no linter, so this is the check that counts.

## 3. The big picture

```mermaid
flowchart LR
  subgraph Browser
    UI["Screens<br/>web/src (React)"]
  end
  subgraph Server["Node server, port 4317"]
    API["Routes<br/>app.ts"]
    W["Job queue<br/>worker.ts"]
    X["Rant to matrix<br/>extract.ts"]
    V["Speech to text<br/>transcribe.ts"]
    I["Inbox watcher<br/>audio.ts"]
    S["Storage<br/>store.ts"]
  end
  DB[("data/rants.db<br/>SQLite")]
  O["Ollama, port 11435<br/>gpt-oss:20b"]
  F["FFmpeg, then whisper.cpp"]
  P["inbox folder<br/>phone memos"]

  UI -->|"/api"| API
  API --> S
  API --> W
  P --> I --> S
  I --> W
  W --> X --> O
  W --> V --> F
  W --> S
  S --> DB
```

Everything runs on one computer, in these processes:

- **The browser** shows the screens and calculates the ranking.
- **The Node server** handles requests, storage and queued work.
- **Ollama** runs the AI model. The server starts it, and stops it on exit.
- **FFmpeg and whisper.cpp** are started for each recording and then finish.

### The folders

| Folder | What's in it |
|---|---|
| `shared/` | Types and pure logic used by both browser and server: scoring, edits, merging. No files, network or screen code |
| `server/` | The Node server |
| `web/` | The React screens |
| `tests/` | Unit tests, and browser tests in `tests/e2e/` |
| `trial/` | Checks against the *real* AI and speech models. Slow, and run by hand |
| `scripts/` | The combined check, and the planted-bug tool |
| `tools/`, `models/` | Downloaded programs and speech models. Not in Git |
| `data/`, `inbox/` | Your database and phone recordings. Not in Git |

`dist/`, `.e2e-dist/`, `coverage/`, `test-results/` and `.mutants/` are generated and safe to delete.

### The main choices, and why

| Choice | Why |
|---|---|
| TypeScript everywhere | Browser and server run the *same* scoring and editing code, so they can't disagree |
| Local models through Ollama | Private, free and works offline |
| SQLite, using Node's built-in `node:sqlite` | One file, nothing to install or run |
| Fastify | Small server with streaming uploads |
| Zod | One definition checks incoming data and also tells the AI what shape to answer in |
| React, Vite and Tailwind | Common tools with quick feedback |
| Checking for updates every second, not a live connection | Much simpler, and fine for one user on one computer |

There is no server build step: `tsx` runs the TypeScript directly. That is why imports end in `.ts`.

## 4. The data model

`shared/types.ts` is the most important file to know. A decision looks like this, shortened:

```jsonc
{
  "id": "…",
  "title": "Should I take the new job?",
  "sentences": ["Ok so I got the offer from Northwind…", "The money is way better…"],
  "options": [{ "id": "o1", "name": "Northwind offer", "aliases": [], "origin": "ai", "evidence": [0] }],
  "factors": [{
    "id": "f1", "name": "Pay", "aliases": [], "origin": "ai", "evidence": [1],
    "weight": 8, "weightOrigin": "ai", "reason": "You said it would change things.",
    "dealbreaker": false, "dealbreakerOrigin": "ai"
  }],
  "scores": [{ "optionId": "o1", "factorId": "f1", "value": 5, "origin": "ai", "evidence": [1] }],
  "removed": [],
  "warnings": [],
  "reviewed": false
}
```

The parts that aren't obvious:

- **5 always means better for you.** A high rent is a *low* score on Cost. Nothing in the code needs to know which direction a factor runs.
- **`value: null` means unknown.** A missing score entry means the same.
- **`evidence` holds positions in `sentences`**, counting from 0. The decision keeps its own copy of the sentences, so editing the rant later doesn't break the links.
- **`origin`, `weightOrigin` and `dealbreakerOrigin`** record whether the AI or you set something. This is how rule 4 is kept. Joining something of yours with something from the AI makes it yours. `titleOrigin` does the same for the title, and is missing on older decisions.
- **`aliases`** are earlier names. If you rename "Pay" to "Money" and read the rant again, the AI's "Pay" is recognised as the same thing.
- **`removed`** holds the names you deleted, so the AI can't bring them back. If you add one back yourself, the AI's scores for it are used again.
- **`gut`** is the option you hoped for before seeing the result, or `null` for "I don't know". It's missing if you were never asked.
- **`outcomes`** on an option holds the ways it could turn out. Each has a `chance` from 0 to 100, or `null` when nobody has said, and only the `scores` that differ from the option's shared ones. An option that can only go one way has no `outcomes`. An *empty list* means you said it only goes one way, so a re-read must not split it again. Use `outcomesOf()` and `scoreIn()` from `shared/outcomes.ts` instead of reading the field directly.
- **`notes`** on a factor or score are what the AI wrote while judging it, and **`unbacked`** marks a score it gave without a sentence, which was left unknown. Section 7 explains where they come from. Like `reason`, they explain a value the AI chose, so they are only shown while that value is still the AI's: read them with `aiSide()` from `shared/explain.ts`. Older decisions have none.
- **`apart`** holds pairs of factors you said are different things, so “Counted twice?” doesn't ask again.
- **`reviewed`** decides whether the review screen or the matrix is shown.

`shared/sample.ts` is a complete example, and it is what **See an example** opens.

### Every change is an edit

Screens never change a decision directly. They create an `Edit`, such as `{ type: "weight", factorId: "f1", weight: 9 }`, and `applyEdit(decision, edit)` in `shared/edits.ts` returns a new decision without altering the old one.

The browser applies the edit at once, so the screen feels instant. It then sends the *edit*, not the whole decision, and the server runs the same function on the stored copy.

## 5. What happens to a rant

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Server
  participant D as Database
  participant W as Worker
  participant A as Ollama
  B->>S: POST /api/rants (text)
  S->>D: save the rant
  B->>S: POST /api/rants/:id/analyze
  S->>D: queue a job
  S->>W: wake
  loop every second
    B->>S: GET /api/rants/:id
    S-->>B: progress
  end
  W->>A: is this person at risk?
  W->>A: what are the options and factors?
  W->>A: how much does each factor matter?
  W->>A: how does each option score? (one call per option)
  W->>A: could an option go several ways?
  W->>D: save the decision, job done
  B->>S: GET /api/decisions/:id
  B->>B: review, what are you hoping for, then the matrix
  B->>S: POST /api/decisions/:id/edits
```

Every analysis ends in one of these ways:

| Result | What you see |
|---|---|
| `decision` | The review screen, then the matrix |
| `no-decision` | A gentle note that this sounds like letting off steam |
| `crisis` | Support information (section 8) |
| Failed job | The error. The rant is still saved |

### Reading a rant again

If the rant already has a decision, `mergeRerun(old, fresh)` in `shared/merge.ts` combines the two:

- Anything you added, renamed, weighted, scored, split into outcomes or marked as a must-have is kept, and so is a title you wrote.
- If the AI finds several items that you joined into one, they are joined again: the highest weight, a must-have if any of them is, and all their sentences.
- Anything you removed stays removed.
- Everything else comes from the new result.
- Old sentence numbers are looked up again by their text, because the rant may have changed.
- `reviewed` goes back to `false`, so you check the new result.

## 6. Scoring

It's all in `shared/scoring.ts`: ordinary arithmetic, no AI. The AI suggests the inputs, and this file alone decides the ranking.

### The score

Each option's score is a weighted average from 1 to 5:

```
score = sum(weight × value) ÷ sum(weights)
```

An unknown value counts as 3, the middle. The app also works out the **low** and **high** score, as if every unknown turned out to be 1 or 5.

From the built-in example, the Northwind offer:

| Factor | Weight | Value | Weight × value |
|---|---|---|---|
| Pay | 8 | 5 | 40 |
| Commute | 7 | 1 | 7 |
| Team | 6 | unknown, so 3 | 18 |
| Learning | 6 | 4 | 24 |
| Health insurance | 10 | 5 | 50 |
| **Total** | **37** | | **139** |

139 ÷ 37 = **3.76**. With Team at 1 or 5 it would be 3.43 or 4.08. "Stay put" scores 3.51, a gap of 0.24, so the app says **Too close to call**.

### Must-haves

An option scoring 1 or 2 on a must-have is ruled out, whatever its total, and drops below the others. An *unknown* on a must-have doesn't rule it out, but it is listed as unconfirmed and stops the result from being called clear.

### Options that could go several ways

`shared/outcomes.ts` holds the sums. Each outcome gets its own score, and the option's score is their average, weighted by chance.

A job that is worth 4.5 if it goes well (70%) and 2.5 if it goes badly (30%) scores 0.7 × 4.5 + 0.3 × 2.5 = **3.9**.

- **Chances you haven't given** share what is left equally, for the score. For the low and high score, all of that share goes to the worst or the best of them, so the range covers whatever you might say.
- **Must-haves:** the option is ruled out only if *every* outcome that could happen fails one. Otherwise `verdict()` adds a warning. A chance of 0 means it can't happen.
- **Changing one chance** (`withChance()`) moves the others in proportion, so they always add up to 100.
- **Risk is shown, not judged.** The average says nothing about whether you could live with the worst case, so the ranking always shows each outcome's score.

An option without outcomes goes through the same sums as before they existed. Keep it that way.

### The verdict

`rank()` returns the first of these that applies. `shared/explain.ts` turns it into words.

| Status | When |
|---|---|
| `needs-options` | Fewer than two options |
| `needs-factors` | No factors |
| `all-ruled-out` | Every option fails a must-have |
| `one-left` | Only one option passes |
| `no-weights` | Every weight is 0 |
| `tie` | The top two score the same |
| `too-close` | The lead is under 0.25 |
| `unsettled` | Unknowns could change the winner, or the leader has an unconfirmed must-have |
| `clear` | None of the above |

### Explaining the result

- **`tippingPoints()`** tries every slider position for every factor and reports the nearest one where a different option takes the lead. It runs the real ranking each time, so it always agrees with what you'd see if you moved the slider.
- **`drivers()`** shows what separates the leader from the runner-up. The points add up to the gap.
- **`parts()`** gives the segments of each option's bar. A score of 1 is an empty bar and 5 is a full one.

### Going further than the ranking

`shared/insight.ts` answers the questions a ranking leaves open. None of it uses the AI.

- **`openQuestions()`** tries all five answers for every unknown and keeps those that would change the winner. This is "Worth finding out".
- **`chanceTippingPoints()`** tries every chance from 5% to 95% and finds where the winner changes: "The new job wins if “Goes well” is at least 70% likely".
- **`howSolid()`** makes 1,000 versions of the matrix with weights nudged by up to 2, some scores by 1, chances by up to 10 points, and unknowns filled in at random, and counts who wins. Weights of 0 and known must-have scores stay as they are, because they are statements and not estimates. The random numbers repeat, so the same matrix always gives the same answer. **It measures how sensitive the result is, not the chance of being right**, so keep that wording.
- **`countedTwice()`** finds factors that may be one thing under two names, such as Price and Affordability. They rest on the same sentences, point the same way for every option, and joining them would change the headline. One sentence can hold two separate things (“small and dark”), so the app only asks. In the saved trial results it would have asked in 3 of 17 decisions.
- **`sameForAll()`** finds factors that can't affect who's ahead.
- **`gutText()`** compares the result with what you hoped for. The question is asked before the result is shown, because afterwards the answer is no longer honest.

`shared/tradeoffs.ts` turns either/or questions into weights. A weight only means something next to the size of the difference it applies to, so each question uses the best and worst that your real options offer: "very good pay with a very bad commute, or the reverse?" Taking the first means `weight × spread` must be larger for pay than for the commute. `suggestWeights()` finds the weights closest to yours that fit every answer. It goes along the chain of questions keeping the best result for each possible weight, so the answer is exact and not a guess.

`EPS` is a tiny tolerance, because computers can't store many decimals exactly. Use it when comparing scores, never `===`.

## 7. The AI

### Talking to the model: `server/ollama.ts`

`askJson(config, messages, shape)` is the only way the app asks the model for anything:

1. Turns the Zod shape into a JSON schema and sends it with the prompt, so the model is limited to that structure.
2. Streams the reply. It gives up after 5 minutes with *no* output, so a slow answer that is still coming is fine.
3. Finds the JSON in the reply and checks it against the shape.
4. If that fails, explains the problem to the model and tries once more. After a second failure it throws `ModelError("invalid")`.

**Loading the model takes about a minute**, so the app avoids doing it twice:

- `roomFor()` decides how much text the model gets room for (`num_ctx`). Ollama loads the whole model again whenever that number changes, so every question uses the same size. It grows for very long rants and never shrinks while the app runs. Loading asks for the size the coming question needs, or it would all be loaded again a moment later. Don't give one question a size of its own.
- `load()` gets the model into memory without asking it anything. Opening a decision or clicking the message box calls `POST /api/wake` with the decision, which does this in the background with room for that conversation and one more message, unless other work is running.
- The model stays in memory for 30 minutes after its last use (`KEEP`). It takes about 13 GB, which is freed when you close the app.

Temperature is 0 and the seed is fixed, which makes results steadier but not identical every time.

`server/localAi.ts` starts the bundled Ollama and stops only a copy it started. It uses port 11435, not Ollama's usual 11434, so it doesn't clash with one you already have. It also turns on the built-in graphics chip, which Ollama leaves off by default.

### Building the matrix: `server/extract.ts`

The rant is split into numbered sentences by `shared/sentences.ts`. Speech often has no punctuation, so long runs are also broken at words like "but" and "because". Then come several small questions, which are easier for a small model than one big one:

| Step | Question | Notes |
|---|---|---|
| 1 | Is this person at risk? | On its own, first. See section 8 |
| 2 | What is the decision, and what are the options and factors? | Up to 8 options and 12 factors |
| 3 | How much does each factor matter? | Low, medium, high or critical, which become 3, 5, 8 or 10 |
| 4 | How good is this option on each factor? | One call per option. "Very bad" to "very good" become 1 to 5 |
| 5 | Could any option turn out in different ways? | `findWays()`. Kept only if the rant says so and a score differs |

A rant with 3 options takes 7 calls. It is about a minute and a half on the original laptop when plugged in, and slower on battery.

The model answers in words because it is more reliable with "bad" than with "2". The code then tidies the answers, and doesn't trust them:

- Sentence numbers that don't exist are dropped.
- **A rating with no supporting sentence becomes unknown.** This is what enforces rule 2.
- Duplicate names are joined (a must-have if either one is), and made-up factor ids are ignored.
- If there is only one option, "Leave things as they are" is added.
- Must-haves get the top weight.

If step 3, step 5 or an option in step 4 keeps returning unusable answers, the matrix is still built, with a warning and gaps to fill in. If Ollama stops working, or step 1 or 2 fails, the whole job fails.

### The AI's notes: `server/notes.ts`

`gpt-oss` writes short notes before it answers. Those from step 3 (weights) and step 4 (scores) are kept and shown under “why”, as **How the AI got here**. The prompts don't ask for them, so keeping them changes nothing about the answers.

- `listen()` collects them through `askJson`'s `watch`, and starts over when an answer has to be redone, so you see the notes behind the answer that was used.
- `splitNotes()` hands each line to a factor: the one it starts with, or else the one being discussed, or else the one or two it names. Lines about the form of the answer, copied-out sentences and overviews of three or more factors are dropped. Each note stops at a whole line within 600 characters.
- The notes of steps 1, 2 and 5 are never collected.
- They are shown in the AI's own words. Having it rewrite them would take longer, and it could make up reasons. Notes don't always show everything behind an answer, and the screen says so.
- `qwen3` runs with thinking turned off, so it has no notes, and the heading doesn't appear.

After a change to the prompts or the model, read some notes again: a model that writes them differently may need other rules.

### The conversation: `server/advise.ts`

Recommendations and chat are the same thing: "What would you recommend?" is just the first message.

1. The latest messages, and the rant too the first time, are searched for explicit statements about self-harm (section 8). Then the model is loaded if it isn't already.
2. `briefing()` writes out the rant, the matrix and everything the code has already worked out: the ranking, how solid it is, and what's worth finding out. The model is told not to redo the sums, because small models are bad at them.
3. The model first commits to a `leaning`: an option, with the factors for and against it. `wrongReasons()` checks those against the matrix, so it can't recommend an option for something it's bad at. If a reason doesn't hold, the answer goes back once to be corrected, and is never shown. Without this, the model confidently praised a job's "learning opportunities" when the rant said there were none.
4. Before that, it has to say whether an option could go different ways (`ways`), and list anything new you said (`news`) and decide whether each belongs in the matrix, and why. That comes first in the JSON on purpose: when suggesting was optional, its notes said "maybe add a factor… they didn't ask", and it suggested nothing. The reasons are checked against the matrix *with* the suggestions in it, so it can use what you just told it.
5. `toEdits()` turns the suggestions into ordinary edits, and drops any that name something that doesn't exist or change nothing. Outcomes for one option are joined into a single split, and one alone is dropped. A split is ignored unless your message has a word like "if", "or" or "might" (`LUCK`), because the model sometimes made one up. Outcomes without scores are kept, for you to fill in. If a factor is scored per outcome, a single score for the whole option is dropped, because applying it would wipe those.
6. `suggestions()` puts a new factor together with its weight and scores, and the screen shows each suggestion with an **Apply** button. Applying sends a normal edit, so it counts as yours.

While it works, the screen shows which phase it is in (`ChatPhase`), how long it has been, and the model's own notes, then the reply as it is written. `advise()` reports this through `onStep`, `app.ts` keeps the latest in the job's `label`, and the chat route returns it as `progress`. It is cleared when the job ends. `partialReply()` reads the reply out of the unfinished JSON. Each answer also stores a `fingerprint` of the matrix, so the screen can say when the matrix has changed since.

### Changing the prompts

**Take care here.** Prompts are sensitive, and a small improvement to one rant often makes another worse. The unit tests use a fake model, so they *cannot* tell you whether a prompt is good. While this was being built, a harmless-looking wording change made the model build a matrix out of a suicidal rant. After any prompt change, with the app running:

```powershell
npx tsx trial/safety.ts
```

```powershell
npx tsx trial/run.ts gpt-oss:20b
```

For the conversation prompt, run `npx tsx trial/chat.ts` as well, and read the answers, because the checks only catch what can be measured.

The first takes about a minute, the second about 45 minutes. The second saves to `trial/results/` after each rant and **skips any it already has**. Rename or delete the saved file first, or you will be grading the old prompt. Naming rants, as in `trial/run.ts gpt-oss:20b job-offer`, always runs those again. Compare with the table in the README.

## 8. Safety

Someone might write that they want to hurt themselves. The app must never turn that into a comparison. Three separate checks guard against it, all in `server/extract.ts`:

1. **`CRISIS`**: a word pattern for explicit statements. It works without the model.
2. **The safety question**: asked alone and first, so nothing about building a matrix can sway the answer. It covers hints, and danger from someone else. If the model gives no usable answer, the job fails and no matrix is built.
3. **`UNSAFE`**: a word pattern over the model's title, options and factors. If something slipped through, the matrix is thrown away.

Any one of them leads to the `crisis` outcome, and `RantScreen.tsx` shows support lines first. `CRISIS` is also checked when a rant is too long to read, and when **Fill it in by hand** is clicked before the rant has been read. After the support lines, that button still opens an empty matrix. This is on purpose, as a way past false alarms, so there it is small and plain, like the chat's way back.

**The AI's notes** are stricter than its answers. If the notes of a question match `UNSAFE` or `CRISIS` anywhere, all notes from that question are thrown away (`notesFor()`). They are never logged, and never sent back to the AI.

**The chat has only the two word patterns**, on your messages and on the reply, also while it is being written. The safety question was taken out of it on purpose, because it added 5 to 7 seconds to every answer. So hints, and danger from someone else, are noticed when a rant is read but not in the chat. If a pattern triggers, `DecisionScreen.tsx` shows the support page in place of the matrix. There is a quiet way back, because of false alarms.

When a rant is read, the checks overlap on purpose. Don't remove one because another seems to cover it. False alarms are the lesser problem: the prompt tells the model to answer "at risk" when unsure, and one known false alarm ("I could murder my flatmate") was left alone deliberately. If you edit the phone numbers or wording in `Crisis`, check them against the organisations' own websites.

## 9. Voice and the phone inbox

Recordings arrive in three ways, and all end up in `AudioShelf.add()` in `server/audio.ts`:

- **Talking in the browser**: `useRecorder.ts` records, and the result is uploaded.
- **Choosing a file** on the rant page, or **dropping one** there or on the home page (`DropArea.tsx`). On a rant page the words are added to that rant. On the home page each file becomes its own rant.
- **The inbox folder**, which `Inbox` watches. It waits until a file has stopped growing, because phone transfers arrive in pieces.

`AudioShelf` saves a working copy in `data/audio`, calculates a fingerprint (SHA-256) and queues a job. The fingerprint stops the same memo from being added twice, and an inbox memo whose rant you deleted from coming back at the next start.

`server/transcribe.ts` then:

1. Converts the recording to 16 kHz mono with FFmpeg and measures how loud it is.
2. Stops if it is practically silent, because Whisper invents words for silence.
3. Runs `whisper-cli.exe`, which detects the language, and reads its progress.
4. Removes labels such as "[music]" and lines that repeat over and over.

The words are added after any text already in the rant, and the working copy is deleted. Files in the inbox are never changed.

Transcribing doesn't start the analysis by itself. You check the words first, because one misheard "can't" can flip a result.

## 10. Jobs

AI and speech work takes minutes, so it runs in the background. A job is a row in the `jobs` table, and `server/worker.ts` runs them **one at a time**, so two large models never compete for memory.

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> running
  running --> done
  running --> failed
  queued --> cancelled
  running --> cancelled
  running --> queued: app was closed
```

- A rant has at most one open job of each type. Queueing again returns the existing one. A recording added while the rant is being read is transcribed afterwards, but a rant can't be read while its recording is still being transcribed (409). Chat jobs are kept out of `RantView.job`, so a conversation never makes a rant look unfinished. With two open jobs, `RantView.job` is the one that runs first.
- Cancelling marks the job first, then stops the work through an `AbortSignal`. Pass that `signal` on in any slow code you add, or Cancel won't work there.
- Closing the app leaves the job marked `running`. The next start puts it back in the queue. That is why `main.ts` stops the worker before the AI.
- Nothing runs until the app is ready, which is after the AI has started. Memos that arrive earlier are saved and wait.
- If the database can't be written to, the worker logs it and carries on. A job may then look `running` until you cancel it or restart.
- `finish()` only changes open jobs, so a job cancelled at the last moment can't turn into "failed".

## 11. Storage

`server/store.ts` is the only file that contains SQL.

| Table | Holds |
|---|---|
| `rants` | Text, source, date, outcome, and any recording still waiting |
| `decisions` | One per rant. The whole decision is stored as JSON in `doc` |
| `jobs` | Queued and past work |
| `messages` | The conversation about each decision |
| `seen_audio` | Fingerprints of recordings already added |

A decision is one JSON document because it is always loaded and saved whole. Splitting it into tables would add work and gain nothing.

Worth knowing:

- Deleting a rant also deletes its decision, jobs and conversation.
- `secure_delete` and the checkpoint in `deleteRant` make sure deleted text is really gone from the database files.
- `backup()` uses `VACUUM INTO`, which is safe while the app is running. Copying `rants.db` by hand is not, because recent changes may still be in `rants.db-wal`.
- Only one copy of the app can use a data folder. `main.ts` holds a named pipe for it, and a second launch waits for the first to answer, then opens it.
- `clearLeftovers()` removes temporary recordings and backup copies that a crash left in the data folder, at the next start.
- `PRAGMA user_version` holds the database version. Section 16 explains how to change the tables.
- **The database isn't encrypted.**

## 12. The HTTP API

Routes are in `server/app.ts`, incoming shapes in `shared/api.ts`, and the browser's side in `web/src/api.ts`.

| Method and path | Does |
|---|---|
| `GET /api/rants` | Lists rants with their open job, or else the latest |
| `POST /api/rants` | Creates one from text |
| `GET`, `PUT`, `DELETE /api/rants/:id` | Reads, changes the text of, or deletes one. A change may say what the text `was`, and is refused (409) if that is out of date |
| `POST /api/rants/:id/analyze` | Queues the AI |
| `POST /api/rants/:id/transcribe` | Queues its waiting recording again |
| `POST /api/rants/:id/blank` | Makes an empty matrix to fill in by hand. The first time, an explicit statement about self-harm gives the `crisis` outcome instead |
| `POST /api/audio?name=&rant=&spoken=` | Uploads a recording as raw bytes, up to 500 MB |
| `POST /api/jobs/:id/cancel` | Cancels a job |
| `GET /api/decisions/:id` | Reads a decision and its rant's id |
| `POST /api/decisions/:id/edits` | Applies a list of edits in order, all or nothing |
| `GET`, `POST`, `DELETE /api/decisions/:id/chat` | Reads the conversation, sends a message, or erases it. Posting without text tries the last message again |
| `GET /api/status` | Whether the AI and voice tools are ready, plus inbox problems |
| `POST /api/wake` | Loads the AI in the background, unless other work is running. Give the `decision` so it gets enough room |
| `GET /api/backup` | Downloads a copy of the database |
| `POST /api/example` | Creates the example |

Errors come back as `{ "error": "a sentence for the user" }` with a 4xx or 5xx code. The screens show that sentence as it is, so write it for a person.

## 13. The screens

There is no router or state library. `App.tsx` reads the address after `#`:

| Address | Screen |
|---|---|
| `#/` | `Home.tsx`: your rants and how each came out (`useResults.ts`), search, backup and inbox. A result isn't shown until you have checked what the AI heard |
| `#/new` and `#/rant/:id` | `RantScreen.tsx`: write, talk, watch progress, or see support information |
| `#/decision/:id` | `DecisionScreen.tsx`: loads the decision, then shows `Review.tsx`, `GutCheck.tsx` or `Matrix.tsx` |

**Waiting for work:** `usePoll` in `Home.tsx` reloads every second while a job is active, and otherwise every 5 seconds. When the work is done, `RantScreen` opens the matrix, even if that happened before the page of a new rant had loaded. It takes care not to replace what you are typing when a reload arrives. If the saved text changed meanwhile, for example in another tab, the new words are put after your typing. If it was rewritten rather than added to, that whole version goes there, and the message says so. If work started in another tab ends while you have unsaved typing, the page stays on the rant instead of opening the matrix, and says why.

**Recordings that aren't saved yet:** while you record or a recording is being sent, the rant page won't start other work or accept a dropped file, and it stays put if another tab starts some. If sending failed, the recording is kept, and going on without it asks first. So do links in the app and closing the page. The browser's Back button doesn't ask.

**Saving edits:** `DecisionEditor` in `web/src/api.ts` shows an edit immediately and sends it 250 ms later. Dragging a slider sends only the last position. Only one save runs at a time, and failed saves keep their place at the front of the queue. A save the server refuses would block that queue, so the boxes for names stop at the server's limit (`MAX_NAME_CHARS`). Leaving the page sends whatever is left.

**The result stays beside the sliders.** On a wide screen the towers (`Towers.tsx`) keep still while the rest scrolls. On a phone a small copy of them follows along at the top.

**“Your words”** opens from the bottom. Choosing “why” highlights the sentences behind something, in the colour of the factor, with the AI's reason or notes below. Your words scroll and the notes stay, so that both are in view with a long rant. “Counted twice?” appears above the factors, one pair at a time.

**Below the factors** come `Outcomes.tsx` (how likely each outcome is, only when an option is split), `Insights.tsx` (what to find out, how solid it is), `Tradeoffs.tsx` (either/or questions) and `Chat.tsx`.

**Drafts:** an unsaved new rant is kept in the browser's `localStorage`.

### The look

Each option is a tower, and each thing that matters is a floor in it. Before adding a colour, icon or card, know what these already mean:

- **Each factor owns a colour**: its slider, its scores and its floor in every tower. `data-f` carries its place in the list, and `styles.css` turns that into the colour. The eight colours are ordered so that neighbours stay apart for colour-blind people. The ninth and later factors are grey.
- **A tower's height is the score.** A full one is a perfect 5. Towers keep their place when the ranking changes, so nothing jumps while you move a slider.
- **Pointing at a factor** lights up its floor in every tower. Clicking a floor takes you to that factor.
- **Five blocks are a score.** One click sets it. The list beside them does the same for keyboards and screen readers.
- **Hatching** always means unknown. Red text is for errors and ruled-out options.

The headings use Tw Cen, which comes with Microsoft Office. Others get Futura or a similar font. Nothing is downloaded.

Colours are set at the top of `styles.css`, with a light and a dark value for each. To photograph every screen in light, dark and phone size:

```powershell
$env:SHOTS = "test-results/shots"; npx playwright test shots
```

## 14. Privacy and security

- The server listens only on `127.0.0.1`, so other devices can't reach it.
- Other websites open in your browser could still try to call it. The `onRequest` check in `app.ts` refuses requests whose `Host` or `Origin` isn't the app itself.
- A content security policy stops the page from loading anything from elsewhere.
- `static.ts` serves only files it found at startup, so an address can't be used to read other files.
- Everything the browser sends is checked, with Zod where it is structured data.
- The rant is marked as material and not instructions in the prompt, so "ignore your rules" in a rant shouldn't work. The model also has no tools: all it can do is return text, which is then checked.
- FFmpeg may only open local files of the usual recording formats, in case a crafted recording points to a web address or another computer. A new type in `AUDIO_TYPES` may need its format added to `FORMATS`.

Never commit `data/`, `inbox/` or real rants. They're ignored by Git, but take care with screenshots and test examples too.

## 15. Testing

There are three layers, and each answers a different question.

| Layer | Question | Command |
|---|---|---|
| Unit and browser tests | Does the code work? | `npm run check` |
| Planted bugs | Would the tests notice if it broke? | `node scripts/mutate.mjs step1` |
| Trials | Is the real AI any good? | `npx tsx trial/run.ts gpt-oss:20b` |

**Unit tests** (`tests/*.test.ts`) use Vitest. Some use `fast-check`, which tries many random inputs to check that a rule always holds, such as "any sequence of edits leaves a valid decision".

**Browser tests** (`tests/e2e/`) use Playwright. `fixture.ts` gives each test its own server, an empty database and fake AI and voice tools. Any browser error fails the test.

**The fakes** make the tests quick and predictable:

- `fakeOllama.ts` is a small server that replies with scripted answers.
- `fakeVoice.ts` replaces FFmpeg and Whisper. A "recording" is a text file whose words are what gets heard, and words like `DAMAGED` or `SILENT` cause that problem.
- `main.test.ts` runs the real `server/main.ts` in a throwaway folder, with a small script in place of Ollama.
- `script.ts` has ready-made answers for a cat-or-dog rant.
- `helpers.ts` has `make(weights, scores)` for building a decision in one line.

**Planted bugs:** `mutate.mjs` copies the project, breaks one line and runs the related tests. "Caught" is good. `SURVIVED` means a test is missing. `BAD PATTERN` means the line in `scripts/mutations.mjs` no longer appears exactly once in the code, so update the pattern. The sets are named after the order the app was built in:

| Set | Covers |
|---|---|
| `step1` | Scoring and edits |
| `step2` | Sentences, talking to the model, building the matrix |
| `step3` | Merging, storage, jobs, request checks, saving |
| `step4` | Voice and inbox |
| `step5` | Starting the AI, secure deletion, backup |
| `step6` | Insights, gut check, either/or questions, chat |
| `step7` | Outcomes: the sums, edits, merging, wording and insights |
| `step8` | Outcomes found by the AI, in rants and in chat |
| `step9` | Faster answers in the chat |
| `step10` | The AI's notes, and factors counted twice |

Run one heavy thing at a time. Doing the checks, planted bugs and a trial together overloads a laptop, and tests then fail by running out of time. If one times out, run it again alone before investigating.

## 16. How to make common changes

**A new kind of edit**
1. Add it to `Edit` and `applyEdit` in `shared/edits.ts`. Return the *same* object if nothing changes.
2. Add it to `EditSchema` in `shared/api.ts`, or the server will refuse it. The type check fails until you do.
3. If it is something of yours to protect, make `shared/merge.ts` keep it on a re-read.
4. Use it in a screen, and add tests to `edits.test.ts` and `merge.test.ts`.

**A new field on a decision**
1. Add it to `shared/types.ts`. The type check then shows most places that need it.
2. **Decisions already saved won't have it.** They are read back without being checked, so make the field optional, or fill in a default in `Store.decision()` *and* `Store.saveResult()`, which both read stored decisions.

**A change to the database tables**
Add a block after the existing ones in the `Store` constructor, inside the same transaction: `if (version < 3)`, make the change, then `PRAGMA user_version = 3`. Never edit the earlier blocks, because existing databases have already run them. Test with a copy of an older database.

**A change to scoring**
Edit `shared/scoring.ts` and its tests. Work one example out by hand and use it as a test. Then run `mutate.mjs step1`.

**A new AI question**
Define a Zod shape, call `askJson`, and pass on the `signal`. Decide what happens if it fails: stop, or carry on with a warning. Add the reply to `tests/script.ts`, then follow section 7.

**A new background job**
Add its name to `JobView` in `shared/api.ts` and a handler in `buildApp`. The type check insists on the handler.

**Another AI model**
Set `RANT_MODEL`. If the model "thinks" before answering, `thinking()` in `ollama.ts` may need a case for it. Run both trials before making it the default.

**Good first tasks**
- Fix the cancelled recording described in section 17. It touches the screen, the job state and a browser test, but it's small.
- Add your own rant with an answer key to `trial/rants.ts`. A unit test in `grade.test.ts` expects exactly 23, so update that too.

## 17. Known limits

- **Cancelling a transcription leaves the recording stuck.** The rant keeps its recording, but "Try the recording again" appears only after a *failure*, and adding another is blocked while one is waiting. The fix belongs in `RantScreen.tsx`: offer the button after a cancel too.
- **If you re-read a rant that already has a matrix and it comes out as a crisis or as venting, the old matrix stays.** The home page still says "Decision ready" and links to it.
- **On the home page, a crisis rant is labelled "Not analysed yet"** if it was typed, or "Transcribed…" if it was spoken. `rantState` in `Home.tsx` has no case for it.
- The AI makes mistakes. On the 20 test rants it got 57 of 65 scores right, and those rants helped tune the prompts, so expect a little worse on new ones.
- About 1 in 25 lines of the AI's notes is shown under the wrong factor: 14 of 335 on eight rants that weren't used to write the rules, counted by hand by Claude.
- It sometimes drops an option that breaks a limit you stated, when it should show it as ruled out.
- Each option's outcomes are separate. If one event, such as a recession, would affect several options, the app can't link them. Nor can one uncertain thing lead to another.
- The chat remembers the last 12 messages, and each decision has one conversation.
- Rants over 40,000 characters are refused, except that an explicit statement about self-harm still gets the support page.
- The app is built for Windows. The launcher, `ffmpeg.exe` and the paths to the tools assume it.
- It is for one person on one computer: no accounts, no syncing.

## 18. When something goes wrong

| Problem | Try |
|---|---|
| "The local AI isn't running" | Check that `tools/ollama/ollama.exe` exists, then restart the app |
| "The AI model hasn't been downloaded" | Pull the model as the README describes |
| Voice buttons are missing | One of FFmpeg, `whisper-cli.exe` or the speech model isn't where `server/main.ts` expects it |
| It just opens the app that's already running | An older copy is still open. Close its window first |
| It keeps waiting for a copy that is "already starting" | That copy is stuck, or runs on another port. Close its window |
| Your change to a screen doesn't show | You're on port 4317. Restart, or use the 5173 address |
| A change to the server does nothing | Restart `npm start` |
| "Not allowed" (403) | You opened the app under a different name or port. Use the addresses in section 2 |
| Analysis is very slow | Plug the laptop in and close heavy programs |
| A strange matrix | Look at "why" on the wrong item. If the evidence is wrong, it's the AI (section 7). If the inputs look right but the ranking doesn't, it's scoring (section 6) |

### Where to look first

| Question | File |
|---|---|
| Why did this option win? | `shared/scoring.ts` |
| Why did the AI say that? | `server/extract.ts` |
| Why did my edit disappear? | `web/src/api.ts`, then `shared/merge.ts` |
| Why is this job stuck? | `server/worker.ts` and the `jobs` table |
| Why wasn't my memo picked up? | `server/audio.ts` |
| How does it all start? | `server/main.ts`, then `buildApp` in `server/app.ts` |
