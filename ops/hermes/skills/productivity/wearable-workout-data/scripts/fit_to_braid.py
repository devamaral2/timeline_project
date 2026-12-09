#!/usr/bin/env python3
"""Turn FIT activity files into the arguments of Braid's `save_workout` tool.

usage: python fit_to_braid.py FILE.fit [FILE2.fit ...]

Prints a JSON array, one object per file, ready to pass to `save_workout`
(add only `idempotencyKey`). All unit conversions happen here, so nothing has
to be retyped or recomputed: steps per minute (not strides per leg), metres,
km/h, centimetres, local time with offset and a downsampled GPS track.

Requires fitdecode (see fit_summary.py).
"""
import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone

import fitdecode

DEFAULT_OFFSET_MINUTES = -180  # America/Sao_Paulo, when the file name has no local time
MAX_ROUTE_POINTS = 120
MAX_SPLITS = 1000  # o limite do `save_workout`
SEMICIRCLES = 180.0 / 2 ** 31


def val(frame, field):
    try:
        return frame.get_value(field) if frame.has_field(field) else None
    except Exception:
        return None


def number(frame, *fields):
    for field in fields:
        value = val(frame, field)
        if isinstance(value, (int, float)):
            return value
    return None


def read(path):
    sessions, laps, records, zone_frames = [], [], [], []
    with fitdecode.FitReader(path) as fit:
        for frame in fit:
            if frame.frame_type != fitdecode.FIT_FRAME_DATA:
                continue
            if frame.name == "session":
                sessions.append(frame)
            elif frame.name == "time_in_zone":
                zone_frames.append(frame)
            elif frame.name == "lap":
                laps.append(frame)
            elif frame.name == "record":
                records.append(frame)
    if len(sessions) > 1:
        # Laps e registros das sessões vêm misturados: melhor recusar do que gravar um treino somado.
        raise ValueError("%d sessions in %s: multi-session files are not supported" % (len(sessions), path))
    return (sessions[0] if sessions else None), laps, records, zone_frames


def zones_of(session, zone_frames):
    """Seconds below zone 1 followed by zones 1 to 5: from the session or, without it, from its `time_in_zone` message."""
    zones = val(session, "time_in_hr_zone")
    if zones:
        return zones
    for frame in zone_frames:
        if val(frame, "reference_mesg") in ("session", 18) and val(frame, "time_in_hr_zone"):
            return val(frame, "time_in_hr_zone")
    return None


def steps_of(path, session, duration):
    """Total STEPS. The FIT profile counts strides (two steps), but Zepp writes steps in `total_strides`:
    the average cadence (strides per leg per minute) tells which of the two the file used."""
    # Um `total_strides` zerado não esconde o `total_cycles` (a mesma escolha do fit_summary.py).
    raw = number(session, "total_strides") or number(session, "total_cycles")
    if not raw:
        return None
    cadence = number(session, "avg_running_cadence", "avg_cadence")
    if cadence and duration:
        cadence += number(session, "avg_fractional_cadence") or 0
        return raw * 2 if raw / (duration / 60) / cadence < 1.5 else raw
    return raw if os.path.basename(path).startswith("Zepp") else raw * 2


def kind_of(sport, sub_sport):
    if sport in ("running", "walking", "hiking"):
        activity = "running" if sport == "running" else "walking"
        if sub_sport == "treadmill":
            return "treadmill", None
        return "walking_running", activity
    return "free_training", None


def local_start(path, start_utc):
    """Zepp file names carry local time; the session start is UTC. Their difference is the offset."""
    minutes = DEFAULT_OFFSET_MINUTES
    match = re.search(r"(\d{14})", os.path.basename(path))
    local = None
    if match:
        try:
            local = datetime.strptime(match.group(1), "%Y%m%d%H%M%S").replace(tzinfo=timezone.utc)
        except ValueError:
            pass  # catorze dígitos que não são uma data: fica o fuso padrão
    if local:
        found = round((local - start_utc).total_seconds() / 900) * 15
        if -14 * 60 <= found <= 14 * 60:
            minutes = found
    return start_utc.astimezone(timezone(timedelta(minutes=minutes)))


def spread(records, field, scale=1.0, digits=0):
    values = [v * scale for v in (number(r, field) for r in records) if v]
    if not values:
        return None
    shape = (lambda v: round(v, digits)) if digits else (lambda v: int(round(v)))
    return {"average": shape(sum(values) / len(values)), "min": shape(min(values)), "max": shape(max(values))}


def doubled_cadence(frame, field, fraction):
    value = number(frame, field)
    return int(round((value + (number(frame, fraction) or 0)) * 2)) if value else None


def lap_cadence(lap, session_spm):
    """Laps may carry steps per minute or strides per leg: take the reading closest to the session's steps per minute."""
    raw = number(lap, "avg_running_cadence", "avg_cadence")
    if not raw:
        return None
    raw += number(lap, "avg_fractional_cadence") or 0
    if not session_spm:
        return int(round(raw * 2))
    return int(round(min((raw, raw * 2), key=lambda value: abs(value - session_spm))))


