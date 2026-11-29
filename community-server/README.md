# Total Telemetry Community Server

The server stores shared best-lap ZIPs and lets friends browse and import them from Total Telemetry. It runs separately from the telemetry app.

## Start the Windows app

1. Extract the Windows x64 ZIP to a folder and open **Total Telemetry Community Server.exe**. Keep the files from the archive together.
2. Choose a port, listening mode and lap storage folder. The friend builds come with the same shared key and default connection at 122.199.1.176:8787. On an existing host, choose **Use Bundled Key** and start the server to adopt that key. The app generates a separate owner password on first launch.
3. Click **Start Server**. Use **Copy Address** and **Copy Key** to give your friends the address, port and key privately. The shared key and separate owner password are saved using Windows secure storage. Give friends only the shared key.
4. Leave the app open while friends use the server. **Stop Server** stops incoming connections. Closing the window exits the app.

Use **Local Network** for LAN or private VPN access. Allow inbound TCP on the chosen port on the Windows firewall for that network. For an HTTPS reverse proxy on the same PC, choose **This PC Only**, point the proxy at the listener and give friends the proxy hostname and HTTPS port. Keep the built-in HTTP listener on a trusted network.

## Run from source

Install Node.js and run `npm install` followed by `npm start` in this folder to open the desktop UI. Headless hosting is also available with `node server.cjs` and the `TT_COMMUNITY_KEY`, `TT_COMMUNITY_PORT`, `TT_COMMUNITY_BIND`, and `TT_COMMUNITY_DATA` environment variables.

## Remove a shared lap

In your own copy of Total Telemetry, enter the **Owner Password** in **Settings → Sharing → Community Server**. Open **Browse Community Laps for Import** and use **Remove from Server** on the lap you want to delete. The server requires both the shared key and the owner password for removal. Copies already imported into local libraries remain available.

## Connect Total Telemetry

1. Open **Settings → Sharing → Community Server** to view or change the prefilled address, port and shared key. Reset All Settings keeps the current community address, port and shared key. Enable **Use HTTPS** for an HTTPS endpoint.
2. Open a session and choose **Upload to Community Server** in its best-lap export dialog.
3. In **Session Library → Imported Laps**, choose **Browse Community Laps for Import**. Choose a track, layout, driver or game version from the filter dropdowns, then select **Import Lap** beside the lap you want, then **Use as Reference** in the local Imported Laps list.
4. Use **Import Local Lap Files** there to add ZIP files from disk.

The Windows app stores uploads in the Lap Storage Folder shown in its settings. The headless server defaults to `data` beside `server.cjs`. Back up that folder to keep shared laps. Members with the shared key can upload and download laps. Uploads are capped at 32 MiB per lap. The server stores ZIPs as files and Total Telemetry validates them before adding them to the local reference library.

## Set a minimum game version for Track Records

Stop the server, enter **Minimum Game Version for Track Records**, then start it again. Use a dotted version such as `1.1.2`. Leave the field blank to allow any version. For headless hosting, set `TT_COMMUNITY_MINIMUM_GAME_VERSION` before starting the server.

The server accepts official records from the configured version or newer. Each driver has one shared record per track, layout and car class. Total Telemetry locks the Track Records game version filter to the server setting while record sharing is enabled. Existing telemetry files and laps in the Community Laps browser are unaffected.

## Upgrade private Track Records sharing

Upgrade the Community Server first, then each Total Telemetry installation. Existing timing records stay visible for older clients. To publish new records or request private telemetry, use the upgraded desktop app and confirm the driver name after its local telemetry scan. The app stores a private installation credential using the operating system's secure storage. Existing records become requestable when their owner republishes the lap from the upgraded app. Earlier open requests cannot be claimed by the new installation identity.

Track Records and shared telemetry work over HTTP or HTTPS according to the **Use HTTPS** checkbox in Total Telemetry. HTTP sends credentials, records and lap files without encryption. For HTTPS, run the Community Server in **This PC Only** mode behind an HTTPS reverse proxy on the same host and allow remote traffic through the proxy. A full app reset asks you to confirm the driver again. Confirming the same name reuses the private Track Records identity and restores access to pending requests. Confirming a different name creates a fresh identity. Downloaded laps stay on disk.

## Offer one-click TPR desktop updates

In the packaged TPR Community Server, choose **Open TPR Updates Folder**. This opens the **TPR Updates** folder beside the server executable. Download the single desktop installer from the private TPR GitHub release and copy it into the folder with its original name, for example `Total-Telemetry-TPR-Edition-1.1.0-Setup.exe`. If copying directly to a running server, give the file a temporary extension during the copy and rename it to `.exe` once complete. The server offers the highest version in the folder, so staging a newer installer does not require a server restart. Keep this folder writable only by the server operator.

Install an update-capable TPR desktop build manually once. It checks the configured Community Server on startup. You can also use **Settings → Check for TPR Updates**. When an update is offered, **Install and Restart** downloads it, verifies its size and SHA-256 digest against the server response, and relaunches after installation. The client trusts the configured server to supply genuine TPR installers. Remote updates use HTTPS and the community access key. For a local headless deployment, opt in with `TT_TPR_UPDATES_DIRECTORY`.

## Built-in HTTPS for the TPR editions

The TPR desktop defaults to `TorrensPlaceRacing.asuscomm.com`, port **443**, with **Use HTTPS** enabled. An existing saved custom endpoint can be changed under **Settings → Sharing → Community Server**.

For the packaged Windows TPR server, leave **Enable HTTPS With Caddy** on and click **Start Server**. The server uses the same hostname and Caddy obtains and renews its TLS certificate. The hostname must resolve to your public IP. Reserve the server PC’s LAN IP, forward TCP **80** and **443** to the same ports on that PC, and allow both ports through Windows Firewall. Caddy uses port 80 for certificate validation and HTTP redirects. The backend port is bound to localhost when Caddy is enabled. Keep the server open and allow time for the first certificate to be issued.

To package a Windows server with HTTPS support, run `python community-server/bundle-caddy.py PATH_TO_UNPACKED_SERVER` after staging the server application and before zipping the release. The script verifies the pinned official Windows x64 archive and bundles Caddy with its license under `resources/caddy`.
## Automatic TPR Desktop Downloads

In the packaged TPR server, create a GitHub fine-grained personal access token for the private `lflem29/totaltelemetrytpr` repository with **Contents: Read-only** access. Paste it into **Read-Only GitHub Token**, select **Automatically Download TPR Desktop Releases**, and click **Save GitHub Settings**. The server stores the token using Windows credential encryption.

The server app checks at startup, every five minutes while it is open, and when you click **Check for Updates**. It downloads published TPR desktop installers, verifies their size and SHA-256 checksum, and places them in **TPR Updates** for connected clients. Drafts, prereleases, and Community Server releases are excluded. Manual placement in the same folder is still supported.

With a token saved, Check for Updates also looks for newer TPR Community Server releases, even if desktop downloads are disabled. Click **Open Server Download** to open the release and download its Windows ZIP. Stop and close the running server, extract the ZIP into a new folder, then launch the server from that folder. Keep your existing lap storage folder.
