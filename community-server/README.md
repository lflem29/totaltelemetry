# Total Telemetry Community Server

**Give your racing group one place to find lap times, compare telemetry and exchange setups.**

Community Server is the optional Windows x64 companion to the [Total Telemetry desktop app](../README.md) for Le Mans Ultimate and Assetto Corsa EVO. You choose who connects, where shared data lives and which results count toward group records and trophies.

**[Download the Community Server ZIP](https://github.com/lflem29/totaltelemetry/releases/tag/community-server-v1.5.030)** · [Desktop releases](https://github.com/lflem29/totaltelemetry/releases/latest)

![Community Server dashboard showing Windows service controls, shared activity and desktop update settings](../docs/images/community-server-dashboard.webp)

*The dashboard uses fictional drivers and demonstration data.*

## What your group can do

- **Compare pace.** Drivers share eligible records and sector times. They can download a shared recording or request access from its driver, then use it as a reference in the desktop app.
- **Share setups.** Members can browse, preview and download available setups for the selected game. Drivers keep their local recordings and notes in the desktop app and choose which notes to include in an upload.
- **Set the rules for your standings.** Choose a minimum LMU game version or an earliest EVO session date. Those cutoffs apply to records and trophies. The shared lap and setup libraries remain available separately. Hosts can send selected trophy events to Discord.

## Start hosting

1. Extract the ZIP into its own folder and keep the files together. Run **Total Telemetry Community Server.exe**.
2. Choose a **Community Storage Folder**, port and connection mode. To keep your existing data during an upgrade, point the server at the same storage folder.
3. Set or generate a **Shared Access Key** for members. Keep the separate **Owner Password** private.
4. Choose **Start Server** for desktop hosting. The dashboard must stay open in this mode. To host through restarts and when nobody is signed in, use **Install as Windows Service** from the dashboard under **Program Files**. [Windows service setup](https://github.com/lflem29/totaltelemetry/blob/community-server-v1.5.030/community-server/README.md#install-from-the-dashboard)

Use the Standard desktop app with the Standard server package from this repository.

### Connect the desktop app

Give members the host name or IP, port, shared key and HTTPS setting. They enter them under **Settings → Sharing → Community Server Connection**. Save the owner password in your own desktop client if you need to manage shared records, lap access or setups.

| Who connects | Server connection |
| --- | --- |
| The same PC | Choose **This PC Only** and use the configured local port. |
| Members on a LAN or private VPN | Choose **Local Network** and share the reachable LAN or VPN address. |
| Remote members over HTTPS | Enable **HTTPS With Caddy** or use your own reverse proxy. Share the public host name and port 443. |

For bundled Caddy, point public DNS at the server and route ports 80 and 443 to the host. The local backend port is separate. Use plain HTTP only on a trusted network.

### Set a cutoff

Under **Shared Activity**, select the game. **Minimum Game Version for Track Records** uses synced LMU versions and shows the cutoff in the game’s dotted format, such as `1.4.0.0`. **Earliest Eligible Session Date** sets the locked **From Date** in EVO. If you host through the Windows service, stop the service, choose **Save Record Cutoffs**, then start the service again.

## Keep the server and clients current

- **Update a Windows service installation.** Use **Check for Updates**, then **Update Server App and Service** when an update is available. The dashboard verifies the ZIP, stages the new package and checks that the upgraded service starts. It keeps your data folder and connection settings, and rolls back if the new service fails to start. [Service upgrade guide](https://github.com/lflem29/totaltelemetry/blob/community-server-v1.5.030/community-server/README.md#update-an-installed-service)
- **Make desktop installers available to members.** Under **Desktop Updates**, enable automatic desktop downloads and save the GitHub settings. With the service running, downloads continue with the dashboard closed. **Check for Updates** also requests an immediate desktop check in 1.5.030. A GitHub token is optional for Standard Edition. A read-only token raises the GitHub API rate limit.
- **Back up or move the server.** Stop hosting before backing up the entire **Community Storage Folder**, including hidden subfolders. Save the connection settings separately and keep credentials private. Windows-encrypted settings can depend on the original user and machine. [Full server guide](https://github.com/lflem29/totaltelemetry/blob/community-server-v1.5.030/community-server/README.md)
