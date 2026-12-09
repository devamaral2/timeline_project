---
name: wearable-workout-data
description: "Wearable workouts (.fit): read with read_fit_file, save with save_workout."
version: 2.0.0
author: Hermes Agent
license: MIT
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [fitness, FIT, Zepp, Amazfit, Garmin, workout, running, Gmail attachments]
    related_skills: [google-workspace]
---

# Wearable workout data

The `.fit` files a watch app (Zepp/Amazfit, Garmin) emails are read by the
`read_fit_file` tool, not by scripts. This skill used to ship two Python scripts
(`fit_to_braid.py`, `fit_summary.py`); they are gone, and the decoding now lives
in the API (`apps/api/src/api-core/fit/fit-workout.ts`, spec #321, ticket #331).
The pi agents `email` and `geral` carry the same instructions in
`apps/api/src/api-core/agents/profiles/skills/treinos-do-relogio/SKILL.md`.

## Procedure

1. **Get the files.** Zepp Health sends one "backup de dados de treino" e-mail per
   activity, filename `ZeppYYYYMMDDHHMMSS.fit`. Search Gmail for it
   (`from:<sender> has:attachment newer_than:7d`), read each message for its
   attachments, and download each `.fit` attachment (`download_attachment`, which
   returns a `ref`; the bytes never come back to you).
2. **Read it.** Call `read_fit_file` with the `ref`. It returns `workout`, which
   is already the arguments of `save_workout` (type, local start with offset,
   session numbers, laps, zones, GPS track and `sourceFile`), plus `recordWindow`.
   FIT is binary: never try to read it as text.
3. **Save it.** Call `save_workout` once per file with `workout` exactly as it came.
   Do not retype, round or recompute a number. The API names the artifact,
   creates the training task and files both in the "Saúde" project.
4. If `read_fit_file` says `alreadyImported`, the file already became a workout
   (the file name is the key): do not call `save_workout`. If it returns an error
   (more than one session, more laps than `save_workout` accepts, a corrupt file),
   tell the user which file and why; do not split, trim or type the numbers by hand.
5. Report one line per session (name and date). If `read_fit_file` or
   `save_workout` is not among your tools, say so and stop: do not fall back to
   a text artifact.

## What the tool already corrects (do not redo it)

- Headline numbers are the **session** message's, never the average of the
  records: a run-then-walk session reported 5.00 km/h in `session` against
  5.60 km/h averaging non-zero records. Records only give the shape.
- **Cadence is per-leg on many Zepp files**: `avg_cadence` 60 with 3000 steps over
  25 min is 120 steps/min. The tool reports total steps and steps/min.
- `time_in_hr_zone` has **six** positions: time below zone 1, then Z1..Z5 (there
  is no Z6). The bpm cuts live in the watch app, not in the file: never invent
  bpm ranges.
- Distance zero (or none) is a **free training**, which never claims a distance.
- Zepp file names carry **local** time and `session.start_time` is UTC; the
  difference is the offset in `startedAt`.
- The last records often keep logging after the workout stops: their heart rate
  is the recovery tail, not the workout's.

## Without a file

If the user only told you about a workout, call `save_workout` with what they
said: `type`, `startedAt`, `durationSeconds` and `activity` for `walking_running`.
Never invent a number, a lap or a route.
