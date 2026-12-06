**English** · [Русский](README.ru.md)

<p align="center">
  <img src="desktop/assets/icon-256.png" width="96" height="96" alt="">
</p>

<h1 align="center">Rechiv</h1>

<p align="center">Records and transcribes online calls right on your computer</p>

<p align="center">
  <a href="https://github.com/zaitsev-av/rechiv/releases"><b>Download for macOS (Apple Silicon) and Linux (x86-64)</b></a>
</p>

<p align="center">
  <a href="https://github.com/zaitsev-av/rechiv/releases"><img alt="Release" src="https://img.shields.io/github/v/release/zaitsev-av/rechiv?include_prereleases&sort=semver"></a>
  <a href="https://github.com/zaitsev-av/rechiv/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/zaitsev-av/rechiv/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/github/license/zaitsev-av/rechiv"></a>
  <img alt="macOS Apple Silicon" src="https://img.shields.io/badge/macOS-Apple%20Silicon-black?logo=apple">
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/transcript-dark.png">
  <img alt="Call transcript with speaker names" src="docs/images/transcript-light.png">
</picture>

Rechiv records, transcribes and analyses online calls locally on macOS and Linux.
The app lives in the menu bar, a browser extension captures the call audio, and speech
is recognised on your computer by the GigaAM model.

Supported platforms are Yandex Telemost (`telemost.yandex.ru`), WB Stream
(`stream.wb.ru`) and Google Meet (`meet.google.com`).

<table>
  <tr>
    <td width="50%">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/history-dark.png">
  <img alt="Call history with folders" src="docs/images/history-light.png">
</picture>
    </td>
    <td width="50%">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/summary-dark.png">
  <img alt="Call summary" src="docs/images/summary-light.png">
</picture>
    </td>
  </tr>
</table>

## Features

- a menu bar app: recording status, start and stop recording of the open call;
- speaker name for every line: from separate streams or from the platform's signalling;
- live transcript during the call;
- a movable, resizable live panel on top of the page;
- call history with virtual folders, call-link rules and retention;
- transcript editing and export;
- summaries via a configurable OpenAI-compatible LLM API: on demand or automatically
  for a folder, with manual editing; generation continues even if you close the page;
- summary templates: four built-in ones and your own, with a separate choice for each folder;
- links from the summary to transcript lines, to check what a statement is based on;
- call titles from a folder template, with a topic from the LLM;
- an MCP server so agents can read recordings;
- light and dark themes, three palettes;
- recovery of unfinished jobs after a restart.

## Installation

