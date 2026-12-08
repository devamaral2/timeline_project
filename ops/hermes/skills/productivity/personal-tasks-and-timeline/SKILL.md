---
name: personal-tasks-and-timeline
description: "Braid MCP: user's tasks, artifacts, recurrences."
version: 2.3.0
author: Hermes Agent
license: MIT
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [tasks, todo, agenda, calendar, artifacts, notes, braid, mcp, personal]
    category: productivity
    related_skills: [news-briefing, email-inbox-triage, youtube-content, wearable-workout-data]
    requires_toolsets: []
---

# Personal Tasks and Artifacts (Braid MCP)

The user's own tasks, artifacts and recurring series live in Braid, reached
through the tools of the `braid` MCP server. This is their real system of record:
prefer it over a scratch file or a new local tracker whenever they say "crie uma
tarefa", "marque na agenda", "anote", "salve um resumo".

## When to Use

- "Crie uma tarefa / um lembrete / um compromisso / uma nota" that belongs to the
  user's own list, not a file or a chat message.
- "O que tenho para hoje / o que está pendente" over their tasks or agenda.
- Editing, completing or cancelling a task they already have.
- Reading, creating or rewriting an artifact (note, news, e-mail summary,
  YouTube transcript).
- A recurring personal series ("todo dia às 7h").
- Something the user wants **you** to do by yourself at a time or on a routine
  ("todo dia útil às 7h, resuma meus e-mails"): a scheduled task.

Not this skill when they mean their Google Calendar (use `google-workspace`) or
a work tracker such as GitHub or Jira.

## Vocabulary

There are two things: **tasks** and **artifacts**. Both live in a **project**;
without a choice, in the default `diario`.

- A task **without** `status` only marks a time in the agenda.
- A task **with** `status` is something to be done, tracked until it is finished.
- An artifact is a text or record the user reads: a note is an artifact.

"Evento" and "nota" in the user's speech map to these: an appointment is a task
without `status`; a note is an artifact of type `text`. There is no delete tool.

## Tool surface

| Need | Tool |
|---|---|
| Appointment in the agenda | `create_task` with `startedAt` / `estimatedFinishAt`, no `status` |
| Something to do | `create_task` with `status: "todo"` |
| Read / edit a task | `get_task` (`id`), `update_task` (`taskId`, `expectedRevision`) |
| Agenda in a time window | `list_agenda_tasks` (`from`, `to`, `actor`, `kind`, `tag`, `cursor`) |
| Open and tracked tasks | `list_tracked_tasks` (`status`, `priority`, `actor`, `tag`, `q`, `from`, `to`) |
| Venue or address | `search_places` first, then pass the returned `label` as `location` |
| Create / read artifacts | `create_artifact`, `get_artifact` (`id`), `list_artifacts` |
| Rewrite an artifact | `update_artifact` (`artifactId`, `expectedRevision`; `body` replaces the whole text) |
| Projects | `list_projects`, `create_project` (`name`) |
| A workout that happened | `save_workout` (see below) |
| Recurring series | `create_recurrence`, `get_recurrence` (`id`), `update_recurrence` (`recurrenceId`, `expectedRevision`), `list_recurrences` |
| Something you do by yourself later or on a routine | `create_scheduled_task` (`name`, `instruction`, `mode` and its date, time and frequency) |

If these tools are not available in the session, say so and stop. Do not call the
MCP server over HTTP by hand: the allowlist in the configuration is the owner's
decision.

## Projects

When the user names a project ("no projeto Casa"), call `list_projects` and
match the name ignoring case and accents. To create or move something, pass the
project `id` as `projectId` (`create_task`, `create_artifact`,
`create_recurrence`, `update_task`, `update_artifact`); `null` on an update
moves it back to `diario`. Call `create_project` when they want a project that
does not exist yet, and never guess another one. To answer a question about a
project, filter `list_tracked_tasks`, `list_agenda_tasks` or `list_artifacts`
by `projectId`; "not finished" is `status: ["todo","toDefine","doing","inHold"]`.

## Scheduled tasks

The app itself runs the instruction at each occurrence, so use
`create_scheduled_task` and never your own scheduler or cron. A series the user
carries out stays a recurrence. Never invent the time, the day or the frequency:
ask. After creating, tell the rule and the next run the tool returned. While you
are carrying out a scheduled task, do not create, change or delete one.

## Fields of a task

- `kind`: `common` (default), `meal`, `sleep`, `training`.
- `status`: `todo`, `toDefine` (no date yet), `doing`, `inHold`, `done`,
  `cancel`, `missed`. On update, `null` removes it.
- `priority`: `urgent`, `high`, `medium` (default), `low`.
- `longRunning`: stays out of the agenda, always has a status, never repeats.
- `description`, `location`, `tags`, `startedAt`, `estimatedFinishAt`,
  `finishedAt`.

## Artifacts

