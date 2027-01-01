# Rant Matrix

Rant about a decision, by voice or typing. Get back your options, what matters to you, and sliders to weigh it up.
Everything runs on this computer: no accounts, no cloud, and once set up it works offline.

![A job decision shown as three towers. As the weight of Pay goes down and up, the towers change height and the lead changes. Choosing “why” shows the sentence behind the weight.](docs/demo.gif)

Each option is a tower, and each thing that matters is a floor in it. Striped floors are things you don't know yet.

## Get started

You need Windows and [Node.js](https://nodejs.org) 22.13 or newer.

1. **Download it:** choose **Code → Download ZIP** at the top of this page and unpack it, or run `git clone https://github.com/Hafsa993/rant-matrix.git`.
2. **Start it:** double-click **Start Rant Matrix.cmd** in that folder. Windows may ask first, because it was downloaded. The first start needs the internet and takes longer. Your browser then opens at http://127.0.0.1:4317. Close the black window to stop.
3. **Look around:** choose **See an example** on the home page, or type a rant and choose **Fill it in by hand**. Both work without the AI.

For a desktop icon, double-click **Add Desktop Icon.cmd** once. Do it again if you move the folder.

### Add the AI

This lets the app read your rants and talk them through. The downloads come to about 16 GB, and the AI uses about 13 GB of memory while it runs. It was built and tested on a laptop with 32 GB and no separate graphics card, where reading a rant takes a minute or two.

1. Download `ollama-windows-amd64.zip` from [Ollama's releases](https://github.com/ollama/ollama/releases/latest) and unpack it into `tools\ollama`, so that `tools\ollama\ollama.exe` exists.
2. Close Rant Matrix and start it again.
3. While it runs, open PowerShell in the folder and download the model:

```powershell
$env:OLLAMA_HOST = "127.0.0.1:11435"
.\tools\ollama\ollama.exe pull gpt-oss:20b
```

With less memory, try the smaller `qwen3:8b` (5 GB): pull that instead, run `setx RANT_MODEL qwen3:8b`, then close Rant Matrix and start it again. [How the two compare](#which-ai-model).

### Add voice

This lets you talk instead of type. It needs about 300 MB. Create the `tools\whisper` and `models` folders if they aren't there.

| Download | Put it here |
|---|---|
| `whisper-bin-x64.zip` from [whisper.cpp's releases](https://github.com/ggml-org/whisper.cpp/releases). The newest entry may not have it, so look in the next one down | `whisper-cli.exe` and all the files beside it go in `tools\whisper` |
| [ggml-small-q5_1.bin](https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin) | `models` |
| `ffmpeg-…-essentials_build.zip` from [FFmpeg for Windows](https://github.com/GyanD/codexffmpeg/releases/latest) | `ffmpeg.exe`, from its `bin` folder, goes in `tools` |

Then start Rant Matrix again.

## Use it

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

## Settings

All optional, as environment variables:

| Name | What it changes |
|---|---|
| `RANT_MODEL` | the AI model |
| `OLLAMA_URL` | use an Ollama that is already running, such as `http://127.0.0.1:11434` |
| `WHISPER_MODEL` | path to another speech model. The larger `ggml-large-v3-turbo-q5_0.bin` is slower but may suit accents better |
| `RANT_INBOX`, `RANT_DATA` | where voice memos arrive, and where your rants are kept |
| `PORT` | the number at the end of the address, normally 4317 |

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