A ready build for macOS on Apple Silicon is in
[Releases](https://github.com/zaitsev-av/rechiv/releases): download
`Rechiv-<version>-arm64.dmg` and drag `Rechiv.app` to Applications. A `.sha256` file
next to it lets you verify the download.

The app is signed without a Developer ID, so on first launch macOS blocks it with a warning
that it cannot verify the app. Click “Done”, then open “System Settings → Privacy & Security”
and click “Open Anyway” (or run `xattr -dr com.apple.quarantine /Applications/Rechiv.app`).

For Linux x86-64 the same page has `Rechiv-<version>-linux-x86_64.tar.gz`. It needs glibc 2.35 or
newer: Ubuntu 22.04+, Debian 12+, Fedora 36+. Unpack the archive anywhere and run `./rechiv` from
the `rechiv-<version>-linux-x86_64` folder. KDE, XFCE and Cinnamon show the tray icon; GNOME needs
the “AppIndicator and KStatusNotifierItem Support” extension.

On first launch Rechiv shows how to connect the extension: it lives in the app's data
folder and is loaded into the browser as an unpacked extension in developer mode.
Chrome, Edge, Brave, Vivaldi and other Chromium browsers work. For summaries, set the
address, model and token of an OpenAI-compatible LLM in the settings.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/onboarding-dark.png">
  <img alt="Onboarding" src="docs/images/onboarding-light.png" width="640">
</picture>

## Usage

1. Open a call in Telemost, WB Stream or Google Meet.
2. Start recording from the Rechiv menu bar item (“Start recording” appears while the call tab
   is open) or from the extension popup. A folder with a call-link rule can also start
   recording automatically.
3. Open the movable live panel if you need it — from the menu bar item or the popup.
4. Stop the recording after the call.
5. Open the transcript from the menu bar item or the “Sessions” page served by the desktop app;
   the extension's own links redirect there.

The extension closes an audio chunk on a pause in speech; 20 seconds is only a safety
cap for an uninterrupted monologue. That is why the first live line appears soon after
the speaker pauses.

Chunks in which a participant stayed silent are not sent for recognition, and the
GigaAM model is loaded as soon as recording starts, so it is ready for the first chunk.

### Folders

Calls can be organized into virtual folders without moving files on disk. Drag a call into a folder on the left. Configure call-link rules in the folder settings panel: new calls are routed automatically, and the same panel offers to move matching past calls. Each call card has “Copy call link” and “Delete call” buttons. Folders support up to five levels. Each folder shows and counts only its own calls; settings and retention are not inherited. Deleting a folder moves its calls and direct subfolders to its parent; at the top level, calls return to Inbox and subfolders become top-level folders. Its rules are removed, but recordings are kept.

Folder settings (the settings button in the folder header) offer a title template with `{date}`, `{time}` and `{weekday}` in the machine’s local time, retention in days, and a “Record automatically” switch that starts recording when you join a call by the folder's link. The template applies to new calls routed by a link rule and, after confirmation, to existing automatic titles; manual titles and manual moves are preserved. Optional retention deletes calls older than the selected number of days at startup, hourly and immediately after saving, excluding recording and processing calls.

With an LLM connected, `{topic}` adds a short Russian call topic after the transcript is ready; until then, the title omits the topic and its separators. Folder settings can also enable automatic summaries. The desktop app makes one attempt after the transcript is ready, preserves existing summaries (including manual edits), resumes unfinished processing after a restart, and the extension reports the result in the ready notification; summaries can still be generated manually on the transcript page. Without a connected LLM the topic chip and summary toggle are disabled, while saved folder values are preserved.

### Summaries

A summary is written from a template: the full instruction for the LLM. The built-in templates are “Work call”, “Brief”, “One-on-one” and “Interview”. In “Settings → Templates” you can edit them, create your own and choose the default one; an edited built-in template can be restored to its original text. A folder can have its own template, used for automatic summaries and offered first when you generate one manually. You can also pick a template on the “Summary” tab before generating or regenerating.

Rechiv asks the LLM to put the time of the source line next to decisions, tasks, quotes and important facts. Hover over the time to preview the line; click it to open the transcript at that point. Times that do not match the transcript are removed, but a link can still point to a neighbouring line, so check important statements. Summaries made before this feature have no links until you regenerate them.

## How it works

```mermaid
flowchart TD
  call["Call in the browser<br/>Telemost · WB Stream · Google Meet"] -->|audio from the page| ext["Rechiv extension"]
  ext -->|audio chunks| app["Rechiv in the menu bar<br/>recognises speech with GigaAM"]
  app --> notes["Transcript and summary<br/>on your computer"]
  notes -.->|text only, if you set it up| llm["Your LLM"]
  notes --> mcp["Agents via MCP"]
```

The extension records audio straight from the call page; no bot joins the call. Speaker
names come from the platform itself, and the GigaAM model recognises speech on your computer.

## Privacy

- Audio is recorded and recognised on your computer; nothing goes to an external speech
  recognition service.
- Recordings live in `~/Library/Application Support/Rechiv` (`~/.rechiv` on Linux).
- Only the transcript text leaves the computer, and only to the LLM you configured — when a
  summary or a call topic is generated. The LLM token is kept in the macOS Keychain.
- The app listens on `127.0.0.1` only, and its API is protected by a local token.
- Connecting MCP gives an agent access to your recordings; it sends what it reads to its LLM.
- Tell participants that the call is recorded: rules depend on the country and company.

## MCP: connecting an agent

The server reads local recordings over stdio and works without the application running.
Connecting it in Claude Code:

```bash
claude mcp add rechiv -- "/Applications/Rechiv.app/Contents/MacOS/rechiv" mcp
```

For another location, pass the path to the binary. The recordings directory can be set
with `mcp -data-dir /path/to/data`; by default the application's directory is used.

The `folder` filter matches part of a folder path (including parent names) (case-insensitive, ё/е equivalent);
`inbox` or `Входящие` selects calls without a folder. List results include the folder name
as `folder` and the full path as `folderPath`.

- `rechiv_list_calls` — find a call by date, title, participant or `folder`;
- `rechiv_get_summary` — read the summary on its own; `[HH:MM:SS]` marks in it point to
  transcript lines;
- `rechiv_get_transcript` — get a fragment by `HH:MM:SS` timestamps or
  `offset`/`limit` (up to 200 segments, continue with `next_offset`);
- `rechiv_search` — find text ignoring case and ё/е; every match contains the call's
  ID, title and date, the timestamp, the speaker, the text and the segment index.

MCP only reads recordings. By adding the server to an agent's config you give the agent
access to summaries and transcripts: the agent sends what it reads to its LLM, including
an external provider.

## Limitations

- speech recognition (GigaAM v3) and the user interface currently support Russian only;
- only Chromium browsers (Manifest V3) are supported; the extension is installed unpacked
  in developer mode;
- participant names depend on the platform's DOM and signalling; in Telemost all other
  participants arrive as one audio stream and the speaker is determined from signalling;
- in Google Meet the extension decodes the other participants' audio frames itself and
  splits them by source; calls with five or more participants have not been tested yet;
- ready builds exist for macOS on Apple Silicon and Linux x86-64; the macOS build is signed
  without a Developer ID and not notarized; there are no automatic updates yet — download new
  versions from Releases;
- on Linux there is only a `.tar.gz` archive: no `.deb`, `.rpm` or AppImage packages, no menu
  entry and no autostart;
- summaries require access to an external LLM API.

## FAQ

**macOS refuses to open the app: “Rechiv” Not Opened.**
The build is signed without a Developer ID. Click “Done”, open
“System Settings → Privacy & Security”, scroll to Security and click “Open Anyway”.
If that does not help: `xattr -dr com.apple.quarantine /Applications/Rechiv.app`.

**The Rechiv menu has no “Start recording”.**
The item appears while a call tab is open and the extension is connected. Check that the
extension is enabled on the browser's extensions page and reload the call tab.

**After a Rechiv update the extension asks to be updated.**
Click ↻ on Rechiv on the browser's extensions page and reload the call tab.

**A line in Telemost says “Unknown participant”.**
Telemost delivers all other participants as one audio stream, and Rechiv finds the speaker
from the platform's signalling. When two people talk at once, no name is set, so that the
line is not attributed to the wrong person.

**The summary button is disabled.**
Set the address, model and token of an OpenAI-compatible LLM in the settings; the “Check”
button shows whether the model responds.

## Development

```bash
task setup
task model
task run
```

Requirements, building the `.app` and releases, architecture, API and repository layout are in
[docs/development.md](docs/development.md).

## Documentation

- [Development](docs/development.md): building, releases, architecture, API.
- [Desktop app](desktop/README.md): the queue, the engine and the Python protocol.
- [CONTRIBUTING.md](CONTRIBUTING.md): how to contribute; documentation is kept in two languages.

## License

[MIT](LICENSE).

The app bundles third-party components under their own licenses: Python, FFmpeg (LGPL-2.1),
ONNX Runtime, NumPy, the GigaAM model (MIT), Go libraries and the
[Tiptap](https://github.com/ueberdosis/tiptap) editor (MIT). The full list with license texts is in
`THIRD_PARTY_NOTICES.txt` in the `.dmg`, inside `Rechiv.app/Contents/Resources/`, at the root of the Linux archive and in every
release, next to the FFmpeg source the binary is built from.