`create_artifact` takes `type`, `name`, `body` (markdown), `tags`, `taskIds` and
`idempotencyKey`. It creates only free-text types:

| `type` | What it is | How to write it |
|---|---|---|
| `text` | A plain note (default) | free markdown |
| `news` | A round-up of news | the card format below |
| `email_summary` | A summary of the inbox | the card format below |
| `whatsapp_summary` | A summary of WhatsApp conversations | the card format below, with an "Abrir no WhatsApp" link per chat |
| `youtube_transcript` | A YouTube video | only the video link: the app transcribes it |

**YouTube videos.** To save, transcribe or summarize a YouTube video, call
`create_artifact` with `type: "youtube_transcript"` and the video link as the
whole `body`. Do not fetch subtitles or write the transcript yourself (not even
with `youtube-content`): the app downloads the video, transcribes it, names the
speakers and builds the document with the official YouTube player in the day's
"Leitura diária". Tell the user the transcription is on its way.

**News, e-mail and WhatsApp summaries** are drawn as cards and a body without
`##` headings is refused. Gather the content with `news-briefing` or
`email-inbox-triage`, but write the body in this format. In a WhatsApp summary,
`De:` names the chat or the contact and the last paragraph of each card links to
it with `https://wa.me/<number>`:

```markdown
One opening paragraph: the overview.

## Group (news: the section, like Economia; e-mail and WhatsApp: Pedem resposta, Para saber, Sem ação)

### Item title (one card each)
De: Sender name · 09:12
The text of the item.
Prazo: hoje, 18h
Fontes: [Site](https://…) · [Other site](https://…)

[Responder](https://…)

## Group of one-line items

- **Sender:** what it says.
- [Title](https://…): what it says.
```

`De:`, `Prazo:` and `Fontes:` are optional lines; a paragraph made only of links
becomes the card's buttons. Choose the type that says what the text is; the type
cannot be changed by `update_artifact`.

**WhatsApp daily summary, on your initiative.** On your own daily run, read the
important conversations with your WhatsApp tools and call
`save_whatsapp_summary` with the card body. Do not use `create_artifact` for it:
the summary belongs in the day's "Leitura diária", which the API finds or creates
(a fazer, às 18h) and reopens when the summary arrives. Save once a day; calling
it again on the same day updates the same summary. Each card's last paragraph is
the link to the chat, `[Abrir no WhatsApp](https://wa.me/<number>)`.

**Night of sleep, on your initiative.** After you read a night from the watch,
call `save_sleep_night` once per night, with `date` (the day the person woke up,
`YYYY-MM-DD`), `trackedSleepTime` (minutes), `score` and only the fields the watch
gave you (`bedtime`/`wakeTime` as local `HH:MM`, the stage minutes, resting heart
rate, awakenings; zero is a value). The first call for a date creates the sleep
artifact "Noite de DD/MM" and the task "Dormir"; calling again for the same date
updates them, so a corrected night is safe to resend. Build the key from the date
and the time of this read (`sono:<date>:<HHMM>`) and reuse it only to retry the
identical call within the same run: a later read of the same night needs a new
key, and on a 422 (key already used with other data) call again with a new key.

**A workout that happened** ("registre meu treino", "salve a esteira de hoje",
or a watch export you just read) is always `save_workout`, never `create_task`
alone and never `create_artifact`. Types: `walking_running` (outdoor, with
`activity`), `treadmill`, `free_training` (heart rate only). From a `.fit` file,
use `wearable-workout-data`, which builds the arguments for you. It creates the
workout artifact and the training task in the "Saúde" project. A workout the
user is only **planning** is still a task (`kind: "training"`).

## Procedure

1. **Create with an explicit, stable idempotency key**, such as
   `tarefa:jogar-bola:2026-11-08`. Reuse it on a retry of the same item and use a
   new one only for a genuinely new item.
2. **Set the fields you were given, not defaults you invented.**
3. **Datetimes carry an offset**: `2026-11-09T21:00:00-03:00` for this user
   (America/Sao_Paulo).
4. **List before creating** when the request sounds cumulative ("mais um
   treino"): the same name may already be open.
5. **Read it back before reporting.** `create_task` returns `{"taskId": ...}` and
   `create_artifact` returns `{"artifactId": ...}`; confirm with `get_task` or
   `get_artifact` and report what you actually see.
6. **Report in one line**: name, status or artifact type, and the date when one
   was set. When a request to create something has no time, pick the smallest
   defensible window (starting now, about one hour), say which window you used and
   offer to change it: a task without a date does not show in the agenda. This
   never applies to a scheduled task: without a time, ask.

## Pitfalls

- Claiming success from the create response alone.
- Editing without reading: every `update_*` needs the current `revision`.
- Reusing an idempotency key for a different item.
- Leaving duplicates behind: if an undated task with the same name exists,
  schedule that one or set it to `cancel`, and say which you did.
- Treating Braid as Google Calendar: they are separate stores.
