<p align="center">
  <img src="assets/banner.png" alt="readalong" width="800">
</p>

<h3 align="center">Long replies, easy to follow.</h3>

<p align="center">
  A free Claude Code plugin that reads replies aloud and lights up each sentence, so you keep your
  place. Press the loudspeaker above a reply to hear it. The voice runs on your computer: nothing is
  sent online, and no Claude tokens are used.
</p>

<p align="center">
  Made for English. Some other languages are read too: see <a href="#languages">Languages</a>.
  <br>
  readalong is in beta until 1.0.0, so some things may still change.
</p>

<p align="center">
  Windows · macOS · Linux &nbsp;|&nbsp; Apache-2.0
  <br>
  <a href="#install">Install</a> · <a href="#how-to-use-it">How to use it</a> · <a href="#languages">Languages</a> · <a href="#settings">Settings</a> · <a href="#what-runs-on-your-computer">What runs on your computer</a> · <a href="#if-something-goes-wrong">Help</a>
</p>

https://github.com/user-attachments/assets/36cfe70f-1e6a-437a-aa0c-11b43f3b6a77

What the film shows: Claude Code answers a question, and readalong reads the answer aloud while each sentence lights up.

## Install

Before you start, check that you have:

- **Claude Code 2.1.337 or later** on Windows, macOS or Linux. Run `claude --version` to check, and
  `claude update` to update it.
