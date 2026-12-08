---
name: wearable-workout-data
description: "Wearable workouts (.fit/.gpx/.tcx): analyze, save to Braid."
version: 1.1.0
author: Hermes Agent
license: MIT
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [fitness, FIT, Zepp, Amazfit, Garmin, workout, running, Gmail attachments]
    related_skills: [google-workspace]
---

# Wearable workout data

Turn activity exports from a watch app (Zepp/Amazfit, Garmin, Coros, Polar) into
the numbers the user actually cares about: distance, pace, HR, calories, splits,
time in zone.

## When to Use

Load this when the user asks about a workout, activity, training session or
their exercise history and the data lives in an export file (`.fit`, `.gpx`,
`.tcx`) — typically attached to a Zepp/Garmin backup email — or when they ask
for a comparison/evolution across recent workouts.

## Procedure

1. **Get the files.** Wearable apps email their exports (Zepp Health sends one
   "backup de dados de treino" per activity, filename `ZeppYYYYMMDDHHMMSS.fit`).
   Search Gmail broadly — `from:<sender> has:attachment newer_than:90d` — list
   every message, then dedupe by attachment filename and pick the newest. See
   the `google-workspace` skill, "Downloading attachments".
2. **Confirm the decoder, then parse.** `pip install fitdecode`, verify with
   `python -c "import fitdecode"`, and run `scripts/fit_summary.py FILE.fit [...]`
   from this skill. It prints session, laps, HR zones and the record window.
   FIT is binary — never try `read_file`, `strings` or a text editor.
3. **Trust the `session` message for headline numbers**, the `lap` messages for
   splits, and `record` messages only for shape (first/last HR, continuity,
   gaps indicating pauses).
4. **Report in the pattern below**, most recent workout first.

## Field and unit gotchas

- FIT stores metres and metres/second. km/h = m/s × 3.6; pace = 1000 / (m/s)
  seconds per km (`pace()` in the script). Always print the unit.
- **Session average speed and record-average speed disagree whenever the session
  mixes efforts.** A run-then-walk session reported 5.00 km/h in `session`
  against 5.60 km/h from averaging non-zero record speeds. Quote the session
  value plus the per-lap splits; never blend the two into one "real" speed.
- **Cadence is per-leg strides/min on many Zepp files.** `avg_cadence` 60 with
  `total_strides` 3000 over 25 min is ~120 steps/min, not 60. Compute
  `total_strides / duration × 60` and report steps/min, saying which it is. Other
  watches count strides there; both scripts tell them apart by the cadence.
- `time_in_hr_zone` is a fixed 6-element array: the time BELOW zone 1 first, then
  Z1..Z5 (report them as "<Z1", "Z1" ... "Z5"; there is no Z6), in
  seconds, summing to roughly the timer time. The bpm boundaries live in the
  app, not the file — give zone percentages and say the cuts are the user's
  app settings. Don't invent bpm ranges.
- `sport=generic` with `total_distance = 0` means no distance was tracked
  (strength, indoor free training, HR-only mode). Report duration, HR,
  calories and training effect; never claim a distance.
- Zepp filenames carry **local** time while `session.start_time` is **UTC**.
  Derive the offset from the two, then report the local clock time.
- The final records often keep logging after the workout stops; `hr_last` 80
  against an avg of 130 is the cooldown/recovery tail. Use `avg_heart_rate` /
  `max_heart_rate` from the session for headline HR.
- Training effect fields: `total_training_effect` (aerobic) and
  `total_anaerobic_training_effect`, plus `training_load_peak`. Report them as
  the app does (e.g. "aeróbico 3,0 / anaeróbico 1,5").

## Reporting pattern

Plain text, no markdown, in the user's language (pt-BR for this user). Per
workout, in this order: modalidade (sport/sub_sport), horário local, duração,
distância, ritmo médio, calorias, FC média/máx/mín, passos + cadência, training
effect, parciais por km com FC de cada uma, e % em zona. Lead with the newest
file and include its filename so the user can trace it back.

Then: say where the `.fit` files were saved, and **offer** the follow-up
(comparison with previous months, spreadsheet, document) instead of building it
unasked.

## Saving to Braid

**Every workout you create for the user is a Braid workout artifact**, saved with
the `save_workout` tool of the `braid` MCP server: never `create_artifact`, never
a bare `create_task`, never a text note.

1. Run `scripts/fit_to_braid.py FILE.fit [...]` with the same interpreter. It
   prints a JSON array whose objects are already the arguments of `save_workout`
   (type, units, local start with offset, splits, running form, GPS track).
2. Call `save_workout` once per object, copying it as it is and adding only
   `idempotencyKey` (`treino:<yyyymmddhhmmss of the start>:<HHMM of now>`). Do
   not retype, round or recompute a number.
3. The API names the artifact, creates the training task and files both in the
   "Saúde" project. Saving the same session again updates it, so resending is
   safe.
4. Report one line per session: name and date.

A file the script prints as `skipped:` (more than one session, or more laps than
`save_workout` accepts) is not saved: tell the user which one and why. Do not
split it, trim it or type its numbers by hand.

If `save_workout` is not among your tools, say so and stop: do not fall back to a
text artifact. Without a file (the user told you about a workout), call
`save_workout` with only what they said: `type`, `startedAt`, `durationSeconds`
and `activity` for `walking_running`.

## Scripts

- `scripts/fit_to_braid.py` — the arguments of `save_workout`, one object per
  `.fit` file.
- `scripts/fit_summary.py` — session/lap/zone/record summary for one or more
  `.fit` files. Run it with the interpreter that has `fitdecode`.
