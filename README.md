<p align="center">
  <img src="assets/banner.png" alt="readalong" width="800">
</p>

<h3 align="center">Listen to Claude Code's replies while you read them.</h3>

<p align="center">
  Press play under a reply to hear it. The sentence being read is highlighted, so you can follow
  along in the text. Everything runs on your computer, so nothing is sent online and no Claude
  tokens are used.
</p>

<p align="center">
  Made for English. Some other languages are read too: see <a href="#languages">Languages</a>.
</p>

<p align="center">
  Windows · macOS · Linux &nbsp;|&nbsp; MIT
  <br>
  <a href="#install">Install</a> · <a href="#how-to-use-it">How to use it</a> · <a href="#languages">Languages</a> · <a href="#settings">Settings</a> · <a href="#what-runs-on-your-computer">What runs on your computer</a> · <a href="#if-something-goes-wrong">Help</a>
</p>

https://github.com/user-attachments/assets/76444693-7ebb-4487-913f-2472cd2c63d1

## Install

Before you start, check that you have:

- **An up-to-date Claude Code** on Windows, macOS or Linux.
- **Git**, because Claude Code downloads plugins from GitHub with it. Run `git --version` to check.
  [Without Git](#without-git), you can still install from a download.
- **Room for the voice.** It is a one-time download of about 400 MB and takes about 800 MB on disk.
  While it runs, it uses about 800 MB of memory.

**In a terminal**, run this command inside Claude Code:

```
/plugin install readalong --marketplace ibouftini/readalong
```

**In VS Code**, the Claude Code extension installs plugins from a menu:

1. Type `/` and pick **Manage plugins**.
2. Under **Marketplaces**, enter `ibouftini/readalong` and press **Add**.
3. Under **Plugins**, install readalong.

Then start a new Claude Code session. A play button now appears under each reply. The first time
you press it, readalong asks to download the voice. On a good connection this takes a minute or
two, and you can keep working meanwhile. The reply is read as soon as the download finishes.

**With the setup script**, the plugin and the voice are installed together. The script then plays
a test sentence, so you know it works:

```bash
git clone https://github.com/ibouftini/readalong
sh readalong/setup.sh                                                     # Linux, macOS
powershell -ExecutionPolicy Bypass -File readalong\setup.ps1              # Windows
```

Add `--voice-only` to install only the voice.

### Without Git

Download the source code zip of the
[latest release](https://github.com/ibouftini/readalong/releases/latest) and unzip it. Rename the
folder to `readalong`, then run the setup script from it as shown above. Claude Code reads the
plugin from that folder, so keep it where it is. To update, unzip the next release into the same
folder and start a new Claude Code session.

To install Git instead:

- **Windows:** run `winget install --id Git.Git -e` in a terminal, or download it from
  [git-scm.com](https://git-scm.com/download/win). Then restart VS Code or the terminal, so Claude
  Code finds it.
- **macOS:** run `xcode-select --install`. Git comes with Apple's command line tools.
- **Linux:** use your package manager, for example `sudo apt install git`, `sudo dnf install git`
  or `sudo pacman -S git`.

Without Git, installing from `/plugin` or the VS Code menu fails with the message
`Executable not found in $PATH: "git"`.

### Systems

Nothing else has to be installed beforehand. The install downloads
[uv](https://docs.astral.sh/uv/), which sets up the exact Python version and packages the voice was
tested with. This copy of Python is kept apart from any Python you already have. The voice runs on:

- Windows 10 and 11 (x64, and ARM through Windows 11's x64 emulation)
- macOS 13 or later (Apple silicon and Intel)
- Linux (x64 and ARM), where the sound is played by PipeWire, PulseAudio, ALSA or FFmpeg,
  whichever you have

### Remove it

To remove readalong, uninstall the plugin. In a terminal, run:

```
/plugin uninstall readalong@readalong
```

(`readalong@readalong` means the readalong plugin from the readalong marketplace.)

In VS Code, type `/`, pick **Manage plugins**, then uninstall readalong under **Plugins**. If you
used the setup script, run it again with `--uninstall` from the same place:
`sh readalong/setup.sh --uninstall`, or `readalong\setup.ps1 --uninstall` on Windows. This also
removes the marketplace.

Everything the install added sits in one folder, `~/.claude/plugins/data/readalong-readalong`,
which Claude Code deletes together with the plugin. If the voice is running at that moment, it
stops within a few seconds. The only other files it makes are short sound clips in your temporary
folder, which it deletes when it stops. readalong never changes your shell settings, installs
system packages, or adds anything that starts with your computer.

Two things stay because you added them yourself: the marketplace entry in Claude Code (under
**Marketplaces** in `/plugin`), and the cloned folder if you used the setup script.

## How to use it

- **Follow along.** The sentence being read is highlighted, and the text not read yet is dim. To
  light up each word as it is spoken, pick **Word** under Follow in the gear menu. To turn the
  dimming off, pick **Plain** under Unread.
- **Player.** Under the reply, you can go to the previous or next sentence, pause, stop, and set the
  speed from 0.5x to 2x. Changing the speed restarts the current sentence.
- **Long replies.** A reply too tall for the screen is shown ten lines at a time while it is read.
  Whole lines move up as the reading goes on, so the sentence being read stays in view. ▲ and ▼ show
  that there is more above or below. **Show the whole reply** in the player turns this off, and
  readalong remembers that choice.
- **Auto-read.** Turn it on in the gear menu to have each answer read when Claude finishes it. A
  soft chime plays first.
- **Voices.** Heart (American woman), Emma (British woman) and Michael (American man) are three of
  the English voices of Kokoro, the voice model readalong uses. Each one says hello when you pick
  it. Changing the voice restarts the current sentence.
- **Highlight.** The gear menu sets a marker or an underline, in one of six colours. `/readalong`
  also takes a custom colour as a hex code.
- **What is read.** File paths, line numbers, dates, units and simple maths are read as words.
  Code blocks, tables, equations on their own lines (`$$ … $$`) and web addresses are skipped. Links
  are read by their text.
- **Microphone.** Sending a message stops the reading. A program that starts using your microphone,
  for dictation or a call, pauses it, and play goes on from the same sentence. An answer that
  finishes during that time is not read automatically, but its play button still works. On macOS
  14.2 or later, Siri listening for "Hey Siri" does not count, nor does talking to Siri. Apple's own
  dictation does; during it, automatic reading is held for a minute at most, so an answer that
  finishes later in a long dictation may be read while macOS mutes it. To have it read on whatever
  records, open **Advanced** in the gear menu and pick **Ignore** under Microphone.
- **Several sessions.** If Claude Code is open in several projects, two answers are never read over
  each other. An answer that finishes during another reading only plays its chime.

### In a terminal

The buttons under a reply work only in Claude Code's fullscreen layout. In the classic layout,
mouse clicks never reach a plugin. Claude Code may pick either layout for each session, so type
`/tui fullscreen` once to keep the same one. Claude Code then restarts the session in that layout
and keeps the conversation.

In both layouts, the keyboard works too. Type a letter and press Enter:

- `r` reads the last answer.
- `b` goes back, `p` pauses or resumes, `n` skips ahead and `s` stops. In a long reply, `w` switches
  between the ten-line window and the whole reply. The player shows these letters while it reads.
- These one-letter messages go to readalong only, and Claude Code shows a short note about it. A
  longer message goes to Claude as usual and stops the reading.

`/readalong` opens a panel with the same controls, the speed, all the settings and the voice's
status. You can also stop the voice there with `x`. Move with Tab or the arrow keys, select with
Enter, close with Esc. In the fullscreen layout, it opens beside the conversation when the window
is at least 110 columns wide.

A long reply being read in a terminal:

<img src="assets/terminal-reading.png" alt="A reply being read in a terminal: the player with its letters, the sentence being read marked and the rest dim, in a window with ▲ and ▼" width="760">

The `/readalong` panel during a reading:

<img src="assets/terminal-panel.png" alt="The /readalong panel while a reply is read: its controls and the sentence being read, then the speed, auto-read, chime, voice, highlight, follow, unread and colour settings, and the voice's status" width="760">

## Languages

readalong is made for English. When a reply changes language, each sentence is read in the
language it is written in, with nothing to set up.

How a language sounds depends on whether Kokoro has a voice for it:

| Languages | Read by |
|---|---|
| English | the voice you picked: Heart, Emma or Michael |
| French, Spanish, Italian, Portuguese (Brazil), Hindi | a native voice for that language. If you picked Michael, it is a man's voice, except in French, where Kokoro has only a woman's voice. |
| German, Dutch | the voice you picked, using German or Dutch pronunciation. Kokoro has no voice for these languages, so you will hear an English accent. |

**Some languages are not read yet:** Japanese, Chinese, Korean, Russian, Greek, Arabic, Hebrew and
Thai. Another language's voice would be hard to understand, so the play button explains this
instead. It then offers to read the parts of the reply in other languages.

<details>
<summary><b>How readalong picks the language of a sentence</b></summary>

- **When in doubt, it stays in English.** A sentence switches language only when its words clearly
  belong to another one. Names (La Liga) and borrowed words (faux pas, déjà vu) stay in English. A
  very short sentence, like "Done." or "Parfait.", keeps the language of the sentences around it.
- **A quote in another language is read in that language.** When an English sentence quotes a
  French error message ("le fichier est introuvable"), the French voice reads the quote and yours
  reads the rest. This works for any quotation marks, parentheses, brackets, bold and italics, as
  long as the quote has three words or more.
- **English inside another language keeps the sentence's voice.** In a French sentence, an English
  error message or button name (« Cannot read properties of undefined », **Save all changes**) is
  read by the French voice with English pronunciation.
- **A sentence can change language after a comma.** In "She whispered, c'est plus facile que tu ne
  le crois", the first part is read in English and the second in French.
- **Translations are read in their language.** In a line such as "French: Fichier introuvable", the
  label is read in English and the translation in French. A heading that names a language, like
  "### German", does the same for the lines under it. When the words after the label are English
  ("French: done"), they stay English.
- **Equations and code are always read in English**, whatever the language of the sentence.
  `$x^2 = 4$` is read "x squared equals 4", and "v = d / t", written without `$`, is read "v equals
  d over t". Dates, units and file paths follow the sentence's language instead, as in "15 de
  noviembre de 2026".
- **English words in French or Italian** are pronounced the way French or Italian speakers say
  them, as with "stress" or "design".

</details>

## Settings

The gear menu and `/readalong` cover the settings you will change most. All of them are also in
`/config` in Claude Code. If you change a setting there after picking it in the menu, the `/config`
value is the one used.

| Setting | Default | What it does |
|---|---|---|
| `speed` | `1` | Starting speed, from 0.5 to 2 |
| `highlight` | `marker` | `marker` behind the sentence, `underline`, or `off` |
| `follow` | `sentence` | Highlight the whole `sentence`, or each `word` as it is spoken |
| `unread` | `dim` | While a reply is read, draw the text not read yet `dim`, or leave it `plain` |
| `highlightColor` | `yellow` | `yellow`, `orange`, `red`, `green`, `teal`, `blue`, or `custom` |
| `customColor` | | With `custom`: a hex code, `#RRGGBB` or `#RGB`, such as `#FFB3C7` |
| `autoRead` | `false` | Read each answer when Claude finishes it |
| `chime` | `true` | Play a chime before an answer is read automatically, or when an answer is ready while another session's is being read |
| `micPause` | `true` | Pause the reading when a program starts using your microphone, and read no answer automatically meanwhile |
| `player` | `auto` | The program that plays the sound. `auto` uses the system's own; on Linux, the first of `pw-play`, `paplay`, `aplay`, `ffplay` that works |
| `voice` | `heart` | The English voice: `heart`, `emma`, `michael`, or `other` |
| `otherVoice` | | With `other`: a voice name your speech server knows, such as `af_bella` for Kokoro |
| `server` | `http://127.0.0.1:8881` | Where the speech is made: the readalong voice, or the address of your own speech server |
| `startCommand` | `auto` | `auto` starts the readalong voice, `none` starts nothing. With your own server, any other value is run as a shell command to start it |

### Using your own speech server

readalong can also use another speech server, such as
[Kokoro-FastAPI](https://github.com/remsky/Kokoro-FastAPI), which offers more voices. The server
needs an OpenAI-compatible `/v1/audio/speech` endpoint that returns WAV. Set `server` to its
address. readalong still plays the sound itself, so the play button offers to install that part
(about 80 MB, without the voice model).

A few features depend on the readalong voice. Without its word timings, the highlight follows
sentences instead of words. Such a server also reads in a single voice, so every sentence is sent
to it as English, and readalong asks before reading a reply in another language.

## What runs on your computer

readalong runs one program: the voice, [`server/serve.py`](server/serve.py). It turns text into
speech and plays it for every Claude Code session on your computer. `/readalong` shows whether it
is running, for how long and for how many sessions. It can also stop it.

| | |
|---|---|
| **Starts** | When a Claude Code session starts, if the voice is installed. This takes about two seconds. With auto-read on, it also starts when Claude begins an answer, if it had stopped, so the answer is heard as soon as it ends. Opening VS Code or a terminal without Claude Code does not start it. |
| **Stops** | One minute after the last Claude Code session closes. A session that ends abruptly, such as a killed terminal, counts as closed after 90 seconds. It also stops after 30 minutes with nothing read (pressing play starts it again), when you uninstall the plugin, or when you stop it from `/readalong`. |
| **Uses** | About 800 MB of memory while it runs. It uses the processor only while it makes speech. |
| **Listens** | Only on your own computer, at `127.0.0.1:8881` (set `READALONG_PORT` to change the port). It answers only requests that carry a key stored in its folder, which only your user can read. A web page or another user on the computer cannot make it speak. |
| **Sends** | Nothing. It downloads only during the install: uv if you don't have it, Python with the packages listed in [`server/uv.lock`](server/uv.lock), and the voice model, whose SHA-256 checksum is verified. |

The setup script starts the voice once to play its test sentence, then stops it.

The voice is installed in `~/.claude/plugins/data/readalong-readalong`. To put it somewhere else,
set `READALONG_HOME`. You will then have to delete that folder yourself when you uninstall. When
the plugin is updated, the voice updates itself at the next session start.

On its first start, the voice saves a second copy of the model that also gives the time each word
starts (`kokoro-v1.0.timed.onnx`, 325 MB, in the same folder). Word highlighting needs it, and the
audio is the same.

readalong uses Claude Code's official plugin interface. It does not modify Claude Code, and it never
calls the Claude model.

## If something goes wrong

- **No play button.** The button only appears in sessions started after the install, so start a
  new Claude Code session. Run `/plugin` to check that readalong is listed and enabled.
- **The install stops.** The panel under the reply explains why and offers to try again. An
  interrupted download resumes where it stopped. To see every step, run the setup script from a
  terminal instead.
- **No sound.** The voice logs what it does in `server.log`, in its folder (see
  [What runs on your computer](#what-runs-on-your-computer)). On Linux, check that `pw-play`,
  `paplay`, `aplay` or `ffplay` is installed.

When you report a problem, please include your system, the message shown under the reply, and the
last lines of `server.log`.

## Coming next

These plans may change. If one of them matters to you, open an issue.

- **Other coding tools.** I would like to make versions for [Codex](https://github.com/openai/codex),
  [Antigravity](https://antigravity.google) and [OpenCode](https://opencode.ai) that share the same
  voice.
- **Chinese and Japanese.** Kokoro has voices for both, but they need extra packages. These
  languages don't put spaces between words, so sentences also have to be split differently.
- **Feedback from native speakers.** Each language was checked against its pronunciation rules, but
  not yet by people who speak it. If a word sounds wrong, please open an issue and say which
  language.

## Development

```bash
claude plugin validate .                                                   # the manifest and hooks
claude plugin test .                                                       # tests/*.test.ts(x)
python3 -m unittest discover -s server -p 'test_*.py'                      # the service, no model needed
```

The [voice workflow](.github/workflows/voice.yml) installs the voice the way a user would, on Linux
(x64 and ARM), macOS (Apple silicon and Intel) and Windows. It then checks that the voice speaks,
and removes it again.

## Credits and licence

MIT. readalong is not made by or affiliated with Anthropic.

- Voice: [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) by hexgrad (Apache-2.0), run with
  [kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx) (MIT). See `licenses/kokoro.txt`.
- Icons: [Lucide](https://lucide.dev) (ISC) and Feather (MIT). See `licenses/lucide.txt`.
