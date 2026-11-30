# Total Telemetry for Le Mans Ultimate

Total Telemetry is a Windows desktop app for reviewing Le Mans Ultimate sessions, comparing laps, analysing driving and car behaviour, viewing race results, and browsing car setups. The companion **Community Server** adds shared laps, track records, trophies, and setup sharing.

## Install and set up

1. On Windows 11 x64, download the desktop setup executable for your edition and run it. Open Total Telemetry from the Start menu. The installer includes the Python runtime used to read recordings. [Public releases](https://github.com/lflem29/totaltelemetry/releases) · [TPR releases for authorised members](https://github.com/lflem29/totaltelemetrytpr/releases)
2. In Le Mans Ultimate, open **Gameplay Settings**, turn on **Automatically Record Telemetry**, and drive a session with timed laps.
3. On first launch, Total Telemetry checks the default Steam installation. If your Steam library is elsewhere, open **Settings → LMU & Driver → Game Folders → Choose LMU installation** and select the Le Mans Ultimate installation or its `UserData` folder. You can also choose the Telemetry and Session Results folders individually.
4. Open **Sessions → My Recent Sessions**. Click a session row to open your preferred view, or use the blue **Telemetry** shortcut or green **Results** shortcut.
5. If prompted, confirm your primary driver using the name shown in your recordings. Record sharing uses this identity. If you have raced under another name, **Previous Driver Name** includes it in your local driving statistics.

Under the LMU installation, the app normally reads these folders:

| Game data | Usual location within `UserData` | Used for |
| --- | --- | --- |
| Telemetry recordings | `Telemetry` | `.duckdb` recordings, charts, references, and Training |
| Session results | `Log/Results` | `.xml` classification, driver lap times, and results-based records |
| Car setups | `player/Settings/<track variant>` | Local and downloaded LMU `.svm` files |

**Settings → LMU & Driver** has **Open Folder** buttons for Telemetry, Results, and Setups. They open the folder in File Explorer. The optional **Secondary Telemetry** folder lets you keep older recordings on a different drive and still see them in the same library.

## Sessions and Results

- **My Recent Sessions** combines available recordings and results. Filter by session type, track, layout, class or car, sort the list, and use the star to mark favourites. **Hide Sessions with No Timed Laps** is on by default under **Settings → General → Session Behaviour**. Open **Imported Laps** for saved reference-lap ZIPs and community imports.
- Use the **ⓘ Session Data** button at the right of a row to check whether its telemetry, results, and official timing are available. It explains missing matches, recordings with no timed laps, and the Community Server’s minimum game version when applicable. The current session stays loaded while you inspect the panel.
- **Automatically Load New Telemetry** checks for recordings while the app is in use and on refocus. It loads the newest recording with available laps and switches to the Telemetry tab. Change this under **Settings → General → Session Behaviour**.
- **When Clicking a Session Row** under **Settings → General → Session Behaviour** lets you load in place or open Telemetry or Results. If rows open Telemetry, the blue button loads the session in place so you can pick a reference. Otherwise, the blue button opens Telemetry. The green button opens Results. **Open Results** and **Open Telemetry** switch views for the same loaded session. **Clear Loaded Session** clears the session from both views. Use **Clear Reference Lap** to remove the comparison lap separately.
- **Results** shows the classification, finishing positions and places gained or lost, class, driver, car, laps completed or led, total time or gap, best lap, and top speed where recorded. Filter the classification by car class. The fastest lap is purple and other drivers’ best laps show their gap to it. Click a driver row to see lap times and choose the driver or co-driver when the recording provides that detail.
- In race results, use **Position History**, **Race Gaps**, and **Stint Summary** where available. Qualifying, grid and finishing information depends on what LMU recorded. A result XML can be opened on its own. The matching telemetry recording enables the **Open Telemetry** shortcut.
- The Sessions view also shows driving totals and favourite cars and tracks when enough results are available.
- The red telemetry delete action removes the local recording. The result XML remains available in Results. **Settings → LMU & Driver → Maintenance** can move recordings to the secondary folder or clean up failed imports. Close LMU before moving recordings and review files before removal.

## Telemetry and lap comparison

1. Open a recorded session and choose a lap from **Select Lap** or the lap-time display. In Sessions or Imported Laps, **Use as Reference** lets you load a suitable comparison. You can also pick an available reference lap in Telemetry. References must match the track, layout, and car class.
2. Read **Session Details** for available conditions, in-car settings, sector times, optimal sectors, and the difference to the reference. Use playback to follow the lap on the charts and map.
3. Use **Time Delta** to see where the gap changes. A positive gap means the loaded lap is behind the reference at that point. Switch between **Distance** and **Time**, select a sector, or drag across a graph to zoom the linked charts. Click a graph to lock the cursor. Use **Unlock Cursor** and **Reset Zoom** when finished.
4. Expand **Corner Time Loss** to locate losses and gains. Review braking and throttle points, minimum and exit speeds, and speed after the corner where available. Use the corner controls to move through the lap in order.
5. Use **Track View** for the track map and racing-line comparison. Scroll to zoom, drag to pan, click to pin, or right-click to fit the track. The camera mode and **Pedals**, **ABS**, and **TC** overlays help locate changes. **Racing Line Spread** at 1× shows the recorded lines. The 2× and 3× settings exaggerate side-to-side differences for inspection.
6. Open **Notes → Add Note** and choose **Selected Lap** or **Whole Session**. Lock the cursor for a **Locked Point** note, or zoom into part of the lap for a **Selected Zone** note. Click a point or zone note to jump back. You can also add or read whole-session notes from the ⓘ **Session Data** panel.

Use **Active Graphs**, **Add Channels**, and **Telemetry Channels** to select and overlay signals. Create graph and channel presets separately, reorder graphs, resize their panels, and use the camera buttons to export PNGs. **Hypercar Hybrid** is a built-in graph preset for state of charge, regeneration, virtual energy, and pedal inputs. Each channel depends on what the car and recording supply.

**Session Summary** has **Driver Performance** and **Vehicle Performance** views. Review lap and sector consistency, corner variation, and post-corner speed. Inspect available tyre, brake, engine, and other vehicle channels. **Session Comparison** brings together stint metrics, available channels, and session conditions. Use the filters to compare laps or stints under similar conditions.

Track View, Telemetry Channels, Notes, Session Summary, and Telemetry Graphs can pop out and dock. **Settings → Display** has options to keep pop-outs above the main window, remember their position and size across restarts, and lock the layout to **1920 × 1080** or the available desktop space.

## Training

Open a recorded session in Telemetry, then select **Training**. Choose a focus such as consistent braking or corner exits and use the corner map, priorities, and traces to find changes from lap to lap. Where available, add a comparison stint, show fastest-lap or fastest-corner traces, show ABS or TC, or exclude laps below your cold-tyre threshold. Use **View Corner in Telemetry** to inspect a recommended corner in detail. **Training Achievements** tracks progress as tracks and exercises become available.

## Aero and Suspension visualisers

Open either visualiser from the Telemetry toolbar after loading a lap. The pop-out controls let you dock the windows again. Both can follow the loaded lap and show a reference when compatible channels are available.

- **Aero** shows front and rear ride height, rake, and a cursor-linked pixel-art car profile. Review ride height against speed for all driving phases or filter to coasting, throttle, or braking. The car artwork exaggerates body motion for readability.
- **Suspension** shows recorded suspension position or **Relative Travel** from a derived zero. Use **Set Zero at Cursor** for a known point and choose a shared or separate reference zero. The velocity graphs and per-corner histograms show rebound and bump in mm/s. The histogram height shows percentage of time, and **Velocity Range** controls the horizontal range.
- **Bottoming and Floor Contact Limits** accepts per-car compression limits in recorded suspension position and clearance limits in ride height. Repeated clipping can flag possible bottoming when compression limits are blank. Floor contact markers need a configured clearance limit and are indicators based on the recorded channels. Suspension travel and ride height describe different measurements.

## Setups

1. In **Setups**, filter by Class, Car, and **Track Variant**, then select a local setup. Total Telemetry reads the game folders directly and refreshes the library on refocus.
2. Browse **Basic, Powertrain, Wheels & Brakes, Suspension, Dampers,** and **Chassis & Aero**. Saved notes appear under **Gearing** in Powertrain when the file includes them. The viewer is read-only. Make setup changes in LMU.
3. Use **Compare With** to select a local setup for the same car, class and track variant. The loaded value is on top, the comparison below, and the difference on the right. The comparison colour follows the Telemetry reference colour.
4. To share the selected setup, connect to a compatible Community Server and choose **Upload Setup**. The original file, including any notes stored in it, is available to members. Choose **Community Setups Browser** to browse and search by track variant, class, car, and uploader. **Preview** shows values and saved notes before you save the file. **Compare With Local Setup** lets you compare against a matching local file.
5. Choose **Download** from the browser or the preview. Total Telemetry saves the original `.svm` directly in LMU’s exact track-variant folder, creates the variant folder if needed, and selects the new local file. An existing filename receives a numbered copy. If the LMU Setups library cannot be found, check the installation location in Settings. Open a compatible open-setup session in LMU and load the file from that variant’s setup list.

Track layouts stay separate in the local and community selectors. For example, Fuji Classic has its own folder. The sampled LMU DuckDB recordings include a car settings snapshot with no source `.svm` filename. Share the saved `.svm` itself if you want to identify or distribute the exact file.

## Share and import laps

1. In Telemetry, choose **Share Your Best Lap from This Session**.
2. In **Export Best Lap**, use **Export Locally** for a reference-lap ZIP, **Export to Discord** for your configured webhook, or **Upload to Community Server** for the community lap library. Configure Discord and server details under **Settings → Sharing**.
3. To open a ZIP from disk, go to **Sessions → Imported Laps → Import a Locally Saved Lap File**. For shared laps, open **Sessions → Browse Community Server**. Filter by track, layout, driver or game version and choose **Import Lap**.
4. In Imported Laps, select a saved lap or use **Use as Reference** with a compatible loaded session.

To share notes, select **Include Lap Notes** or **Include Session Notes** in the export dialog. Point, zone, and whole-lap notes belong to the exported lap. The recipient can open that lap and read the notes in **Telemetry → Notes**. Both options start off for each export. To update an existing Community Laps upload, choose **Replace Shared Lap**, select the upload, and confirm with the notes you want to share checked. The button appears only when Total Telemetry verifies that you uploaded a matching lap. Only uploads with a recorded uploader can be replaced. If you already imported a lap that was replaced, use **Update Imported Lap** under **Sessions → Browse Community Server** to refresh your copy.

With a timed lap loaded, **My Recent Sessions → Loaded Reference** shows the fastest downloadable community lap for the same track variant and class. Choose **Download & Use as Reference** or **Use as Reference** if you already imported it.

Community lap uploads are a deliberate share. Automatic track-record sync sends timing and classification metadata and uses a separate request flow for associated telemetry.

## Records, Trophies, and Schedule

- **Records** lists fastest eligible laps and sectors by track, layout, and car class. Filter by track, layout, class, car, driver or **Minimum Game Version**. Use **Filter by Last Session** to start with its combination, or **Hide Friends’ Records** to see only your own. The minimum includes the selected version and newer versions. When track-record sharing is active, the Community Server supplies the minimum. Purple highlights mark the fastest displayed lap or sector. The adjacent delta shows the gap to the relevant benchmark. The Records trophy icons reflect the awards in Trophies.
- Enable **Share Track Records With Community Server** in **Settings → Sharing** after confirming your primary driver. An official timed lap from telemetry can qualify. A sufficiently recent server also accepts eligible XML-only results as timing records. XML-only entries lack a downloadable telemetry trace. To share an eligible comparison trace, keep the corresponding telemetry recording.
- Open a record marked **Ready to Open** to view its telemetry. For eligible remote records, use **Request Telemetry** and follow the request in the record or Notifications. When access is granted, the trace can be downloaded for comparison. **Compare Best Laps** is available when the app has compatible telemetry for the comparison. Notifications also report record changes and system notices.
- **Trophies** shows community standings, trophy activity, awards by track, friend comparisons, and opportunities to move up. Award calculations use eligible shared records grouped by track, layout and car class, including the server’s minimum game version. The standings award 5 points for platinum in contests with at least three drivers, 3 for gold, 2 for silver, and 1 for bronze. Training Achievements are shown separately in Training.
- **Schedule** opens the LMU Portal in the app for event information. It requires an internet connection.

## Connect to a Community Server

1. Ask the host for the hostname or IP address, port, shared access key, and whether HTTPS is enabled.
2. Open **Settings → Sharing → Community Server Connection**, fill in the host and port separately, select **Use HTTPS** if the host uses it, paste the key, then choose **Save Community Server**. TPR Edition can come with connection defaults. Update them if your host supplies a different endpoint.
3. Use the connection indicator to review server communication if the app cannot connect. Leave **Owner Password** for server administration. Hosts can store it in their desktop client and use **Manage Shared Records and Lap Access**, the community lap browser, or the community setup browser to administer shared content.

A Community Server is optional for local telemetry, results, Training, and local setup viewing. See the companion guide for hosting, storage, permissions, backups, HTTPS, and TPR updates. [Community Server guide](community-server/README.md)

## Settings and troubleshooting

| Setting | What to use it for |
| --- | --- |
| **General** | Session row actions and automatic telemetry loading |
| **Display** | Main graphs, telemetry channels, session summary, pop-outs, interface themes, text scale, unit presets, per-measurement units, and display settings import or export |
| **Telemetry → Channels** | Channel display names and decimal precision |
| **Telemetry → Temperature Warning Thresholds** | Per-class tyre, brake, oil and water highlights, with import and export |
| **LMU & Driver** | Folder selection and Explorer shortcuts, driver names, and file maintenance |
| **Sharing** | Community endpoint and credentials, record sharing, owner tools, and desktop Discord webhook |
| **System** | Performance, notification sound, updates where available, and settings reset |

- **Missing telemetry.** Verify recording is enabled in LMU, the Telemetry folder is correct, and a timed recording exists. Return to Total Telemetry after the game finishes writing. Check **Files That Did Not Import** for details and temporarily turn off **Hide Sessions with No Timed Laps** in General settings if needed.
- **Missing race classification or driver laps.** Check that **Session Results** points to LMU’s `UserData/Log/Results` and the corresponding XML exists.
- **No compatible reference or setup.** Check the exact track variant and car class. Setup comparisons also require the same car. Refresh the Community Setups list or refocus the app after changing local setup files.
- **Setup download failed.** Verify **Choose LMU installation** points to the copy of the game you use and that you can write to `UserData/player/Settings`. Download writes to LMU’s matching variant folder.
- **Background work while racing.** Turn off **Allow Background Activity** to resume automatic community work on refocus. Turn off **Analyse Training in Background** to limit Training analysis and cache writes to its tab.
- **Blank window or startup trouble.** Include the app version, the tab or action involved, and whether a session was loaded when reporting it. If present, attach `render-diagnostics.log` from the edition’s folder under Windows `%APPDATA%`. For an updater issue, include `last-update.log` if available. Keep access keys, owner passwords, and webhooks private.

## Editions and updates

Use the installer for your edition. Public and TPR builds use separate application settings folders. Use the release page supplied for your edition. On update-capable TPR desktop builds, choose **Settings → System → Check for Total Telemetry Updates** to check manually. When an installer is offered, choose **Install and Restart**. If the app asks for a newer Community Server, have the server operator upgrade it and check again.

## Run from source

The Windows release bundles Electron and the telemetry Python runtime. For work on the source, use the Electron version in the release checkout and install the DuckDB version declared for that release. On Windows, the current source looks for `runtime/python.exe` beside `main.js`. Use the runtime from the matching Windows package or stage an equivalent Python runtime with DuckDB installed. On Linux, the backend uses `python3`.

```sh
python3 -m pip install duckdb==2.0.1
npx --yes --package electron@42.0.0 electron .
```

The example above is for Linux source development. Use the Windows installer for normal play and support.
