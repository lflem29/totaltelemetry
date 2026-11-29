- The Suspension Visualiser shows 34 pixel-art car profiles, including all four GTE models, with live suspension travel readings for the loaded and reference laps.
- Auto Load checks for new recordings on refocus with background activity off. Manual selection and clearing cancel retries for previously attempted recordings.
- Sessions and Records preserve keyboard focus through refreshes. Zero-lap recordings offer Results when available. Community Laps can be dismissed while browsing, and trophy badges update in place.
- TPR updates show stalled downloads, with cancellation and retry.

## What to Test

- Enable the Suspension Visualiser in Settings → Beta. Compare two different models, move the cursor, and toggle the reference. Check that each car matches its lap and each corner reading follows the cursor.
- With background activity off, record in LMU and return to the app. The newest readable recording should load while the current tab stays open.
- Turn off Ignore Sessions with 0 Laps. A recording with no laps should offer Results if linked and clearly indicate that telemetry is unavailable.
- On Windows TPR Edition, check for an update, cancel during the download, retry, and verify that the installer restarts the app with settings intact.
