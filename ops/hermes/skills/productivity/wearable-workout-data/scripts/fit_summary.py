#!/usr/bin/env python3
"""Summarize FIT activity files: session, laps, HR zones, record window.

usage: python fit_summary.py FILE.fit [FILE2.fit ...]

Requires fitdecode in the interpreter that runs it:
    pip install fitdecode
    python -c "import fitdecode"   # confirm the same interpreter before parsing
"""
import os
import sys

import fitdecode


def val(obj, field):
    try:
        return obj.get_value(field) if obj.has_field(field) else None
    except Exception:
        return None


def pace(sec_per_km):
    m, s = divmod(int(round(sec_per_km)), 60)
    return "%d:%02d/km" % (m, s)


def hhmmss(sec):
    sec = int(round(sec or 0))
    h, rem = divmod(sec, 3600)
    m, s = divmod(rem, 60)
    return "%d:%02d:%02d" % (h, m, s) if h else "%d:%02d" % (m, s)


def summarize(path):
    sessions, laps, records, zone_frames, file_id = [], [], [], [], None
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
            elif frame.name == "file_id":
                file_id = frame

    print("=" * 70)
    print(path)
    if file_id is not None:
        print("  file: sport=%s manufacturer=%s"
              % (val(file_id, "sport"), val(file_id, "manufacturer")))

    if not sessions:
        print("  no session message; records=%d" % len(records))
    for s in sessions:
        dur = val(s, "total_timer_time") or val(s, "total_elapsed_time") or 0
        dist = val(s, "total_distance") or 0
        print("  sport: %s / %s" % (val(s, "sport"), val(s, "sub_sport")))
        print("  start(UTC): %s  duration: %s  distance: %.2f km"
              % (val(s, "start_time"), hhmmss(dur), dist / 1000.0))
        if dist and dur:
            print("  avg pace: %s  avg speed: %.2f km/h"
                  % (pace(dur / (dist / 1000.0)), dist / dur * 3.6))
        print("  HR avg/max/min: %s/%s/%s"
              % (val(s, "avg_heart_rate"), val(s, "max_heart_rate"),
                 val(s, "min_heart_rate")))
        print("  calories: %s  TE: %s  anaerobic TE: %s  load peak: %s"
              % (val(s, "total_calories"), val(s, "total_training_effect"),
                 val(s, "total_anaerobic_training_effect"),
                 val(s, "training_load_peak")))
        steps = val(s, "total_strides") or val(s, "total_cycles")
        cadence = val(s, "avg_running_cadence") or val(s, "avg_cadence")
        # FIT counts strides (two steps) in running and walking; Zepp writes steps. The cadence per leg tells which,
        # and without it only the Zepp file name does (the same rule as fit_to_braid.py).
        if steps and val(s, "sport") in ("running", "walking", "hiking"):
            if cadence and dur:
                cadence_per_leg = cadence + (val(s, "avg_fractional_cadence") or 0)
                strides = steps / (dur / 60.0) / cadence_per_leg < 1.5
            else:
                strides = not os.path.basename(path).startswith("Zepp")
            if strides:
                steps *= 2
        print("  cadence: %s  steps/strides: %s  step length: %s"
              % (val(s, "avg_cadence") or val(s, "avg_running_cadence"),
                 steps, val(s, "avg_step_length")))
        if dur and steps:
            print("  steps/min (computed): %.0f" % (steps / dur * 60.0))
        zones = val(s, "time_in_hr_zone")
        if not zones and len(sessions) == 1:
            zones = next((val(z, "time_in_hr_zone") for z in zone_frames if val(z, "reference_mesg") in ("session", 18)), None)
        if zones:
            tot = sum(zones) or 1
            print("  HR zones: " + "  ".join(
                "%s=%.1f%%(%s)" % ("<Z1" if i == 0 else "Z%d" % i, t / tot * 100, hhmmss(t))
                for i, t in enumerate(zones)))

    for i, lap in enumerate(laps, 1):
        d = val(lap, "total_distance")
        t = val(lap, "total_timer_time")
        if not d or not t:
            continue
        print("  lap%d: %.2f km in %s -> %s  HR avg %s"
              % (i, d / 1000.0, hhmmss(t), pace(t / (d / 1000.0)),
                 val(lap, "avg_heart_rate")))

    if records:
        hr = [val(r, "heart_rate") for r in records]
        hr = [h for h in hr if isinstance(h, (int, float))]
        ts = [val(r, "timestamp") for r in records if val(r, "timestamp")]
        if hr:
            print("  records: %d  HR first/last: %s/%s" % (len(records), hr[0], hr[-1]))
        if ts:
            print("  record window: %s -> %s (%s)"
                  % (ts[0], ts[-1], hhmmss((ts[-1] - ts[0]).total_seconds())))


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    for p in sys.argv[1:]:
        summarize(p)
