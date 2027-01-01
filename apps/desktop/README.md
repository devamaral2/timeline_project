# Candeia desktop

The native Linux app of Candeia (Braid): the threads, tasks, agenda and artifacts of a Candeia
server in one window, driven from the keyboard. C++ and Qt Quick, built with CMake into one
binary, `candeia`. It signs in against the auth gateway, which also proxies the API.

The window is the same everywhere; where its look comes from depends on the desktop:

| | Linux Mint 22 (any desktop without an Omarchy theme) | Omarchy |
|---|---|---|
| Colours | the design system's Névoa (light) and Noite (dark), following Mint's light/dark setting live | derived live from the Omarchy theme |
| Fonts | Figtree, Newsreader (titles), JetBrains Mono, inside the binary | the system's |
| Rounding | the design system's radii | the Omarchy window rounding |
| Language | the system's (`pt` or `en`) | Omarchy's, live |

`CANDEIA_THEME=light|dark|black` fixes a design system theme instead of following the desktop.

It is not a pnpm package: build and test it from this folder.

## Linux Mint

Linux Mint 22 (Ubuntu 24.04 base, Qt 6.4.2) is the oldest system supported; Mint 21 has Qt 6.2, which is too old.

```sh
bin/setup-mint       # once: the packages the build needs (asks for sudo)
bin/package          # build-package/candeia_<version>_amd64.deb
sudo apt install ./build-package/candeia_*_amd64.deb
```

The package brings the menu entry and the icon. Remove it with `sudo apt remove candeia`.

## Building and testing

```sh
bin/build            # cmake into build/
bin/test             # builds, then runs every test offscreen (QTest drives the real Main.qml)
cmake --install build --prefix ~/.local   # the binary, the .desktop entry and the icon (app launcher)
```

Without CMake and Qt 6, `bash scripts/gate/slot.sh --memory 6144 bash scripts/gate/desktop.sh` (from the monorepo root) does the same as
`bin/test` in an Ubuntu 24.04 container; `pnpm gate` always runs it.

On the Omarchy machine the heavy commands go through the machine-wide lock described in
`.agents/local/desktop-omarchy/` of the monorepo checkout (`heavy.sh bin/build`).

## Running

```sh
candeia                 # signs in (or asks for a login) against CANDEIA_URL or the last server used
candeia --demo          # made-up data on a fake server, signed in; never talks to a real one
CANDEIA_URL=http://127.0.0.1:3012 candeia
```

One app runs per person: opening it again brings its window back. It starts with the computer (`candeia --background`, no window)
and stays open when the window is closed, so the web and the phone reach the folders and models of this computer (ADR 0101).
The installed app turns this on at the first sign-in; the power button at the foot of the left bar turns it off, and so does the
system's list of startup applications (`~/.config/autostart/candeia.desktop`). `Ctrl+Q` quits. With `CANDEIA_URL` or `--demo` there is
none of this: the window is an app of its own and closing it quits.

The web opens the app with a `candeia://open` link (the `.desktop` entry registers it). After `cmake --install` into `~/.local`, run
`update-desktop-database ~/.local/share/applications` once; the package does it by itself.

The worktree and commits panels look for the project's repository first in the folder the project is linked to on
this machine (the folder link, below) and only then, by name (a folder named like the project), under
`CANDEIA_REPOS` (colon-separated) or, by default, `~/Documents/projects`, `~/Work` and `~/Projects`.

Local chats run the `claude` of this machine: `$CANDEIA_CLAUDE` if set, else `claude` from `PATH`
(it is never asked for a password or token: when it is missing or not signed in the composer shows the command to
run). Tests and `--demo` never start it; `--demo --claude-scene continue|streaming|error|missing|mention|images|commands|models|permission|question|plan|bypass` shows a
local chat with a made-up one (`commands`: the `/` list, `models`: the model list).

The OpenCode of this machine is the second program a local chat can talk to (ADR 0089): `$CANDEIA_OPENCODE` if set, else
`opencode` from `PATH`, run as `opencode acp`. The program is chosen when the chat opens (the "Program" row of the
new chat, shown only when more than one program is installed in the app) and each project remembers the last one. When
`opencode` is missing or has no account (`opencode auth list --standalone`) the composer shows `opencode auth login`;
a version the app was not proven on (`2.6.x`) is not used. The app never approves a tool by itself: if it cannot make
the program ask first, the conversation does not open and the screen says why.

The Codex of this machine is the third (ADR 0092): `$CANDEIA_CODEX` if set, else `codex` from `PATH`, run as `codex app-server`.
When `codex` is missing or has no account (`codex login status`) the composer shows `codex login`; a version older than the
proven one (`0.180.x`) says how to update (`npm install -g @openai/codex@0.180`) and a newer one is not used. The app sends
the policy "ask for every command, workspace-write sandbox without network, only the person approves" with the thread and with
every turn, and does not open the conversation when a rules file, a trusted hook or an MCP server of the machine would let
something run without asking.