def route_of(records):
    points = []
    for record in records:
        lat, lon = number(record, "position_lat"), number(record, "position_long")
        if lat and lon:
            points.append([round(lat * SEMICIRCLES, 5), round(lon * SEMICIRCLES, 5)])
    if len(points) < 2:
        return None
    if len(points) <= MAX_ROUTE_POINTS:
        return points
    step = (len(points) - 1) / (MAX_ROUTE_POINTS - 1)
    return [points[round(i * step)] for i in range(MAX_ROUTE_POINTS)]


def convert(path):
    session, laps, records, zone_frames = read(path)
    if session is None:
        raise ValueError("no session message in %s" % path)
    duration = number(session, "total_timer_time", "total_elapsed_time")
    elapsed = number(session, "total_elapsed_time")
    distance = number(session, "total_distance") or 0
    kind, activity = kind_of(str(val(session, "sport")), str(val(session, "sub_sport")))
    start = local_start(path, val(session, "start_time"))

    out = {"type": kind, "startedAt": start.isoformat(timespec="seconds"), "durationSeconds": int(round(duration))}
    if activity:
        out["activity"] = activity
    if elapsed and elapsed - duration > 5:
        out["finishedAt"] = (start + timedelta(seconds=int(round(elapsed)))).isoformat(timespec="seconds")

    def put(key, value, digits=None):
        if value is None:
            return
        out[key] = int(round(value)) if digits is None else round(value, digits)

    put("calories", number(session, "total_calories"))
    put("avgHeartRateBpm", number(session, "avg_heart_rate") or None)
    put("maxHeartRateBpm", number(session, "max_heart_rate") or None)
    put("minHeartRateBpm", number(session, "min_heart_rate") or None)
    zones = zones_of(session, zone_frames)
    if zones:
        out["hrZoneSeconds"] = ([int(round(z or 0)) for z in zones] + [0] * 6)[:6]
    put("aerobicTrainingEffect", number(session, "total_training_effect"), 1)
    put("anaerobicTrainingEffect", number(session, "total_anaerobic_training_effect"), 1)
    put("trainingLoad", number(session, "training_load_peak"))
    out["sourceFile"] = os.path.basename(path)
    if kind == "free_training":
        return out

    if distance:
        put("distanceMeters", distance)
        put("avgSpeedKmh", distance / duration * 3.6, 2)
    top = number(session, "enhanced_max_speed", "max_speed")
    put("maxSpeedKmh", top * 3.6 if top else None, 2)
    steps = steps_of(path, session, duration)
    if steps:
        put("steps", steps)
        put("cadenceSpm", steps / duration * 60)
    peak = doubled_cadence(session, "max_running_cadence", "max_fractional_cadence") or doubled_cadence(session, "max_cadence", "max_fractional_cadence")
    put("maxCadenceSpm", peak)
    length = number(session, "avg_step_length")
    put("strideLengthMeters", length / 1000 if length else None, 2)
    for key, field, scale, digits in (
        ("groundContactMs", "stance_time", 1.0, 0),
        ("verticalOscillationCm", "vertical_oscillation", 0.1, 1),
        ("verticalRatioPercent", "vertical_ratio", 1.0, 1),
    ):
        measured = spread(records, field, scale, digits)
        if measured:
            out[key] = measured

    splits = []
    session_spm = out.get("cadenceSpm")
    for lap in laps:
        d, t = number(lap, "total_distance"), number(lap, "total_timer_time", "total_elapsed_time")
        if not d or not t:
            continue
        split = {"distanceMeters": int(round(d)), "durationSeconds": int(round(t))}
        heart, calories = number(lap, "avg_heart_rate"), number(lap, "total_calories")
        cadence = lap_cadence(lap, session_spm)
        if heart:
            split["heartRateBpm"] = int(round(heart))
        if calories:
            split["calories"] = int(round(calories))
        if cadence:
            split["cadenceSpm"] = cadence
        splits.append(split)
    if len(splits) > MAX_SPLITS:
        # O `save_workout` recusaria a saída, e cortar parciais gravaria um treino incompleto sem avisar.
        raise ValueError("%d laps in %s: save_workout accepts at most %d, none was dropped" % (len(splits), path, MAX_SPLITS))
    if splits:
        out["splits"] = splits

    if kind == "walking_running":
        route = route_of(records)
        if route:
            out["route"] = route
    return out


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    converted, failed = [], False
    for path in sys.argv[1:]:
        try:
            converted.append(convert(path))
        except ValueError as error:
            failed = True
            print("skipped: %s" % error, file=sys.stderr)
    print(json.dumps(converted, ensure_ascii=False, separators=(",", ":")))
    sys.exit(1 if failed else 0)
