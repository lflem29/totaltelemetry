# Total Telemetry

Total Telemetry is a Windows desktop app for **Le Mans Ultimate** and **Assetto Corsa EVO** (beta support). Compare laps against your own best or a community reference, see where time changed, and share telemetry with your group.

**[Download the Windows desktop installer](https://github.com/lflem29/totaltelemetry/releases/latest)** · **[Community Server for hosts](https://github.com/lflem29/totaltelemetry/releases/tag/community-server-v1.5.009)** · [Hosting guide](community-server/README.md)

Use the Standard desktop and server packages from this repository.

![Two fictional drivers comparing laps at Monza in Total Telemetry, with a time delta, speed and throttle charts, and linked track maps](docs/images/telemetry-comparison.webp)

*Screenshots use fictional driver names and demonstration data.*

## Get started

1. Install the desktop app on Windows x64. A 1920 × 1080 display or larger gives the telemetry panels room to fit. The installer includes the runtime required to read recordings.
2. **Le Mans Ultimate** · Turn on **Automatically Record Telemetry** in Gameplay Settings. If Total Telemetry needs help finding the installation, go to **Settings → LMU → Driver & Folders**. The usual folders are `UserData/Telemetry` for DuckDB recordings and `UserData/Log/Results` for XML results.
3. **Assetto Corsa EVO** · Enable the game under **Settings → System**, then check **Settings → AC EVO → Driver & Folders**. In the game, set **Telemetry Laps** above zero under **Electronics** in the car setup. The app reads EVO’s MoTeC telemetry and session results.
4. Open **Sessions → My Sessions**. Use the blue telemetry or green results shortcut, or choose what opening a row does under **Settings → General**. Confirm your driver name if prompted.

Local sessions, results, and setup viewing work without a Community Server. In **My Sessions**, the class badge sits above the car model, and kilometres sit below the lap count. **Results** shows class positions and class places gained or lost, even in the **Overall** view. Available LMU race results also include position history, race gaps, driver lap times, and stint information.

## Compare a lap

- Open **Telemetry** and choose a lap. Pick a reference in Telemetry or use **Use as Reference Lap** on a suitable session, imported lap, or record. References must match the track, layout, and class.
- Follow **Time Delta**, speed, braking, and throttle together on the map and charts. A positive time delta means the current lap is behind the reference. Choose a sector or drag a range to see the delta for that section. **Reset Selection** returns to the full lap.
- Use **Corner Time Loss** to find where the gap changed. Click **Top Speed** to lock the cursor at the speed peak. Save sections and add notes to a lap, point, or selected range.
- Under **Summary → Driver Performance**, switch between **Corners & Straights** and **Lap and Sector Consistency**. Both share the adjustable cold tyre cutoff. **Vehicle Performance** shows available tyre, brake, engine, and other recorded channels.
- Use **Active Graphs** and **Add Channels** to configure your comparison. Save graph presets, export PNGs, or pop panels out. **Aero** and **Suspension** show ride height, rake, and suspension behaviour when the recording supplies the required signals.

## Community records and telemetry

Enable **Share Track Records With Community Server** under **Settings → Sharing** after confirming your driver. **Records** shows eligible best laps and sectors by track, layout, and class. Use **Match Loaded Lap**, **Match Latest Session**, or **Show Compatible Reference Sessions Only** to narrow the list. **Trophies** shows community standings and awards.

![Track Records with fictional drivers, best laps, sector gaps, session types, and telemetry request buttons](docs/images/track-records.webp)

- **Compare Best Laps** opens your best lap alongside the community best when compatible traces are available. An eligible results-only entry can appear in Records. Access to a trace depends on its recording and sharing status.
- **Request Telemetry** asks the driver for access when a trace is requestable. **Download Telemetry** saves an available trace, and **Open Telemetry** opens a saved copy. Those actions also appear where applicable in the community lap browser.
- To publish a lap, use **Share Your Best Lap from This Session → Upload to Community Server**. The same dialog supports a local ZIP and Discord export through a configured webhook. Choose which lap or session notes to include.
- Find shared laps in **Sessions → Browse Community Server**. Download a trace, then open it or use a compatible saved copy as a reference from **Imported Laps**. You can also import a ZIP from disk.
- LMU records and shared laps show Practice, Qualifying, or Race and the Online, Offline, or Unknown status when available. Older shared entries can gain missing details during a normal owner sync when the original local session can be matched.

![Community Laps with fictional drivers, a loaded reference, and separate Open Telemetry and Download Telemetry buttons](docs/images/community-laps.webp)

## Setups and Live Engineer

- **Setups** shows available local files and compatible comparisons. Open **Community Setups** to browse, preview, share, or download setups for the selected game. Check the track variant, class, and car before choosing a setup.
- **Live Engineer** can announce supported session events and answer requests from bound controller buttons. In **Settings → System → Performance**, set **Background Activity** to **Live Monitoring**, then use **Live Engineer Setup** to choose calls, bind buttons, and test the voice. Available calls and channels depend on the game and session.
- **Settings → Display** controls themes, graph layout, units, text scale, and pop-outs. Under **Settings → LMU → Driver & Folders**, a secondary telemetry folder can keep older recordings on another drive. **Clean Up Telemetry** can free disk space while keeping favourites and recordings with your fastest valid laps per car and track layout.

- Export and import appearance and graph preferences under **Settings → Display**, and temperature thresholds under **Settings → Temperatures**. Each uses its own JSON file.

## Connect to a Community Server

Ask the host for the host name or IP, port, shared key, and whether to use HTTPS. In **Settings → Sharing → Community Server Connection**, enter the host and port separately and select **Save Community Server**. The connection indicator shows server communication history.

Hosts can install the [Community Server ZIP](https://github.com/lflem29/totaltelemetry/releases/tag/community-server-v1.5.009). See the [hosting guide](community-server/README.md) for LMU and EVO record cutoffs, storage, HTTPS, and upgrades.

## Troubleshooting

- **A session is missing.** Check the game’s recording setting, the telemetry and results folders, and **Files That Did Not Import**. Results can appear before a matching telemetry recording is available.
- **A lap cannot be used as a reference.** Check the track layout and class, and make sure the source has a complete lap with telemetry.
- **A community download fails.** Check the connection indicator and confirm the host, port, key, and HTTPS setting with your server operator.
- **A blank window or an update problem persists.** Include the edition, version, and what the app was showing. If present, attach `render-diagnostics.log` or `last-update.log` from the edition’s folder under Windows `%APPDATA%`. Keep sharing keys, passwords, and webhooks private.

See [Releases](https://github.com/lflem29/totaltelemetry/releases) for installers and release notes.

## Run from source

Install Node.js and Python 3. On Windows, make sure the `python` command is on your PATH.

```sh
python -m pip install duckdb==2.0.1
npm install
npm start
```

Use `python3` in the first command on platforms where Python 3 is installed under that name. The Windows release includes its Python runtime.
