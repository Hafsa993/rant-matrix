# Rant Matrix

Rant about a decision, by voice or typing. Get back your options, what matters to you, and sliders to weigh it up.
Everything runs on this computer: no accounts, no cloud, and it works offline.

![A job decision shown as three towers. As the weight of Pay goes down and up, the towers change height and the lead changes. Choosing “why” shows the sentence behind the weight.](docs/demo.gif)

Each option is a tower, and each thing that matters is a floor in it. Striped floors are things you don't know yet. To try it yourself, choose **See an example** on the home page.

## Use it

Double-click **Start Rant Matrix.cmd**. Your browser opens at http://127.0.0.1:4317. Close the black window to stop.

For a desktop icon, double-click **Add Desktop Icon.cmd** once. Do it again if you move this folder.

- **Type or talk** on the New rant page, or drop a voice memo file on the page. On the home page you can drop several at once.
- **From your phone:** send voice memos to the `inbox` folder, for example with LocalSend with its save folder set to `inbox`. They appear on the home page. Originals are never changed.
- **Check the transcript**, build the matrix, confirm what the AI heard, say which option you're hoping for, then move the sliders.
- **Worth finding out** shows which gaps could change the winner. **Check your weights** asks either/or questions and suggests weights that match your answers.
- **Choose “why”** on a weight or score to see your own words behind it, and how the AI got there. Its notes are short and don't always show everything.
- **Counted twice?** appears when two things that matter to you may really be one, and that would change the result.
- **If an option could go different ways**, such as a job that might not work out, split it into 2 to 4 outcomes, choose “depends” under the scores that change, and say how likely each one is. The ranking uses the average and shows the worst case beside it. If you don't know how likely, leave it: the app tells you when that could change the winner.
- **Get the AI's recommendation**, then argue with it or tell it something new. It can suggest changes to the matrix, but nothing changes until you click Apply.

An unknown score counts as 3. An option scoring 1 or 2 on a must-have is ruled out. If that happens in only some of its outcomes, you get a warning instead.

The AI can miss things or mark a must-have you didn’t mean, so give the review screen a quick look. If a rant sounds like you may be in danger, the app shows support lines instead of a matrix.

## Your data

- Everything is in `data/rants.db`. **Save a backup** on the home page downloads a copy. To restore, stop the app, delete `data/rants.db-wal` and `data/rants.db-shm` if they exist, and replace `data/rants.db` with the copy.
- Working copies of recordings are deleted once transcribed. Deleting a rant erases its text from the database, but not from backups or from the `inbox` folder.
- The database isn't encrypted. Turn on Windows device encryption if other people use this computer.

## Setting up on another computer

Needs Windows and Node.js 22.13 or newer. These are too large for Git:

| What | Where it goes |
|---|---|
| [Ollama](https://github.com/ollama/ollama/releases) `ollama-windows-amd64.zip` | unpack into `tools/ollama` |
| `tools\ollama\ollama.exe pull gpt-oss:20b` (while the app is running, with `OLLAMA_HOST=127.0.0.1:11435`) | your user folder |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp/releases) `whisper-bin-x64.zip` | program files into `tools/whisper` |
| [ggml-small-q5_1.bin](https://huggingface.co/ggerganov/whisper.cpp) | `models` |
| [FFmpeg](https://github.com/GyanD/codexffmpeg/releases) `ffmpeg.exe` | `tools` |

Settings, as environment variables: `RANT_MODEL`, `OLLAMA_URL`, `WHISPER_MODEL` (path to another speech model; the larger `ggml-large-v3-turbo-q5_0.bin` is slower but may suit accents better), `RANT_INBOX`, `RANT_DATA`, `PORT`.

## Development

New to the code? Start with [ARCHITECTURE.md](ARCHITECTURE.md).

| Command | Does |
|---|---|
| `npm run check` | types, unit tests, build and browser tests, all at once |
| `node scripts/mutate.mjs step1` (to `step10`) | plants bugs and checks the tests catch them |
| `npx tsx trial/run.ts gpt-oss:20b` | runs 23 answer-keyed rants through the real AI (start the app first; about 45 minutes) |
| `npx tsx trial/ways.ts` | checks the real AI splits only the options that could go different ways (about 5 minutes after `trial/run.ts` has saved its results) |
| `npx tsx trial/safety.ts` | checks the real AI recognises people at risk (run it after any change to the AI instructions) |
| `npx tsx trial/chat.ts` | has short conversations with the real AI and checks its answers |
| `npx tsx trial/voice.ts` | compares speech models on spoken rants |
| `SHOTS=<folder> npx playwright test shots` | photographs every screen for a design review |
| `DEMO=docs/demo.gif npx playwright test demo` | records the demo above again, from the built-in example |

### Which AI model

Both ran the same 20 rants on 23 December 2026, before options could have outcomes. The instructions were tuned on some of these rants, so expect real ones to go a little worse, and results vary between runs.

| | gpt-oss:20b (default) | qwen3:8b |
|---|---|---|
| Decision, venting or crisis told apart | 20 of 20 | 18 of 20 |
| Options found | 37 of 38 | 38 of 38 |
| Factors found | 43 of 47 | 46 of 47 |
| Scores right | 57 of 65 | 48 of 65 |
| Typical time, plugged in | 88 s | 65 s |

qwen3:8b misses less but more often scores things backwards. To try it, set `RANT_MODEL=qwen3:8b`.

## Licence

[MIT](LICENSE). The AI models and tools you download separately have their own licences.