A model that runs on this computer is the fourth (ADR 0091): `llama-server` (llama.cpp) from `PATH`, or `$CANDEIA_LLAMA_SERVER`,
build 11556 or newer. It is a pure chat (no tool, folder, file or image) and needs no folder or login. The new chat dialog of a
project with no folder offers "Assistant" (the server, as always) and "Model on this computer"; with a folder the latter joins the
programs of the "Program" row. Choosing it shows the "Model" row, with the models already downloaded (name and who made it) in the
order of the catalog (`packages/contracts/src/local-models.json`: the two Bonsai, then Gemma 4 E4B, Qwen3.5-9B, gpt-oss-20b and the
models of the Ollama library it took in: Gemma, Qwen, DeepSeek-R1, Llama, Mistral, Phi, Granite and GLM); the last model of a project is
remembered and the model chip of the composer changes it for the next message. A model counts as downloaded when its file is in
`$XDG_DATA_HOME/candeia/models/<id>/` with the catalog's size and the `.verified` mark beside it (the download, ticket #531, checks
the sha256 and writes the mark; the app never hashes gigabytes when it opens). Nothing is offered while no model is downloaded.

The models screen ("Models on this computer", the chip icon in the footer of the left bar, or "Download a model" in the new chat
dialog while none is ready) lists the catalog with each model's size and whether this computer runs it ("runs well", "runs slowly",
"does not fit": `src/modelfit.h` has the rule and the numbers, measured from `/proc/meminfo`, the graphics card's memory in sysfs and
`llama-server --list-devices`). A download goes on from where it stopped, one at a time, only from `https` and the pinned revision, with
the free space looked at before and during; the sha256 is checked off the main thread and the model is ready only if it matches
(a wrong file is deleted and the screen says so). Stopping deletes the piece; deleting a model asks first, frees the file, its mark and any
piece, and is refused while a chat is answering with it. With no `llama-server` that serves (none on `PATH`, or one older than build 11556)
the screen asks the person's ok and then downloads the official llama.cpp release the app pins (b13368, CPU, or Vulkan on a computer with an
AMD or NVIDIA card; x86_64 only), checks its sha256, opens it with the app's own safe extractor and keeps it under
`$XDG_DATA_HOME/candeia/llama/`; the program of `PATH` is used first when it serves, and `$CANDEIA_LLAMA_SERVER` alone when set. A request from
the web (ticket #532) never installs the program: it only gets "needs the program" back. The web can also ask this computer to delete a
model, and to download one that is not in the catalog (ADR 0100, one the person found in the Ollama library): the request carries the
checked parts of where the file is (the Ollama name and version, or the Hugging Face repository, commit and file, with the size and the
sha256), never a link; the app checks each part again (`LocalModels::fromSpec`: nothing that is not the API's own pattern becomes a path or
a link) and builds the link itself, `https://registry.ollama.ai/v2/library/<name>/blobs/sha256:<sha256>` (`.../v2/<owner>/<name>/...` for a
name with an owner). Such a model is remembered in `$XDG_DATA_HOME/candeia/models/<id>/model.json` (`0600`, in a `0700` folder) beside its
`model.gguf`, listed, run and deleted like the others, and gone from the list when its files are; a `model.json` that is damaged, says
another id than its folder or has a part the pattern refuses is skipped. A model of the catalog is always the catalog's, whatever a request
carries. The list holds at most 100 models (the report's limit).
A message the person writes in the web to a model of this computer (ADR 0093) is run here too, with no window involved: the app asks the API
for orders by a long poll (`GET /api/ai/machines/{id}/orders`, about 25 s each), says yes to one (`POST .../orders/{orderId}/accept`) and
only then runs it, with the same `LocalModelSession` and the same history as a chat of the window, reporting the text so far about every
second as any other local chat. It never installs the program or downloads a model for it: with none, the turn fails with a reason the
web shows. A conversation that is open in a tab of the window is not written from the web at the same time.
The program starts with the first message ("Opening the model..." shows while it loads), stays for 10 minutes without use and
is started again by the next message; one runs at a time and it ends with the app. The history of each chat is kept in
`$XDG_DATA_HOME/candeia/local-chats/` (`0700`, files `0600`) and what does not fit the context is cut from the start.

`CANDEIA_URL` is the **auth gateway** address (it serves `/auth/*` and `/api/*`); the default is
`http://127.0.0.1:3002`, the main checkout's `AUTH_PORT`. An address typed without `http://` or
`https://` is taken as https, so write the scheme for a local gateway. The login view has an editable
*Server* field and remembers the last address. The session (both tokens) is kept in the
system keyring through `secret-tool`; if the keyring is not available the window says so and the
session lives only until the app is closed. Tokens are never written to a plain file.

Look at the window without a display (never run the binary directly from a shell, it never exits):

```sh
omarchy agent look app --size 1440x900 -- ./build/candeia --demo
omarchy agent look app --theme catppuccin-latte --language pt --keys "]" -- ./build/candeia --demo
# without Omarchy: takes the picture and quits
QT_QPA_PLATFORM=offscreen CANDEIA_THEME=dark OMARCHY_LOOK_SCREENSHOT=look.png OMARCHY_LOOK_SIZE=1440x900 ./build/candeia --demo
```

## Security

The texts on screen come from agents, so the app treats them as not trusted.

- **Server.** https. Plain http is accepted only on this computer (`localhost`, `127.0.0.1` or `::1`), because it
  carries the password and the tokens in clear; any other http address is refused on the login view, also when it
  comes from `CANDEIA_URL` or from the last one used, and nothing is sent to it. A redirect to another origin is
  not followed.
- **Opening the app from outside.** Any site can make a `candeia://` link and any program of yours can write to the app's socket
  (`$XDG_RUNTIME_DIR/candeia.sock`), so nothing in either is read: both only show the window.
- **Links.** A link in an answer, an artifact, a plan or a trace opens only when it is `http`, `https` or
  `mailto`. There is one filter (`src/links.cpp`) and no screen opens a link by itself.
- **No network from a text.** The QML engine has no network (`src/appengine.h`): an image of a remote address in a
  Markdown or HTML text is not fetched, on any screen, so notes with remote images show without them. What the app
  fetches on purpose has its own client (the server) or its own engine (the embedded browser).
- **Embedded browser.** Qt's default profile, which keeps nothing on disk; an unknown URL scheme is never handed to
  the system and an untrusted certificate is refused.
- **Files.** The settings (`~/.config/candeia/candeia.conf`: the server, the folders linked to projects, the local
  chat text not yet accepted by the server, with known secret shapes masked) and the cached catalog
  (`~/.cache/candeia/candeia/mark-catalog.ini`) are `0600` in `0700` folders, also when they already existed. The
  session is in the system keyring.
- **Downloads.** Models and the llama.cpp package come only over `https` from the pinned repository and revision, or, for a model outside
  the catalog, from the registry of the Ollama library (the link is built from checked parts, never received; the registry sends the blob to
  another `https` host, which is followed: the size and the sha256 are what vouch for the file); a redirect to anything
  but `https` stops the download; no cookie, credential or identifying header is sent beyond the name `Candeia`; the piece is
  `<file>.part` in the app's own folder, opened without following links, and never grows past the catalog's size. The package is opened
  by the app's own extractor (one top folder, only folders, files and links that stay inside it, no `..` or absolute path, size limits)
  after its sha256 matched, and put in place with one rename. Nothing is installed without the person's ok, and nothing is installed
  because of a request that came from another machine.
- **Model on this computer.** `llama-server` listens only on `127.0.0.1`, on a free port, behind an API key made for each start
  and given in the environment (`LLAMA_API_KEY`), never in the arguments, so the process list does not show it; the web
  interface is off, the app uses no proxy to talk to it and the process ends with the app, also when the app is killed
  (`PR_SET_PDEATHSIG`). From the app's environment it gets only `PATH`, `HOME`, `USER`, `LOGNAME`, `LANG`, `LANGUAGE`, `TZ`,
  `TMPDIR`, `TMP`, `TEMP`, `LD_LIBRARY_PATH`, `LC_*`, `XDG_*` (not `XDG_RUNTIME_DIR`) and the graphics families (`CUDA_*`,
  `HIP_*`, `GGML_*`, `MESA_*`...): never a `LLAMA_ARG_*`, which could change its address, key or web interface. The history of
  a chat is plain text, readable by you only.
- **Claude Code.** A local chat runs the `claude` of this computer with your permissions. From the app's
  environment it gets only `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `TERM`, `COLORTERM`, `LANG`, `LANGUAGE`,
  `TZ`, `TMPDIR`, `TMP`, `TEMP`, `CLAUDE_CONFIG_DIR`, `SSH_AUTH_SOCK`, the proxy and certificate variables,
  `LC_*` and `XDG_*`: the same list as the server (`packages/claude-code`). So a token exported in your shell
  (`GH_TOKEN`, an API key) does not reach it, and without the session bus and display variables its commands may
  not find the system keyring, open a window or use the clipboard. The terminal panel is yours and keeps the
  whole environment.
- **OpenCode.** It allows everything by default, so the app makes it ask (ADR 0089): it sends a configuration in
  `OPENCODE_CONFIG_CONTENT` (`tests/fixtures/opencode/config-content.json`) whose `policies` deny tools without a
  question and never save a rule. Before a session it reads `opencode debug config --standalone` in the folder and
  refuses to open when another source of configuration has `policies` of its own; a tool that changes things and ends
  without the person having allowed it stops the conversation. Permission cards offer "allow once" and "deny", never
  "always". The program gets only `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `TERM`, `COLORTERM`, `LANG`, `LANGUAGE`,
  `TZ`, `TMPDIR`, `TMP`, `TEMP`, `SSH_AUTH_SOCK`, the proxy and certificate variables, `LC_*` and `XDG_*` (not
  `XDG_RUNTIME_DIR`) and our `OPENCODE_CONFIG_CONTENT` and `OPENCODE_DISABLE_AUTOUPDATE`. The app never reads its login file.
  `tests/opencode-probe/permission_probe.py` repeats, by hand, against the installed program (no model call, an isolated
  folder and `HOME`), the proof the configuration rests on.

- **Codex.** It asks by default, but your own settings can change that, so the app sends its policy (`untrusted`
  approvals, `workspace-write` sandbox with no network, you as the only reviewer; `tests/fixtures/codex/policy.json`) in
  `thread/start`, `thread/resume` and every `turn/start`, checks that the program says it is in force, and refuses to
  open the conversation when it finds what would beat it: a rule that allows (`$CODEX_HOME/rules` or `~/.codex/rules`,
  `/etc/codex/rules`, `.codex/rules` of the folder and its parents), a trusted `PermissionRequest` hook (`hooks/list`)
  or an MCP server that approves its own tools (`config/read`). A command or file change that ends without your
  "allow" stops the conversation. Cards offer "allow once" and "deny", never "always"; a second question after the
  protected folder failed says that allowing runs the command without that protection. The program gets the same
  environment as OpenCode plus `CODEX_HOME` when you set it (never `OPENAI_API_KEY`, `CODEX_API_KEY` or
  `CODEX_ACCESS_TOKEN`). The app never reads `auth.json`: the account comes from `account/read` and `codex login status`.
  `tests/codex-probe/permission_probe.py` repeats, by hand, against the installed program (isolated `HOME` and
  `CODEX_HOME`, a fake provider on 127.0.0.1, no route out), the proof the policy rests on.

The app is not sandboxed: it reads and writes as your user.

## Shortcuts

Modifier shortcuts work anywhere, also while typing. Single keys only work when no text field has
the keyboard.

| Keys | Action |
|---|---|
| `Ctrl+B` | Show or hide the left bar |
| `Ctrl+Shift+A` | Cycle Agenda, Threads, Tasks and Artifacts |
| `]` | Fold or expand the right bar (single key) |
| `Alt+T`, `Ctrl+O` | New chat (asks for the Project; the "+" of the tabs and the icon of the left bar do the same) |
| `Ctrl+W` | Close the tab |
| `Ctrl+Tab`, `Ctrl+Shift+Tab` | Next or previous tab |
| `Alt+1` | Files |
| `Alt+2` | Artifacts |
| `Alt+3` | Browser |
| `Alt+4` | Terminal |
| `Esc` | Close the topmost: the menu of a thread, shortcuts, expanded panel, panel, search; with none open, interrupt the running Claude Code turn |
| `?` | Show the shortcuts (single key) |
| `F1`, `Ctrl+?` | Show the shortcuts, also while typing |
| `Ctrl+Q` | Quit (asks first while a Claude Code turn is running); closing the window only hides it |

## Layout of the code

C++ owns logic, state, network and processes (`Q_PROPERTY ... NOTIFY` and `Q_INVOKABLE`);
QML owns layout and keys, and every key binding is a `Shortcut` in `Main.qml`. `src/` is flat
and a new file needs no change to `CMakeLists.txt` (QML files and catalogs are collected into the
resources, and `tests/*_tests.cpp` are each their own test executable).

- `theme`, `translator`: the palette (the design system's, or Braid tokens derived from the live Omarchy one), rounding,
  fonts and language. `braidtokens.h` is generated from `packages/theme` (`pnpm generate:desktop-tokens`, at the root);
  a test of that package fails when it is out of date. Radii are `theme.corners[N]`, where N is the size on Omarchy.
- `appearance`: the desktop's light/dark preference, from the XDG settings portal (`xdg-desktop-portal-xapp` on Mint).
- `apiclient.h` is the interface for everything the app asks of the server; `httpapiclient` is the real
  one, `fakeapiclient` serves the tests and `--demo` (`demo.cpp` holds the made-up data).
- `threadlist` (context `threads`, `ThreadsView.qml`, `ThreadRow.qml`): the Threads mode of the left bar and the execution
  drawer, from `GET /api/threads`: the 100 newest and, when there are more, up to 100 of each situation but Finished, so an
  old thread that still awaits review is not left out by newer ones. A thread sits in the drawer of its situation (ADR 0045, `drawers`) or,
  while it runs, in the execution drawer; its id is the conversation's, which `getRequest` takes. The Reserved, Routines and Finished drawers stay at the
  foot of the list and open upwards, each scrolling its own rows. The API names the project
  only by its id: the name and the mark come from `GET /api/projects`. The card shows the status in words and its symbol
  (`StatusGlyph.qml`, the drawings of the web), a clock for a schedule that has not run yet.
  The button that changes the situation takes the place of the date under the pointer or the keyboard and opens
  `SituationMenu.qml` (drawn over the window; `Workspace` keeps which thread and where). `ThreadList::setSituation` moves the
  card at once, tells `PUT /api/threads/:id/situation` and puts it back when the server refuses. A thread with a schedule
  that stands has no button (the server answers 409).
- `tasklist` (context `tasks`, `TasksView.qml`, `TaskRow.qml`): the Tasks mode, the person's own tasks, from
  `GET /api/tasks/tracked`: the open ones by date, then the Reserved, Done and Cancelled drawers (ADR 0047). A series is one
  row, with its rule in place of the date, and the subtasks sit under their task. It only reads: a click on a card does
  nothing, because the app has no screen for a task.
- `claudestore`, `claudetranscript`: what the app reads (never writes) of Claude Code's own folder, `$CLAUDE_CONFIG_DIR`
  or `~/.claude`. One session by its id (its history on disk, its folder and branch, and whether a live `claude` process
  has it open, from the processes' registry), for the local chat that resumes it, and the folders Claude Code worked in
  lately, for the folder picker. No session is listed: the app has no catalog of them. It follows the files with inotify,
  no timer. Tests and `--demo` give it a fake folder (`tests/claudefake.h`, `Demo::seedClaudeSessions`).
- `claudeconversation`, `claudefollower`: the conversation of a local chat, from the Claude Code Session behind it. The
  conversation is a reducer that turns the lines of a transcript (or of the live `claude` stream-json) into the same
  `Turn`s and trace entries the other chat tasks use, with expandable results, diffs and subagent states; the follower
  keeps it in step with the file as another process appends to it (such a chat is read only, with "Continue here" to work
  on a copy). The tab is a chat task's tab like the others (project glyph, task name, route "Claude (local)"); inside,
  `chat` still marks it as driven by the local engine (`kind` "claude") and `workspace.activeClaudeSessionId` says which
  session is in front. `--demo --open-claude` opens one.
- `claudecode`, `processclaudecode`, `fakeclaudecode`, `claudelive`: talking to the local `claude`. `ClaudeCode` is
  the interface (like `ApiClient`): `start(ClaudeStartOptions)` gives a `ClaudeProcess` (stream-json lines in,
  lines and control requests out, generic `request`/`respond` for the control protocol); `ProcessClaudeCode`
  runs it, `FakeClaudeCode` replays recorded fixtures and records what was sent. `ClaudeLiveSession` is one per
  tab: it starts the process on the first message, queues messages sent during a turn, interrupts (`Esc`),
  resumes the same session, forks (`Continue here`) and ends the turn with status, usage and cost.
- `agentsession.h`, `agentprograms`, `claudeagent`, `acpclient`, `acpsession`, `opencodeclient`, `opencodepolicy`: the common
  client interface and the programs behind it (ADR 0089). `AgentSession` is a live conversation (what `Chat` calls on
  `ClaudeLiveSession` before) and `AgentClient` makes one and checks the program is usable (`checkSetup`); `Chat` knows
  only these, so nothing after them knows which program runs. `ClaudeAgentClient` puts Claude Code behind them;
  `OpenCodeClient` runs `opencode acp` (`AcpClient`: JSON-RPC over stdin/stdout; `AcpSession`: ACP into the same
  `ClaudeConversation` reducer, permission cards and queue). `agentprograms` is the one list of programs (id, screen name,
  executable and its variable, login command); `opencodepolicy` holds the configuration that makes OpenCode ask, the proven
  versions, the judgement of the other sources of configuration and the environment allowlist. A new program
  is one more `AgentClient` and one more row there. `tests/fixtures/fake-opencode` is an `opencode` that
  speaks ACP from a script (`tests/fixtures/opencode/*.json`), used through the real window by `opencode_ui_tests`.
- `codexclient`, `codexsession`, `codexpolicy`: the Codex of this computer (ADR 0092). `CodexClient` runs `codex app-server`
  and checks `--version` and `login status`; `CodexSession` is a thread (`thread/start`/`resume`), a turn (`turn/start`), the items
  into the same `ClaudeConversation`, approval requests into cards (`accept`/`decline`/`cancel` only) and the `ranUnasked` guard;
  `codexpolicy` holds the policy, the proven version, the environment allowlist and the checks of rules, hooks, MCP and the echo.
  `tests/fixtures/fake-codex` speaks the protocol from a script (`tests/fixtures/codex/*.json`) with the answers recorded from the
  real program (`tests/fixtures/codex/real`), used through the real window by `codex_ui_tests`.
- `localmodels`, `llamahost`, `localmodelclient`, `localchatstore`: a model that runs on this computer (ADR 0091).
  `localmodels` is the one catalog (name, who made it, repository and pinned revision on Hugging Face, file, size, sha256,
  minimum build, context) and what "downloaded" means, and the models outside it that the web asked for (`remember`, `fromSpec`,
  `model.json`, ADR 0100). `LlamaHost` is the one `llama-server` process: build check, start on
  `127.0.0.1` with a key per start, one model at a time (leases), idle stop, death with the app and the reason it could not
  open (`memory`, `process`...). `LocalModelClient` and `LocalModelSession` put it behind `AgentSession`: the stream into the
  `ClaudeConversation` reducer, stop, trimming by the server's own tokenizer, effort only when the template accepts it. The
  history is `LocalChatStore`. `tests/fixtures/fake-llama-server` is a `llama-server` of the tests (script in
  `$FAKE_LLAMA_SCRIPT`, log in `$FAKE_LLAMA_LOG`) used by `llamahost_tests`, `localmodels_tests` and, through the real window,
  `localmodel_ui_tests`; no real server or model runs in the suite. `llamareal_tests` is the one that would: it is skipped unless
  `CANDEIA_REAL_LLAMA_SERVER` (a llama.cpp release) and `CANDEIA_REAL_LLAMA_MODEL` (a small public `.gguf`) are set, and then
  runs `LlamaHost` against the real program (key, loopback, stream, cancel, death with the app killed). It downloads nothing.
- `modelfit`, `filedownload`, `tarextract`, `llamainstall`, `modellibrary`, `ModelsView.qml` (ticket #531, ADR 0091): `modelfit` is the
  "fits this computer" rule and the measurements behind it; `FileDownload` is one file from `https` (resume by `Range`, progress, stop,
  free space before and during, sha256 off the main thread, rename and mark); `TarExtract` reads a `.tar.gz` (its own inflate and ustar/pax
  reader, no system `tar`); `LlamaInstall` keeps the pinned official llama.cpp package; `ModelLibrary` is the one object the screen and
  ticket #532 use (`models()`, `download(id)`, `download(id, spec)` for a model outside the catalog, `stop(id)`, `remove(id)`, `changed()`,
  the program's state). Tests use
  `tests/fileserverfake.h` (a file server on 127.0.0.1: ranges, drops, stalls, redirects, wrong answers), tiny files in place of the
  models (`LocalModels::CatalogOverride` and, for those outside the catalog, `LocalModels::RemoteOverride`, only a test makes one) and
  `tests/tarbuilder.h`; no test of the suite reaches the internet.
  `downloadreal_tests` is the one that would: skipped unless `CANDEIA_REAL_DOWNLOADS=1`, then it downloads the official llama.cpp package
  and a 1 MB public model into a temporary folder, resumes it, runs the real program on it and deletes everything.
- `claudeasks`: what the CLI asks the host in the middle of a turn. A `can_use_tool` request becomes a card in the
  turn (permission with the tool and what it will do, a multiple choice question as buttons plus a free-text "Other" field, the plan of plan mode) and
  its answer becomes the control response: allow once, allow always for the session (only an `addRules` rule with the
  destination `session`, never the mode or a file of the repository; the button says whether that is one command or every
  call of the tool), deny. The composer's mode chip
  (`ClaudeModeChip`) offers default, accept edits and plan for the session (never the mode that skips every
  permission, and every session is started with `--permission-mode` so the user's own default cannot choose bypass; a session
  the CLI reports in bypass gets a warning with a way back to Default); a window that is inactive gets a desktop notification when a turn ends or a card waits
  (`Chat::setNotifier`, `notify-send` in `main.cpp`).
- The route of a chat message (`chatrules`, `Chat::dispatch`): a message goes where the web's would. A new conversation goes to
  `POST /api/requests` (the assistant), or to `POST /api/requests/model` when the chosen model is the Claude of the subscription
  (ADR 0037) or the person entered model mode; an open one stays on its route. The commands are the web's: `/modelo`, `/claude`,
  `/openai` and `/openrouter` (with or without a message) enter model mode, `/app` leaves it, `/model` opens the choice of the model.
  A message that is only the link of a YouTube video asks for its transcription, and a model of a computer of the person goes to
  `POST /api/ai/machines/{id}/turns` (ADR 0093), never to a server in its place. A message refused for sensitive data comes back with
  "Send anyway"; the refusals only the server can explain (a missing key, a computer that is off) show its own words.
- Which model answers (`modelpicker`, `modelrules`, `ModelSheet.qml`, as `chat.picker`): the web's sheet, opened by the chip of the
  composer or by `/model`. A tab for the favourites (kept in the local settings), one for the models of the person's computers and one
  for each connected provider; each model once, with its connections when there is more than one; the effort, "Think before answering",
  the fast mode and Ultracode as the connection takes them; the search, in the tab in front. The button at the top changes whose model it is: the
  conversation's (each tab has its own), the router's or an agent's, saved at once. A new agent and a new provider are made on the web.
  `modelrules` is the web's `lib/model-picker`, and `modelrules_tests` and `chatrules_tests` run the cases the web's own code
  answered (`apps/mobile/app/src/test/resources/fixtures`, read through `CANDEIA_WEB_FIXTURES`): a rule changed there fails here. The logos
  (`src/marks`, `src/brandart.h`, drawn by `brandmarks`) are generated from the web's by `pnpm --filter @repo/mobile run generate:marks`.
  A turn that one of the person's agents answered shows its name on top (`agent` of the turn). The local Claude chat has its own list,
  from Claude Code itself.
- `claudecommands`: the `/` list of a local chat. The session announces its commands, skills and agents on
  `initialize` (description and argument hint already read from the user, project and plugin files); the terminal-only
  ones (a fixed list plus `init.terminal_slash_commands`) are left out and never sent. `chat.claudeSlash` is the
  list (filter by what is typed, highlight, `slashMove`, `slashAccept`), `ClaudeSlashList.qml` draws it; Enter on a
  command that takes no argument sends it as the message text, else `/name ` waits for the argument; `Esc` closes
  the list before it would interrupt a turn. Typing `/` (or opening the model chip) starts the session's `claude`
  without a message so it can announce itself (`chat.prepareClaude`). `chat.claudeModelInfo`, `chooseClaudeModel`,
  `chooseClaudeEffort` and `ClaudeModelChips.qml` are the chips (each opens a list: `ClaudeModelMenu`, `ClaudeEffortMenu`) (also `/model`, `/effort <level>`): a running process is
  asked (`set_model`, `apply_flag_settings`); when it refuses, `ClaudeLiveSession` closes it, waits for it to leave and
  starts a new one resuming the same session. `/clear` swaps the session id inside the process: the tab follows it.
- `ViewBlocks.qml`, `ViewBlock.qml`: the screen of an artifact (ADR 0074). The server sends it ready in JSON blocks (`view`)
  when an artifact is read, `viewBlocks` in `domain` turns them into the model, and one `ViewBlock` draws each: this app
  computes nothing and formats nothing. A color is the name of a token, resolved by the live theme; a block this build
  does not know shows its `say` text. A new block of the contract needs a case here, in the web and on Android.
- `filementions`, `imageattach`: the composer of a local chat. `@` lists the files and folders of the session's
  folder (`git ls-files --cached --others --exclude-standard` on the `LocalRunner`, so .gitignore is respected; a folder that
  is not a repository is walked, honouring its root `.gitignore`), narrows as the word grows and writes `@path` (`@"a path"` with spaces), which is how Claude Code
  reads a file mention. A picture pasted (`Ctrl+V` with only an image on the clipboard, or image files copied) or dropped on the
  box (files, or the image bytes of a page) is attached (`chat.images`, at most 10, scaled down to 2000 px / 3.5 MB) and goes with the message as image blocks ahead
  of the text, which carries `[Image #n]` markers. In a chat task `@` still attaches Artifacts.
- `claudeopener` (context `claudeOpen`, `OpenFolder.qml`): what is asked before a local chat starts in its project's
  folder: an optional name (`-n`) and, inside a git repository, a new worktree (`-w`, made by Claude Code itself so the
  repository's `WorktreeCreate` hook runs). The session gets a fresh id (`--session-id`) and its process starts at once.
  `-p` skips Claude Code's trust question, so the app asks for a folder it does not know (not `hasTrustDialogAccepted` in `.claude.json`
  for exactly that folder, and not confirmed here before); it only ever reads `~/.claude.json`. While the hook runs the
  process is silent: the tab says "Making the git worktree" with the elapsed time (wait up to 20 minutes), and shows the
  hook's own words when it fails (`ClaudeStartStrip.qml`).
- The right bar follows the local chat in front (`inspector.claudeActive`): the project row and panel show its
  project and, below the folder link, the folder and repository Claude Code runs in; `worktree` reads git from that
  folder (so Worktree, Commits, Files, Terminal and Browser follow it), the subagents come from its trace and Context %
  is what Claude Code reported (`ClaudeConversation::usage()`, fed by the transcript lines and by `applyResult` for the
  live `result`), with the cost of the last turn and of the session. Any other chat task brings the old bar back.
- `newchat` (`Alt+T`, `Ctrl+O`, the "+" of the tabs and the icon of the left bar, context `newChat`, `NewChat.qml`): the new
  chat flow. It lists the Projects of the server (the last one used, for each server and user, comes chosen; the
  last row makes a new one from a name of 1 to 60 characters), reuses a project whose name is the typed one
  (whatever the case: `POST /api/projects` answers 409, so the desktop never relies on it) and ends in
  `Chat::openNewChat(project, folder)`: a tab whose first message goes with that `projectId` (and `tabs()` entry
  `folder`, the folder linked to the project when it is still there, for the chat that runs Claude Code in it). Without a folder the route
  follows the model chosen in the composer. That first message also puts the chat's card in the
  execution drawer at once, "preparing" (`Workspace::chatRunStarted`, `ThreadList` pending rows), until the list of the API has
  the thread with the same id. `--demo --new-chat` opens the flow.
- `folderlinks` (context `folderLinks`, `FolderPicker.qml`, the project panel of the right bar and the new chat): the folder
  link (ADR 0032), which folder of THIS computer a Project is linked to. It is kept only in the local settings, for each
  server and user (`Session::accountKey`) and project id, never stored on the API; one folder per project; link, change and unlink
  in the project panel and in the new chat (a folder of this computer becomes the Project of the same name, editable, or
  reuses it whatever the case; a linked project is marked in the list). `folderOf(projectId)` is "the folder of project X on
  this machine" (`folderExists` says whether it is still there: a folder that vanished is warned about with a way to choose
  another, and the new chat does not start for that project until another folder is chosen or the link is removed). The folder is chosen among the recent folders (`folderLinks.recent`, from `claudestore`), a typed path or the
  system's picker.
  `Worktree::setFolderLinks`: the repository is found in the linked folder first. `--demo` links two projects, in a file
  of its own that is thrown away.
- Local chat (ADR 0032, `Chat::openNewLocalChat`, `localchatreporter`): a new chat of a Project that has a folder on this
  computer goes through the options of `claudeopener` (`ClaudeOpener::openForProject`: session name, new git worktree, the
  question about a folder Claude Code does not know) and runs the local `claude` there. It is a chat task of route `local`; without a
  folder the server's routes are used, with the same models as the web. `LocalChatReporter` sends each turn to
  `PUT /api/requests/local/{sessionId}`, saying which program answered (`program`: `claude` or `opencode`, as the tab says; a conversation is
  person, program and session; the outbox entries carry it too): preparing, running, waiting, completed, failed, cancelled (Esc) or interrupted (the
  process died or the tab was closed), at once and then about once a minute while open. The title is sent only when the
  person named the session. What the network lost is sent again in order; what the API refuses for good (any 4xx but 401,
  408 and 429) is dropped; what was not settled is kept in the local settings per account, and a turn left open by a
  previous run is reported interrupted at the next sign-in. Known secret shapes are masked (`redaction`, the rules of the
  API) before a text is cut, kept or sent. Opened from the list, a Claude session (`localSessionId`)
  is resumed when it is on disk here and the project's folder exists; else the conversation is only read, from the API.
  The execution drawer lists only what the API reports, so a local chat is in it like any other chat task.
- `machinereporter`, `machineprograms`, `machinemodels`: what the API is told of this computer (its programs and its models, ADR 0090) and the
  downloads the person asks for, stops or deletes from the web (a model outside the catalog comes with its spec; a delete a chat is
  answering with is refused and the model says `in_use` until it is asked for again or goes). `machinemodels` is the only one that turns such
  a request into an action of `modellibrary`, and it never sets a program up. The report holds at most 100 models.
- `remoteturnrunner` (ADR 0093): runs, with no screen, the turns the person asks for in the web: the poll of the orders, the API's "yes" before
  anything runs, one `LocalModelSession` per conversation (resumed from `LocalChatStore`), the progress through `LocalChatReporter`
  (program `local-model`, which now carries this computer's id, `machineId`) and the stop orders. `remoteturn_tests` runs it over the
  fake `llama-server` and the fake API (`pushOrder`, `expireOrder`, `cancelOrder`).
- `background` (context `backgroundMode`), `singleinstance` (ADR 0101): starting with the computer and staying open with the window
  closed, and one app per person. `tests/oneapp_tests.cpp` runs the real program twice.
- `remotefolders` (ADR 0102): the folder choice of a project on the web and the phone. The same poll brings folder requests (`folderRequested`), which
  are answered instead of accepted: the folders inside one of the home folder (names, whether each is a git repository, the project linked to
  it), or the folder link of a project. Every path is relative to the home and checked here again on its real path: nothing outside the home,
  nothing hidden, no file. The disk is read off the window's thread and only the folder link is ever written.
- `session`, `sessionstore`: the sign-in state machine and where it is kept.
- `workspace`: what the window shows (bars, mode, panel, overlay) as properties.
- `domain`: data from the API. Every project reference carries the project's mark in use, a glyph id and a hue
  (ADR 0034); the desktop works none of it out.
- `markcatalog` (context `markCatalog`): the drawings of those glyphs, from `GET /api/projects/mark-catalog`. The
  copy kept for each server in `mark-catalog.ini` of the app's cache folder is read at sign-in and revalidated
  (`If-None-Match`); a glyph it does not know asks again. With no drawing the mark's place stays empty
  (`ProjectGlyph.qml`).
- `tones`: the oklch tones of a project's hue (the neutral one is the theme's `muted`) and of the artifact types.
- `*.qml`: the shell (`Main`, `LeftSidebar`, `ChatTabs`, `ChatStream`, `Composer`, `RightBar`,
  `ContextPanel`, `ShortcutsOverlay`, `LoginView`), the shared atoms (`Icon`, `ProjectGlyph`,
  `ProjectMark`, `Divider`, `IconButton`, `Field`) and one file per panel.

Every visible string is `qsTr("...")` with an entry in `src/i18n/en.json` and in `pt.json`; the
catalog test fails on a missing or extra key or a different placeholder.

## Keeping Qt 6.4 working

Mint 22 has Qt 6.4.2 and Omarchy a much newer Qt. What only shows on the old one:

- A layout inside a layout, made by a `Repeater` or a view, keeps the first height of a wrapped text or a `Flow`. Use
  a `Column` with widths there (see `TurnView`, `ClaudeTraceEntry`), or wrap the inner layout in an `Item`.
- A layout may read a child that was just removed if the window is resized before the next frame, and crash:
  `layoutguard` prevents it, and the lists of the left bar are `Column`s.
- `Shape` has no curve renderer: draw with `SmoothShape`, or thin lines vanish at 100% scale.
- Properties newer than 6.4 (`Layout.verticalStretchFactor`, for one) stop the whole window from loading.
