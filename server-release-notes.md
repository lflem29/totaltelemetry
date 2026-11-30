Extract the Windows x64 ZIP and run the Community Server executable. Stop the previous server before starting the new one and point it at the existing community storage folder.

- The dashboard shows shared setup totals and warns before closing a running server.
- Community setup uploads and downloads retain the track variant, car, and uploader. Owners can remove setups.
- Shared telemetry supports notes and allows the original uploader to replace their own lap.

## What to test

- Start and stop the server, check the storage folder and counts, and confirm the close warning keeps the server running when cancelled.
- From Desktop 1.4.0, upload a setup and a lap with notes, download both from a second profile, and verify uploader and owner permissions.
