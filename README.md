# Total Telemetry

**Find where you gained or lost time, then decide what to try on the next lap.**

Total Telemetry is a Windows desktop app for **Le Mans Ultimate** and **Assetto Corsa EVO** (beta support). Review your session history, compare driving inputs against a reference, and share the laps and setups your group wants to learn from.

**[Download the Windows desktop app](https://github.com/lflem29/totaltelemetry/releases/latest)** · [Community Server](https://github.com/lflem29/totaltelemetry/releases/tag/community-server-v1.5.030) · [Hosting guide](community-server/README.md)

Install the Standard desktop app from this repository. Local recordings, race results and setup files work without a Community Server.

![Two laps at Monza showing a time delta trace, speed and throttle charts, and linked track maps](docs/images/telemetry-comparison.webp)

*Desktop screenshots show the Standard interface with fictional drivers and demonstration data.*

## Find the corner that cost you time

Open a lap in **Telemetry** and pick a reference with **Compare With**. The delta, track maps, speed, throttle and braking share a cursor. If the gap grows at a corner exit, you can scrub to that point and see how the two laps differ. Use **Corner Time Loss** to find the biggest changes, or select a sector or a custom range to review a section.

- **Choose a reference you can drive against.** Use another lap from the session, your best recorded lap in the current car, or a compatible imported lap. **Another Car in Class** shows the fastest available telemetry lap for each other car, including downloaded laps from other drivers. References match the track, layout and class.
- **See whether the improvement sticks.** **Lap and Sector Consistency** compares multiple laps. It shares a cold tyre cutoff with **Corners & Straights**, so you can review warm laps under the same cutoff.
- **Keep your evidence.** Add a note to a lap, point or range, save a section for later, or export a graph to share. Use **Vehicle Performance** to review tyre, brake and engine readings. The **Aero** and **Suspension** panels show ride height, rake and suspension behaviour when those signals are recorded.

## Make sense of a whole session

**My Sessions** puts the track layout, car class, session type, lap count and distance in one place. Open a recording for telemetry or jump straight to the result. **Results** shows class positions and places gained or lost in class, including in the **Overall** view. LMU race results can also show driver lap times, position history, race gaps and stints when those details are available.

![My Sessions showing track layouts, class badges, lap counts, distance driven and separate telemetry and results shortcuts](docs/images/my-sessions.webp)

## Get useful callouts while you drive

**Live Engineer** can read supported race information and car adjustments aloud. Bind controller buttons for the reports you want to request on demand, and choose which automatic calls to hear for each game. In Relative mode, the first in-car traction control and ABS readings after each garage visit become the baseline for click callouts. Enable **Live Monitoring** under **Settings → System → Performance**, then open **Live Engineer Setup** to choose calls, bind buttons and test the voice.

## Learn from the drivers you race with

With a Community Server, **Records** brings lap and sector times together by track, layout and class. **Match Loaded Lap** narrows the list to what you’re driving, and **Compare Best Laps** opens your best alongside a community reference when both traces are available.

![Track Records showing fictional drivers, sector differences and telemetry request controls](docs/images/track-records.webp)

Use **Request Telemetry** when a driver’s approval is needed. Download an available recording once, then open it or select it as a reference from **Imported Laps**. A leaderboard entry can come from results alone, so telemetry availability is shown separately. The Community Server also hosts **Trophies** and **Community Setups**.

<details>
<summary>See the Community Laps browser</summary>

![Community Laps showing track filters and separate controls to open saved telemetry or download a lap](docs/images/community-laps.webp)

</details>

To share a recording, use **Share Your Best Lap from This Session**. Choose which notes to include and save a local ZIP, upload to your Community Server, or export through a configured Discord webhook.

## Start recording

1. Install on Windows x64. A 1920 × 1080 display or larger gives the telemetry panels room to fit.
2. **Le Mans Ultimate** · Enable **Automatically Record Telemetry** in Gameplay Settings. Under **Settings → LMU → Driver & Folders**, check the paths if needed. The usual game folders are `UserData/Telemetry` and `UserData/Log/Results`.
3. **Assetto Corsa EVO** · Enable the game in **Settings → System** and check **Settings → AC EVO → Driver & Folders**. Set **Telemetry Laps** above zero under **Electronics** in the car setup for the session.
4. Open **Sessions → My Sessions** and confirm your driver name if prompted. Choose a session’s telemetry or results button.

To join a server, enter the host, port, shared key and HTTPS setting under **Settings → Sharing → Community Server Connection**. Hosts can set record eligibility, manage shared content and run the server as a Windows service. [Hosting guide](community-server/README.md)

## Troubleshooting

- **Missing session.** Check the game’s recording setting, the configured folders and **Files That Did Not Import**. Results may appear before a matching recording is available.
- **Reference unavailable.** Check the track, layout and class, and confirm that the source has a complete lap with local or downloaded telemetry.
- **Community download failed.** Check the connection indicator and confirm the host, port, shared key and HTTPS setting.
- **Blank window or update problem.** Include the app edition, version and the time of the problem. If available, include `render-diagnostics.log` or `last-update.log` from the edition’s folder under Windows `%APPDATA%`. Keep sharing keys, passwords and webhooks private.

[Installer history and release notes](https://github.com/lflem29/totaltelemetry/releases)

## Run from source

Install Node.js and Python 3. On Windows, make sure `python` is on your PATH.

```sh
python -m pip install duckdb==2.0.1
npm install
npm start
```

Use `python3` in the first command if that is how Python is installed on your system. The Windows installer includes the runtime it needs.