- **Git**, because Claude Code downloads plugins from GitHub with it. Run `git --version` to check.
  [Without Git](#without-git), you can still install from a download.
- **Room for the voice.** It is a one-time download of about 400 MB and takes about 500 MB on disk.
  While it runs, it uses about 800 MB of memory.

**In a terminal**, run this command inside Claude Code:

```
/plugin install readalong --marketplace ibouftini/readalong
```

**In VS Code**, the Claude Code extension installs plugins from a menu:

1. Type `/` and pick **Manage plugins**.
2. Under **Marketplaces**, enter `ibouftini/readalong` and press **Add**.
3. Under **Plugins**, install readalong and choose **Install for you**.

**In the desktop app**, install it from a terminal or from VS Code as above. Plugins installed for
your user account also load in the app's **Code** tab, in sessions that run on your computer.

Then start a new Claude Code session. A loudspeaker button now appears above each reply; in a
terminal, it is the words `read aloud`:

<img src="assets/vscode-reply.png" alt="A reply in VS Code, with a loudspeaker button and a gear button above its first line" width="560">

The first time you press it, readalong asks to download the voice. On a good connection this takes
a minute or two, and you can keep working meanwhile. The reply is read as soon as the download
finishes. In a terminal, you can also do this from the keyboard: type `/readalong`, then press `i`.

**With the setup script**, the plugin and the voice are installed together. The script then plays
a test sentence, so you know it works:

On Linux or macOS:

```bash
git clone https://github.com/ibouftini/readalong
sh readalong/setup.sh
```

On Windows:

```powershell
git clone https://github.com/ibouftini/readalong
powershell -ExecutionPolicy Bypass -File readalong\setup.ps1
```

Add `--voice-only` to install only the voice, or `--no-sound` to skip the test sentence.

### Without Git

Download the source code zip of the
[latest release](https://github.com/ibouftini/readalong/releases/latest) and unzip it. Rename the
folder that holds `setup.sh` to `readalong`. Open a terminal in the folder that contains it, then run
the setup script as shown above, without the `git clone` line. Claude Code reads the plugin from that
folder, so keep it where it is. To update, unzip the next release into the same folder and start a
new Claude Code session.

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

Nothing else has to be installed beforehand. If you don't have [uv](https://docs.astral.sh/uv/),
the install downloads it. uv then sets up Python 3.12 and the exact packages the voice was tested
with, apart from any Python you already have. The voice runs on:

- Windows 10 and 11 (x64, and ARM through Windows 11's x64 emulation)
- macOS 13 or later (Apple silicon and Intel)
- Linux (x64 and ARM), where the sound is played by PipeWire, PulseAudio, ALSA or FFmpeg,
  whichever you have

**The sound plays on the computer Claude Code runs on.** If you work over SSH, in a container or in
a cloud session, that is not the computer in front of you, so you would hear nothing. On a Linux
computer with no sound output, the install says so and stops before it downloads the voice. You can
then choose **Install anyway**, or run the setup script with `--no-sound`. In WSL, the sound plays
through Windows if Linux has no player of its own.

**Behind a company proxy**, set `HTTPS_PROXY` before you start Claude Code. The install downloads
from `astral.sh`, `github.com`, `githubusercontent.com`, `pypi.org` and `pythonhosted.org`, and from
their subdomains.

### Remove it

To remove readalong, uninstall the plugin. In a terminal, run:

```
/plugin uninstall readalong@readalong
```

(`readalong@readalong` means the readalong plugin from the readalong marketplace.)

In VS Code, type `/`, pick **Manage plugins**, then uninstall readalong under **Plugins**. If you
used the setup script, run it again with `--uninstall` from the same place:
`sh readalong/setup.sh --uninstall`, or on Windows
`powershell -ExecutionPolicy Bypass -File readalong\setup.ps1 --uninstall`. This also removes the
marketplace.

The voice sits in one folder, `~/.claude/plugins/data/readalong-readalong`. When you uninstall the
plugin, Claude Code may ask what to do with its saved data: choose to delete it, and the voice goes
too. If you keep it, about 500 MB stays. If the voice is running at that moment, it stops within a
few seconds. Outside that folder, readalong makes only short sound clips in your temporary folder,
which it deletes when it stops, and a small file with the settings you picked, in
`~/.claude/plugins/store`. readalong never changes your shell settings, installs system packages, or
adds anything that starts with your computer.

Two things stay because you added them yourself: the marketplace entry in Claude Code (under
**Marketplaces** in `/plugin`), and the cloned folder if you used the setup script.

## How to use it

- **Follow along.** The sentence being read is highlighted, so you can look away for a moment and
  find your place again. To light up each word as it is spoken, pick **Word** under Follow in the
  gear menu. To make the text not read yet fainter, pick **Dim** under Unread.
- **Player.** Above the reply, you can go to the previous or next sentence, pause, stop, and set the
  speed from 0.5x to 2x. After a pause or a change of speed, the current sentence is read again from
  its start.
- **Reading on.** If you stop a reading or send a message during it, readalong keeps the place. The
  loudspeaker becomes a play button that reads on from there, with a button beside it to start over.
  The place is kept until you close the session.
- **Long replies.** A reply of more than ten lines is shown in a small window while it is read.
  Whole lines move up as the reading goes on, so the sentence being read stays in view. ▲ and ▼ show
  that there is more above or below. **Show the whole reply** in the player turns this off, and
  readalong remembers that choice. In a terminal, it is also under **Advanced** in the settings.
- **Auto-read.** Pick **Answers** in the gear menu to have each answer read when Claude finishes it.
  A short chime plays first. An answer that finishes while you listen to another one does not cut it
  off: you hear its chime, and you can play it afterwards. If the other one is in another session, the
  voice then says "In session shop, the answer is ready." An answer with nothing to read, such as one
  that is only code, has its chime alone.
- **While Claude works.** Pick **All** under Auto-read to also hear what Claude writes between two
  steps, such as "I found the bug, now fixing it". These updates have no chime. If Claude writes
  faster than the voice reads, you hear the newest update next, and the others are skipped. When the
  answer is ready, the update ends with its current sentence. Stop silences the updates until the
  answer.
- **Chime.** Pick **Rise** (two quick notes going up), **Ripple** (a short run of notes), **Chord**
  (one low chord) or **Off**. You hear each one as you pick it. Until you pick one, it is Rise with
  auto-read on, and off with auto-read off.
- **Chime without auto-read.** With auto-read off, pick a chime to hear it alone when an answer is
  ready, and when a permission prompt or a question is waiting for you. So if you work in several
  sessions at once, you hear that one of them needs you. The chime is the same for every session: it
  does not say which one. If **Alert** is on, the voice tells you about prompts instead. It also reads
  out the question of an English answer that ends by asking you to decide: "In session shop, Claude asks:
  Shall I delete it?"
- **Alert.** This calls you when Claude is waiting for you. Until you pick, it is on with auto-read on,
  and off with auto-read off: to change it, open **Advanced** in the gear menu. When a permission prompt or a question opens, the voice says so within a few seconds:
  "Claude is waiting for your OK to run git." It stops as soon as you answer. If you don't, it calls
  once more after 5 minutes, and no more after that.
- **What an alert says.** Only the name of the program, file or connector, never the rest of a command,
  so read the prompt before you accept. If a command does more than run one program, you just hear "to
  run a command". A short question is read out, in its own language. When several sessions are open,
  the alert starts by saying which one: "In session shop, Claude is waiting". It never talks over a
  reading: it comes between two sentences, or once another session's reading or your microphone is
  done. Over another session's reading, the chime rings at once, unless you turned it off.
- **When Claude stops on an error.** With auto-read or **Alert** on, the voice says so: "Claude has
  reached a limit." or "Claude's answer was cut off. Write continue to get the rest." With only a
  chime on, you hear a short falling sound instead of the chime. You are told once, until Claude
  answers again. When you stop Claude yourself, you hear nothing.
- **Voices.** Heart (American woman), Emma (British woman) and Michael (American man) are three of
  the English voices of Kokoro, the voice model readalong uses. Pick one and it says its name. During
  a reading, the current sentence is read again in the new voice instead.
- **Highlight.** The gear menu sets a marker or an underline, in one of six colours. For
  a colour of your own, open **Advanced** and type its code, such as `#FFB3C7`. In VS Code, an
  underline is in that colour and the words keep theirs. The desktop app should do the same, but this
  has not been checked. In a terminal, the line has the colour of the words. With the highlight off,
  the text not read yet is dim, so you still see the place, unless you picked **Plain** under Unread.
- **What is read.** File paths, line numbers, dates, prices, units and simple maths are read as words.
  Links are read by their text. A key or a password that readalong recognises is said as "a key" or "a
  password", and one it does not recognise is read aloud. Code blocks, tables, formulas on their own
  lines (`$$ … $$`) and web addresses are skipped, and the voice says so in a word or two: "3 lines
  of Python", "table, 4 rows", "link". It also says the numbers of a list, and "done" or "to do" for a
  checkbox. To skip in silence, open **Advanced** in the gear menu and pick **Silent** under Skipped.
- **Microphone.** Sending a message stops the reading. A program that starts using your microphone,
  for dictation or a call, pauses it, and play goes on from the same sentence. If the microphone is
  free again within a second, the reading goes on by itself. An answer that
  finishes while it is in use is not read automatically, but its loudspeaker button still works: a
  message says so, and the voice says "The answer is ready." once the microphone is free. Some
  apps, especially AI tools, listen on their own: if your readings keep pausing when you are not
  speaking, open **Advanced** in the gear menu and pick **Ignore** under Microphone.
- **Microphone on macOS.** On macOS 14.2 or later, Siri does not pause the reading. Apple's own
  dictation does, but it holds automatic reading for a minute at most: an answer that finishes later
  in a long dictation may be read while macOS mutes it.
- **Several sessions.** If Claude Code is open in several projects, only one answer is read at a time.
  When the voice passes from one session to another, it first says the name on that session's tab, or
  the project's folder while the tab has no name yet. To hear another name, rename the session with
  `/rename` and a short name, such as `/rename shop`.

A long reply being read in VS Code:

<img src="assets/vscode-reading.png" alt="A reply being read in VS Code: the player's buttons, the sentence being read marked in blue, the rest in plain text with file names on a grey ground, in a window with ▲ and ▼" width="560">

### In a terminal

The buttons above a reply work only in Claude Code's fullscreen layout. In the classic layout,
mouse clicks never reach a plugin. Claude Code may pick either layout for each session, so type
`/tui fullscreen` once to keep the same one. Claude Code then restarts the session in that layout
and keeps the conversation.

**`Ctrl+Space` plays and pauses**, in both layouts, as the space bar does in a video player: it reads
the last answer, pauses it, then goes on. The message you are typing stays as it is. In VS Code's own
terminal, or if your system uses `Ctrl+Space` for something else, press `Ctrl+X` then `L` instead.

`/readalong` opens a panel with the reading controls, the speed, the settings of the gear menu and
the voice's status. It works in both layouts. In it, single letters work: `p` pauses, `b` goes back,
`n` skips ahead, `s` stops, `i` installs the voice and `x` stops it. Move with Tab or the arrow keys,
select with Enter, close with Esc. In the fullscreen layout, it opens beside the conversation when the
window is at least 110 columns wide.

Up to version 0.3.0, a letter sent on its own, such as `p`, controlled the reading. Every letter now
goes to Claude, so no answer of yours is lost.

Claude Code gives plugins no shortcuts in the VS Code extension and the desktop app: use the buttons
there.

A long reply being read in a terminal:

<img src="assets/terminal-reading.png" alt="A reply being read in a terminal: the player with its shortcut, the sentence being read marked in yellow and the rest in plain text, in a window with ▲ and ▼" width="760">

The `/readalong` panel during a reading:

<img src="assets/terminal-panel.png" alt="The /readalong panel while a reply is read: the voice's status with Stop it and Report a problem, the reading's controls and the sentence being read, then the speed, auto-read, chime, voice, highlight, colour, follow and unread settings, and Advanced, folded" width="760">

### If your eyes are tired or weak

readalong is a plugin made for long replies, when you are tired or lose your place. A few settings
make a reply easier to follow:

- **Make the text bigger.** In VS Code's own settings, raise **Chat: Font Size**. The reply grows with
  it, but the icons of readalong's buttons keep their size. A long sentence still shows to its end in
  a narrow panel. In a terminal, use the terminal's own zoom, often `Ctrl` and `+`, or `Cmd` and `+`
  on macOS.
- **Keep all the text at full contrast.** Keep Unread on **Plain**. **Dim** makes the text not read
  yet fainter. Code and file names keep their full colour, except in a heading, or after the current
  paragraph in a very long reply shown whole.
- **Pick a colour you see well.** On a light theme, a yellow underline is hard to see: pick **Blue** or
  **Red**, or pick **Marker** under Highlight.
- **Follow each word.** Pick **Word** under Follow, and the mark moves with the voice. The speed goes
  down to 0.5x if you want more time.
- **For very large text**, use your system's own magnifier with readalong: Magnifier on Windows, or
  Zoom and Hover Text on macOS.

### With a screen reader

In VS Code and the desktop app, every button has a name, such as "Read aloud" or "Next sentence".
The settings say which choice is selected. In VS Code, that word comes just before the button, so
you may miss it if you tab straight there. In a terminal, use `Ctrl+Space` and `/readalong`, which
need no mouse. To hear only one voice at a time, leave auto-read off, and pause your screen reader
before you start a reading. This has not been tested yet by people who use a screen reader. If
something gets in your way, please open an issue.

## Languages

readalong is made for English. When a reply changes language, each sentence is read in the
language it is written in, with nothing to set up.

How a language sounds depends on whether Kokoro has a voice for it:

| Languages | Read by |
|---|---|
| English | the voice you picked: Heart, Emma or Michael |
| French, Spanish, Italian, Portuguese (Brazil), Hindi | a native voice for that language: Siwis in French, Dora or Alex in Spanish, for example. If you picked Michael, it is a man's voice, except in French, where Kokoro has only a woman's voice. |
| German, Dutch | the voice you picked, using German or Dutch pronunciation. Kokoro has no voice for these languages, so you will hear an English accent. |

**Some languages are not read yet:** Japanese, Chinese, Korean, Russian, Greek, Arabic, Hebrew and
Thai. Another language's voice would be hard to understand, so the loudspeaker button explains this
instead. It then offers to read the parts of the reply in other languages.

Other languages, such as Polish or Turkish, are not recognised, and are read as if they were English.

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
- **A sentence can change language after a comma.** In "She whispered to him, c'est plus facile
  que tu ne le crois", the first part is read in English and the second in French.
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

The gear menu and `/readalong` cover the settings you will change most. What you pick there is kept
for your next sessions. In a terminal, all the settings are also in `/config`. In VS Code, type `/`,
pick **Manage plugins**, then **Configure options** on readalong's row. If you change a setting there
after picking it in the menu, the `/config` value is the one used.

To choose Rise or Dim, use the gear menu or `/readalong`. In `/config`, `rise` and `dim` count as
`auto`. They were the defaults up to version 0.3.1, and VS Code stored them there when you changed
any other setting, so readalong cannot tell if you chose them.

| Setting | Default | What it does |
|---|---|---|
| `speed` | `1` | Starting speed, from 0.5 to 2 |
| `highlight` | `marker` | `marker` behind the sentence, `underline`, or `off` |
| `follow` | `sentence` | Highlight the whole `sentence`, or each `word` as it is spoken |
| `unread` | `auto` | While a reply is read, leave the text not read yet `plain`, or draw it `dim`. `auto` is `plain`, and `dim` with `highlight` on `off` |
| `highlightColor` | `yellow` | `yellow`, `orange`, `red`, `green`, `teal`, `blue`, or `custom` |
| `customColor` | | With `custom`: a hex code, `#RRGGBB` or `#RGB`, such as `#FFB3C7` |
| `autoRead` | `false` | Read each answer when Claude finishes it |
| `readUpdates` | `false` | With `autoRead`, also read what Claude writes between two steps while it works |
| `alertMode` | `auto` | Say aloud that Claude is waiting, when a permission prompt or a question opens: `on`, `off`, or `auto`, which is `on` with `autoRead`, and `off` without |
| `chimeSound` | `auto` | The chime: `rise`, `ripple`, `chord`, or `off`. `auto` is `rise` with `autoRead`, and `off` without. With `autoRead`, the chime plays before each answer, or alone for an answer that is ready while another is being read. Without, one you choose plays alone when an answer is ready or Claude is waiting for you, and a falling sound plays if Claude stops on an error |
| `micPause` | `true` | Pause the reading when a program starts using your microphone, and read no answer automatically meanwhile |
| `cues` | `true` | Say when code, a table, a formula or a web address is skipped, and say list numbers and checkboxes |
| `player` | `auto` | The program that plays the sound. `auto` uses the system's own; on Linux, the first of `pw-play`, `paplay`, `aplay`, `ffplay` that works |
| `voice` | `heart` | The English voice: `heart`, `emma`, `michael`, or `other` |
| `otherVoice` | | With `other`: a voice of your own speech server, such as `af_bella` on one with all of Kokoro's voices |
| `server` | `http://127.0.0.1:8881` | Where the speech is made: the readalong voice, or the address of your own speech server |
| `startCommand` | `auto` | `auto` starts the readalong voice, `none` starts nothing. With your own server, any other value is run as a shell command to start it |

### Using your own speech server

readalong can also use another speech server, such as
[Kokoro-FastAPI](https://github.com/remsky/Kokoro-FastAPI), which offers more voices. The server
needs an OpenAI-compatible `/v1/audio/speech` endpoint that returns WAV. Set `server` to its
address. readalong still plays the sound itself, so the loudspeaker button offers to install that
part (about 80 MB, without the voice model).

A few features depend on the readalong voice. Without its word timings, the highlight follows
sentences instead of words. Such a server also reads in a single voice, so every sentence is sent
to it as English, and readalong asks before reading a reply in another language.

## What runs on your computer

readalong runs one program: the voice, [`server/serve.py`](server/serve.py). It turns text into
speech and plays it for every Claude Code session on your computer. `/readalong` shows whether it
is running, for how long and for how many sessions. It can also stop it.

| | |
|---|---|
| **Starts** | When a Claude Code session starts, if the voice is installed. This takes a few seconds. With auto-read or the chime on, it also starts when Claude begins an answer, if it had stopped, so you hear it as soon as the answer ends. With the alert on, it also starts when there is an alert to say. Opening VS Code or a terminal without Claude Code does not start it. |
| **Stops** | One minute after the last Claude Code session closes. A session that ends abruptly, such as a killed terminal, counts as closed after 90 seconds. It also stops after 10 minutes with nothing read and no chime (starting a reading starts it again), when you uninstall the plugin, or when you stop it from `/readalong`. |
| **Uses** | About 800 MB of memory while it runs. It uses the processor only while it makes speech. |
| **Listens** | Only on your own computer, at `127.0.0.1:8881` (set `READALONG_PORT` to change the port). Playing sound needs a key stored in its folder, which only your user can read, so a web page or another user on the computer cannot make it speak. Without the key, a program can only ask whether the voice is running, or have text turned into a sound file. |
| **Sends** | Nothing. If you set `server` to a speech server of your own, the text to be read is sent to that address. |
| **Downloads** | During the install: uv if you don't have it, Python with the packages listed in [`server/uv.lock`](server/uv.lock), and the voice model. The packages and the model are verified against their SHA-256 checksums. After an update of the plugin, only the packages that changed are downloaded. |

The setup script starts the voice once to play its test sentence, then stops it.

The voice is installed in `~/.claude/plugins/data/readalong-readalong`. To put it somewhere else,
set `READALONG_HOME`. You will then have to delete that folder yourself when you uninstall. When
the plugin is updated, the voice updates itself at the next session start.

Up to version 0.2.3, the voice on Windows and Linux could send usage data to Microsoft. This came
from ONNX Runtime, the library that runs the voice model, which collects usage data unless it is told
not to. On a Linux test computer, the data held a random device id, the system, the processor, the
amount of memory, the kind of network, and the path of the voice's Python, which contains the account
name. It held none of the text read. Windows was not tested. Version 0.3.0 turns this off. On Linux,
it also deletes what the library had saved in the voice's folder.

The install adds a few bytes to the model, which make it also give the time each word starts
(`kokoro-v1.0.timed.onnx`, 325 MB, in the same folder). Word highlighting needs them, and the
audio is the same.

readalong uses Claude Code's official plugin interface. It does not modify Claude Code, and it never
calls the Claude model.

## If something goes wrong

- **No loudspeaker button.** It only appears in sessions started after the install, so start a
  new Claude Code session. A reply that is only code or tables has none. Run `/plugin` to check that
  readalong is listed and enabled.
- **A box above the reply.** When something goes wrong, readalong says there what happened and what to
  do. **Report** shows a short text that helps to find the cause.
- **The install stops.** The box above the reply offers to try again. An interrupted download of the
  voice model resumes where it stopped. To see every step, run the setup script from a terminal instead.
- **No sound.** If you work over SSH or in a container, see [Systems](#systems). The voice logs what
  it does in `server.log`, in its folder (see
  [What runs on your computer](#what-runs-on-your-computer)). On Linux, check that `pw-play`,
  `paplay`, `aplay` or `ffplay` is installed.

**To report a problem**, press **Report** in that box, or **Report a problem** in `/readalong` if there
is no box. You see the text before you share it: versions, your system, readalong's settings, whether
the voice works and how fast, and the codes of the problems met in this session. It never holds what Claude or you
wrote, a file path, a name or an address. Nothing is sent by itself: press **Copy**, then **Open a
GitHub issue**. Paste the text in the form there, if it is not in it already, and post it or not.

<details>
<summary><b>The codes in a report</b></summary>

A code always keeps its meaning, even if the words change. RA-61 to RA-65 are not faults of readalong:
it says them aloud, and Claude Code shows the details.

| Code | What happened | What to do |
|---|---|---|
| RA-11 | The voice could not be downloaded. | Check the connection, then press **Try again**. It goes on from where it stopped. |
| RA-12 | The install stopped before the end. | Press **Try again**. If it stops again, report it. |
| RA-14 | The voice is too old for this version of readalong. | Press **Update the voice**. |
| RA-21 | Another program uses the voice's port. | Set `READALONG_PORT` to another number, then start a new session. |
| RA-22 | The voice does not answer. | Press **Try again**. If it fails again, report it. |
| RA-23 | The voice of another user of this computer answered. | Set `READALONG_PORT` to another number, then start a new session. |
| RA-24 | readalong was updated after this session began. | Start a new session. |
| RA-25 | The voice is not running, and the settings say not to start it. | Start it yourself, or set `startCommand` to `auto`. |
| RA-31 | The voice could not say this sentence. | Press **Try again**. If it fails again, report it. |
| RA-32 | Your speech server does not answer. | Start it, then press **Try again**. |
| RA-33 | The speech server refused the text. | Check that it has the voice you named. |
| RA-41 | No program to play sound was found. | Install PipeWire or FFmpeg, then press **Try again**. If you chose a `player`, check that it is installed. |
| RA-42 | This computer has no sound output. | If you work over SSH or in a container, see [Systems](#systems). |
| RA-43 | The sound could not be played. | Check your sound output, then press **Try again**. |
| RA-61 | Claude's answer was cut off. | Write "continue" to get the rest. |
| RA-62 | Claude has reached a limit. | If Claude Code waits for the limit to end, it goes on by itself. |
| RA-63 | Claude stopped: your account needs attention. | See the message in Claude Code. |
| RA-64 | Claude stopped: a safety check blocked this message. | See the message in Claude Code. |
| RA-65 | Claude stopped on an error. | See the message in Claude Code. |
| RA-91 | readalong met a problem it does not know. | Press **Try again**. If it comes back, report it. |

</details>

## Coming next

These plans may change. If one of them matters to you, open an issue.

- **Chinese and Japanese.** Kokoro has voices for both, but they need extra packages. These
  languages don't put spaces between words, so sentences also have to be split differently.
- **Feedback from native speakers.** Each language was checked against its pronunciation rules, but
  not yet by people who speak it. If a word sounds wrong, please open an issue and say which
  language.

## Development

```bash
claude plugin validate .
claude plugin test .
python3 -m unittest discover -s server -p 'test_*.py'
```

The first checks the manifest and the hooks, the second runs `tests/`, and the third tests the
service, without the voice model.

The [voice workflow](.github/workflows/voice.yml) installs the voice the way a user would, on Linux
(x64 and ARM), macOS (Apple silicon and Intel) and Windows. It then checks that the voice speaks,
and removes it again.

## Credits and licence

readalong is under the [Apache License 2.0](LICENSE). It covers the code, not the name or the logo.
If you publish your own version, please give it another name. Versions up to 0.3.1 came out under
the MIT licence, which is kept in `licenses/readalong-mit.txt`.

readalong is not made by or affiliated with Anthropic.

- Voice: [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) by hexgrad (Apache-2.0), run with
  [kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx) (MIT). See `licenses/kokoro.txt`.
- Pronunciation: [phonemizer](https://github.com/bootphon/phonemizer) and
  [espeak-ng](https://github.com/espeak-ng/espeak-ng) (both GPL v3 or later). espeak-ng comes inside
  [espeakng-loader](https://github.com/thewh1teagle/espeakng-loader) (MIT). All three are downloaded
  when you install the voice. They are not part of this repository.
- Chimes: Rise is `up` from [decent_notification_sounds](https://github.com/stwime/decent_notification_sounds)
  (CC0). Ripple and Chord are Tethys and Ceres from the
  [Android Open Source Project](https://source.android.com) (Apache-2.0). See `licenses/chimes.txt`.
- Icons: [Lucide](https://lucide.dev) (ISC) and Feather (MIT). See `licenses/lucide.txt`.
