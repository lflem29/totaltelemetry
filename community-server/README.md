# Total Telemetry Community Server

Community Server is a separate app that hosts shared lap ZIPs, track records, private lap requests, trophies, and LMU setup files for Total Telemetry. The server must be running for community features. Members can review their local sessions and previously downloaded files in the desktop app at any time.

## Start the Windows server

1. Download the Community Server Windows x64 ZIP for your edition. Extract it into its own folder, keep the extracted files together, and run **Total Telemetry Community Server.exe** or **Total Telemetry Community Server TPR Edition.exe**. [Public releases](https://github.com/lflem29/totaltelemetry/releases)
2. Choose a **Community Storage Folder** and a **Port**. Keep the same storage folder when replacing the server app. Use the listening mode that matches your network.
3. Set the **Shared Access Key**, or use **Generate**. **Use Bundled Key** restores the key provided with the build where applicable. The app also provides a separate **Owner Password** for administration. Give ordinary members only the shared access key.
4. Set **Minimum Game Version for Track Records** if your community uses a common cutoff. Enter a dotted game version, such as `1.4`, or leave it blank to accept any game version.
5. Choose **Start Server**. Check **Server Status** for **Running**. Leave the app open while hosting. **Stop Server** stops incoming connections and unlocks server settings. Closing a running server prompts for confirmation.

**Shared Activity** shows totals and per-driver counts for shared telemetry, records, and setups. It updates while the app is open, so counts may take a short time to reflect a new upload or removal.

## Run as a Windows service

Desktop hosting is the default on a fresh setup. Opening the dashboard leaves hosting stopped until you choose **Start Server**. Installing the service is optional and requires confirmation. Once installed, the service starts automatically with Windows and keeps hosting when nobody is signed in. It uses the same server API and can host your existing storage folder.

### Install from the dashboard

Extract the full ZIP to a permanent folder under **Program Files**, then open the Community Server EXE and approve the Windows administrator prompt using your usual server administration account. If you cancel the prompt, the dashboard closes. Check the existing host settings and choose **Install as Windows Service**, then confirm with **Install Service**. The dashboard reuses the current storage and updates folders, port, credentials, network and HTTPS settings, record cutoffs, and Trophy Discord settings. This keeps the existing shared records, laps and setups in their current location. If you were hosting in the dashboard, the server briefly stops while Windows takes over.

Use **Start Server** and **Stop Server** in the dashboard to control the Windows service. To change either game's record cutoff, stop the service, select the new cutoff, choose **Save Record Cutoffs**, then start the service again. The status also updates when Windows Services starts or stops it. Enable automatic desktop downloads in the dashboard to let the service check GitHub and download desktop installers while the dashboard is closed. TPR uses `%ProgramData%\Total Telemetry\TPR Updates` by default. Desktop hosting copies installers from the old default when it opens. An existing TPR service moves to the fixed folder when you choose **Reinstall Windows Service** or **Update Server App and Service** from an updated package. The old installers and explicitly selected custom folders are kept. If your TPR installers were stored next to a server in a custom location, use **Choose Existing Folder** under **TPR Updates** before switching to the service.

### Reinstall a registered service

Open the server dashboard as administrator from the package you want to use under **Program Files** and click **Reinstall Windows Service**. The app repairs the registration and starts the service, using the registered copy's saved settings and HTTPS certificates. Shared files and the original package's settings stay in place. If the registration never saved settings, the dashboard supplies its existing settings.

### Update an installed service

Open the dashboard as administrator, check for server updates, and choose **Update Server App and Service**. It downloads and verifies the ZIP, then stages the new copy in **Program Files** before stopping the old service. The new service must respond on the existing port before the update completes. If startup fails, Windows switches back to the previous package. The update keeps the storage folder, credentials, HTTPS certificate, startup type, and running or stopped state. The dashboard reopens from the new package after success. Installation and successful service upgrades create or update one desktop shortcut for the Windows account running setup. The shortcut uses the edition name without a version number.

### Return to desktop hosting

Open the dashboard as administrator and choose **Uninstall Windows Service**. Choose **Uninstall and Start Server** to return to desktop hosting immediately or **Uninstall Only** to leave hosting stopped. The dashboard keeps the service's settings, shared storage, and HTTPS certificates. **Check Connection** tests the server and HTTPS listener from the host PC. Remote connectivity also depends on the client address, DNS, and port forwarding.

### Install from PowerShell

1. In the server dashboard, note the **Community Storage Folder**, port, network mode, shared key, owner password, and any record cutoffs. Stop hosting and close the dashboard.
2. Extract the full ZIP to a permanent folder under **Program Files**. Open **Windows PowerShell** as administrator and change to the extracted folder.
3. Run the setup command with your existing port. The script prompts for the storage folder, shared key, and owner password. Use the original values for a migration so members can keep their connection details.

   ```powershell
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\manage-windows-service.ps1 -Action Install -Port 8787
   ```

The default binding is **This PC Only**. Include `-ListenOn network` for direct LAN or VPN access, or `-HttpsHostname your.server.example` to use bundled Caddy on ports 80 and 443 with a local backend. For record cutoffs, include `-MinimumGameVersion 1.4.0.0` and/or `-MinimumEvoRecordDate 2026-09-01`. For Discord, include `-TrophyDiscordEvents earned,platinumAward` when running the script directly in PowerShell. It prompts privately for the webhook. The service stores its configuration in an access-restricted folder under `resources\service\private`.

Use **Services** in Windows or run the script with **Status**, **Start**, **Stop**, **Restart**, or **Uninstall**. The script writes logs under `resources\service\private\runtime`. To change settings, stop the service and run **Install** with `-Configure` and the full set of desired values. To upgrade, stop the service, update the package files in the same folder, preserve `resources\service\private`, and start it again. Uninstalling the service keeps the configuration and shared storage.

Select the same **Public Updates** or **TPR Updates** folder with `-UpdatesFolder` if the service should serve installers kept there. Optional automatic downloads from GitHub are managed by the dashboard. You can return to desktop hosting by uninstalling the service and opening the desktop app.


## Connect desktop clients

Under **Desktop App Connection**, select an address if several are listed. **Copy Host** copies the hostname or IP address. Send members that host, the displayed port, the shared key from **Copy Key**, and whether they should use HTTPS.

Members enter those values in **Total Telemetry → Settings → Sharing → Community Server Connection**. Enter the host and port in their separate fields, enable **Use HTTPS** when applicable, and choose **Save Community Server**. The desktop connection indicator opens the server communication history if troubleshooting is needed.

For administrative access, also save the **Owner Password** in your own Total Telemetry client. Keep the shared key and owner password private. The server uses Windows secure storage for saved credentials.

## Choose a network mode

| Use case | Configuration |
| --- | --- |
| Desktop and server on the same PC | **This PC Only**. Connect to the loopback address with the selected backend port. |
| LAN or a private VPN | **Local Network**. Give members the reachable LAN or VPN address. Allow inbound TCP on the chosen port for the appropriate Windows Firewall network profile. |
| Built-in HTTPS on a packaged Windows server | Enable **Enable HTTPS With Caddy** when available. Set a public hostname and keep the backend port separate from ports 80 and 443. |
| Your own reverse proxy | Choose **This PC Only** for a proxy on the same machine. Point the proxy to the backend port and give members the HTTPS hostname and port. |

Plain HTTP sends credentials and data without encryption. Keep the HTTP listener on a trusted network. Use HTTPS or a private VPN for remote connections.

### Built-in HTTPS with Caddy

For Windows packages that include Caddy, enable **Enable HTTPS With Caddy** and set **Public Hostname**. The hostname must resolve to the public address of the server. Reserve the server PC’s LAN IP, and forward TCP ports **80** and **443** to it. When HTTPS is enabled, Windows service setup allows those ports in Windows Defender Firewall for the bundled Caddy executable and updates the rule when the service moves to a new package. Desktop-only setup can require a firewall rule for Caddy. Caddy obtains and renews the certificate and redirects HTTP requests. The backend listens locally on the configured backend port. Clients connect to the public hostname on **443** with **Use HTTPS** enabled.

Check DNS and firewall rules if the first certificate is slow to issue. A TPR installation may prefill host and HTTPS settings. Confirm they match your own deployment.

## Shared laps, records, and trophies

### Best-lap ZIPs

In Total Telemetry, open a recorded session and choose **Share Your Best Lap from This Session → Upload to Community Server**. Members browse the ZIPs under **Sessions → Imported Laps → Browse the Community Server for Laps to Import**. After importing, they can use a compatible lap as a reference. Community lap ZIPs are limited to 32 MiB.

The original uploader can use **Replace Shared Lap** from the export dialog to update the shared notes. The server verifies the uploader using the credential recorded when the lap was uploaded. Uploads without a recorded uploader are ineligible for replacement.

For removal, use your owner password in the desktop client, open the Community Laps browser, and choose **Remove from Server** on the relevant lap. Previously imported copies remain on members’ computers.

### Track records and requested telemetry

Drivers confirm their primary driver in the desktop app, then enable **Share Track Records With Community Server**. The server keeps a driver’s best eligible record per track, layout, and class. Separate LMP2 variants are supported with current clients. The minimum game version applies to eligible track records and trophy standings. Open **Records** and **Trophies** in the desktop app to view them. Changing the minimum leaves shared best-lap ZIPs and shared setups available.

Results-only records can contribute timing when supported by the client and server. A requestable record needs an eligible telemetry recording and the driver installation identity. Timing metadata and a track-record telemetry request are separate from publishing a ZIP to the browsable lap library.

Use **Settings → Sharing → Manage Shared Records and Lap Access** in the desktop client with the owner password to administer records and lap access. For a server that predates private lap requests, upgrade the server first, then the desktop clients. A driver may need to republish an older lap from the updated client to make its telemetry requestable. An installation uses its own private record-sharing credential. After a settings reset, confirming the same driver restores that identity when its stored credential is available.

### Trophy Activity to Discord

On the server dashboard, open **Trophy Activity to Discord**. Enter the Discord channel’s webhook URL, select which trophy events to post, and choose **Save Settings**. Supported events include unlocks, earned or changed trophies, lost trophies, and platinum activity. Keep the server running to post new activity. Use **Remove Webhook** to turn off the integration and clear the stored webhook.

On a fresh private TPR server profile, the bundled preset posts earned trophies and platinum awards. The operator can change the selected events, replace the webhook, or remove it. Saved settings take precedence over the preset after an upgrade.

When preparing the private TPR server package, run `node community-server/stage-tpr-preset.cjs <staged-package.json>`. The preset uses the existing TPR Discord export destination unless the staged manifest already specifies a trophy webhook or the build supplies `TPR_TROPHY_DISCORD_WEBHOOK`. Keep this manifest in the private TPR package.

This server integration is separate from the desktop’s **Export to Discord** action for best-lap ZIPs.

## Share and manage setups

1. Update both apps to versions that support setup sharing. In Total Telemetry, turn on **Settings → Beta → Enable Setups (Beta)**.
2. Select a local setup under **Setups**, then choose **Upload Setup**. The server keeps the original `.svm`. Each file is limited to **512 KiB**.
3. Open **Community Setups** to filter by exact **Track Variant**, **Class**, **Car**, and **Uploaded By**. Use **Preview** to review the values and notes and compare against a compatible local setup.
4. **Download** writes the original `.svm` straight into the LMU folder for that variant and selects it in Total Telemetry. It creates a missing variant folder inside the configured LMU Setups library. If a name already exists, the desktop writes a numbered copy. If the library itself is missing, check the LMU installation location in the desktop client.
5. Choose **Refresh** to pick up new shares or removals. An open browser also refreshes on refocus and preserves the active filters.

With the owner password saved in your desktop client, use **Remove** on a setup in Community Setups. Members retain the copies they already downloaded. The server keeps setups in the `.setups` subfolder of **Community Storage Folder**.

## Back up or upgrade the server

- Back up the entire **Community Storage Folder**, including hidden subfolders such as `.setups`. It holds shared data and the server-side metadata used for records and lap access. The dashboard shows the active path.
- Stop the server before taking a backup that you want to restore as a consistent snapshot. Record the port, listening mode and hostname, and keep credentials in a secure place. Windows-encrypted settings can depend on the original user and machine.
- To upgrade, stop and close the old app, extract the new ZIP into a new folder, launch the new app, and confirm it still uses the existing storage folder. Keep the old ZIP or executable until you have verified that clients can connect and browse their existing data.

## TPR desktop and server updates

The packaged TPR server can offer one-click desktop updates from **TPR Updates**, a folder beside the server executable. Open it with **Open TPR Updates Folder**. Publish or place each desktop installer there as `Total-Telemetry-TPR-Edition-<desktop-version>-Requires-Server-<minimum-server-version>-Setup.exe`. For example, an installer named `Total-Telemetry-TPR-Edition-1.3.19-Requires-Server-1.3.0-Setup.exe` requires Community Server 1.3.0 or later. Set the minimum to the oldest server release that supports the desktop features in that installer.

Upgrade the Community Server before staging the first dependent desktop release. Use the versioned filename on GitHub as well as in the updates folder. Previous server builds only recognise the old filename and will ignore the compatibility-qualified asset. Installers with the older filename stay available for manual installation. When copying a large installer to a running server, give it a temporary extension first and rename it to `.exe` after the copy finishes.

For automatic staging, create a fine-grained GitHub token with **Contents: Read-only** access to the private TPR repository. Enter it in **Read-Only GitHub Token**, select **Automatically Download TPR Desktop Releases**, and choose **Save GitHub Settings**. The server checks at startup, periodically while running, and through **Check for Updates**. It accepts published desktop installers and verifies the download size and SHA-256 checksum. Keep the updates folder writable only by the server operator. [TPR releases for authorised members](https://github.com/lflem29/totaltelemetrytpr/releases)

Update-capable TPR desktop clients can use **Settings → System → Check for Total Telemetry Updates** and **Install and Restart**. Remote update downloads use HTTPS and the shared key. The server checks compatibility when advertising and serving the installer, and the desktop checks again before accepting the download. If the running server is below the minimum, upgrade it and check again.

With a GitHub token saved, **Check for Updates** can also discover newer Community Server releases. **Download Server ZIP** saves the verified archive in Downloads. **Install to C:\** verifies the local archive and extracts it to a versioned folder such as `C:\Total Telemetry Server 1.4.0`. The ZIP stays in Downloads. When you are ready to upgrade, stop and close the running server and launch the newly extracted copy.

## Run from source or host headlessly

For the Electron server UI, install Node.js. From the `community-server` directory:

```sh
npm install
npm start
```

For headless operation, run `node server.cjs` from the same directory. Set the relevant environment variables before starting.

| Environment variable | Purpose |
| --- | --- |
| `TT_COMMUNITY_BIND` | Listener address. Defaults to `127.0.0.1`. |
| `TT_COMMUNITY_PORT` | Backend port. Defaults to `8787`. |
| `TT_COMMUNITY_DATA` | Data directory. Defaults to `data` beside `server.cjs`. |
| `TT_COMMUNITY_KEY` | Shared access key. |
| `TT_COMMUNITY_OWNER_PASSWORD` | Owner password for administrative actions. |
| `TT_COMMUNITY_MINIMUM_GAME_VERSION` | Optional minimum version for shared track records. |
| `TT_TPR_UPDATES_DIRECTORY` | Optional TPR installer directory. |

When building a Windows server ZIP with HTTPS support, run `python community-server/bundle-caddy.py PATH_TO_UNPACKED_SERVER` after staging the Windows app and before creating the ZIP. The script verifies the pinned Windows x64 Caddy archive and stages the executable and license under `resources/caddy`.
