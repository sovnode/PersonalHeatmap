# Weekly sync with Claude and the Strava connector

This is optional. It adds your newest Strava activities to the heatmap file once a week, so you do not have to request a new export each time.

## What you need

- The Claude desktop app, with scheduled tasks
- The Strava connector enabled in Claude (it needs a Strava subscription)
- The heatmap already built once from an export (see the main README)

## How it works

1. `tools/sync_recent.py --since` prints the date of the newest activity on your heatmap, minus three days of overlap.
2. Claude asks the Strava connector for activities since that date, with each activity's reduced track.
3. Claude saves that response to `strava-sync/latest.json`.
4. `tools/sync_recent.py strava-sync/latest.json` adds the activities that are not on the heatmap yet.

The track text passes through Claude, so the script checks every track before accepting it: coordinates must be in range, there must be no large jumps between points, and the track length must roughly match the distance Strava recorded. A track that fails is rejected and reported, and nothing is written for it.

The connector's reduced track is less detailed than the original recording. In practice it is about as detailed as the simplified tracks the converter produces from an export.

## Set it up

Create a scheduled task in Claude (weekly, at a time the app is usually open) with the prompt below. Replace `<PROJECT>` with the full path to your copy of this project.

```text
Add my recent Strava activities to my personal heatmap data file. Everything is in the folder "<PROJECT>". Do exactly these steps and nothing else; do not edit any scripts.

1. Run this command and note the date it prints (format 2026-01-31T00:00:00):
   python3 "<PROJECT>/tools/sync_recent.py" --since

2. Call the Strava connector's list_activities tool with: range_start = that date, first = 100, include_polyline = true. Do not call any other Strava tool.

3. Save the tool's JSON response to the file "<PROJECT>/strava-sync/latest.json". Copy it character for character, exactly as returned, especially every "reduced_polyline" string, including its backslash escapes. You may leave out the "summary" fields other than "distance", and the "value_units" block, but keep for every activity: id, name, sport_type, start_local, summary.distance and reduced_polyline, plus the top-level has_next_page and end_cursor.

4. Run:
   python3 "<PROJECT>/tools/sync_recent.py" "<PROJECT>/strava-sync/latest.json"
   The script skips activities already on the heatmap, validates each track, and adds the new ones.

5. If the script lists any activity under "rejected", the polyline for that activity was probably copied wrongly. Re-write latest.json once, copying that activity's reduced_polyline again with extra care, and run step 4 again. If it is still rejected, leave it and report it.

6. If the script prints "MORE PAGES", call list_activities again with the same arguments plus after = the cursor it printed, and repeat steps 3 to 5 for that page.

7. Finish with a short report: how many activities were added (dates, types and names), how many were already present, and any that were rejected or any step that failed. If the Strava connector is unavailable, just report it.
```

Run the task once by hand to check that it can reach the connector. After a run, reload the onX page to see the new activities; the extension does not need reloading.

## Notes

- Scheduled tasks only run while the Claude app is open.
- This suits a handful of new activities a week. For your full history, use the export.
- Synced activities are stored in `strava-sync/activities/`, which git ignores. `build_heatmap.py` adds them back in when you rebuild from an export that does not contain them yet.
