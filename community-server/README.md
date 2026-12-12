# Total Telemetry Community Server

The Community Server is an optional Windows x64 companion to the [Total Telemetry desktop app](../README.md). It hosts shared telemetry, track records, private lap requests, trophies, and setups for Le Mans Ultimate and Assetto Corsa EVO.

**[Download the Community Server Windows ZIP](https://github.com/lflem29/totaltelemetry/releases/tag/community-server-v1.5.011)** · **[Desktop releases](https://github.com/lflem29/totaltelemetry/releases)**

To start Community Server automatically with Windows, follow the [Windows service setup](https://github.com/lflem29/totaltelemetry/blob/community-server-v1.5.011/community-server/README.md#install-from-the-dashboard).

## Start hosting

1. Extract the ZIP into its own folder and run **Total Telemetry Community Server.exe**. Keep the files in the extracted folder together.
2. Select a **Community Storage Folder**, a port, and a connection mode. On an upgrade, select the existing storage folder.
3. Set or generate the **Shared Access Key**. The **Owner Password** gives access to administrative actions. Give members the shared key and keep the owner password private.
4. Choose **Start Server** and check that the dashboard says **Running**. Keep the app open while hosting. **Stop Server** stops incoming connections and unlocks the settings.

Use the matching Standard server package from this repository.

## Connect a desktop

Give members the host name or IP, port, shared key, and HTTPS setting. They enter these under **Settings → Sharing → Community Server Connection** in the desktop app. Save the owner password in your own desktop client if you need to manage shared records, requests, uploaded laps, or setups.

| Connection | Server configuration |
| --- | --- |
| Desktop and server on the same PC | **This PC Only** with the chosen local port. |
| LAN or private VPN | **Local Network** with a reachable LAN or VPN address and the appropriate firewall rule. |
| Hosted HTTPS | Enable **Enable HTTPS With Caddy** in the Windows package or use your own reverse proxy. Pass the HTTPS host name and port to members. |

For the bundled HTTPS option, point a public host name at the server’s public address and allow ports **80** and **443** to reach Caddy. Keep the local backend port separate. Clients use the public host name, port **443**, and **Use HTTPS**. Plain HTTP carries member credentials and data in clear text. Use it on a trusted network.

## Set record eligibility

Select the game on the dashboard. **Shared Activity** shows totals for records, telemetry, and setups.

- **Le Mans Ultimate** · **Minimum Game Version for Track Records** lists versions from synced LMU records and retains your existing selection. A minimum of `1.4.0.0` accepts that release and later versions. The server stores the cutoff as `1.400` and also recognises the XML form `1.4000` and previously saved dotted values.
- **Assetto Corsa EVO** · Set **Earliest Eligible Session Date** to restrict the records and trophy standings by date. The desktop shows the cutoff as a locked **From Date** filter.
- Eligible results can supply lap times and sectors without telemetry. A downloadable reference requires a matching recording and access to the trace. Record cutoffs apply to eligible records and trophies. The separate shared lap and setup libraries remain browsable.

## Share and manage content

- Drivers enable **Share Track Records With Community Server** after confirming their identity. Use **Records** and **Trophies** in the desktop client to view standings. Depending on availability, drivers can request access or download an available trace.
- Drivers publish a lap using **Share Your Best Lap from This Session → Upload to Community Server**. Members can browse it under **Sessions → Browse Community Server**, download it, and open the saved copy. A verified uploader can use **Replace Shared Lap** to update an existing share.
- With the owner password saved, use **Settings → Sharing → Manage Shared Records and Lap Access** and the Community Laps and Community Setups browsers to administer shared content.
- **Trophy Activity to Discord** can post selected trophy events to a configured webhook while the server is running. Desktop lap exports to Discord use their own sharing settings.

## Upgrade or back up

Stop and close the server before taking a consistent backup of the **entire Community Storage Folder**, including its hidden subfolders. Record the connection settings and keep credentials in a secure place. Windows-encrypted settings can depend on the original machine and user.

To upgrade, stop and close the old server, extract the new ZIP into a new folder, and open the new executable. Check that it points to the same storage folder and uses the expected port, host name, and HTTPS setting before starting it. Desktop users can then reconnect using the same details.

For desktop upgrades, use the latest Standard installer from [Releases](https://github.com/lflem29/totaltelemetry/releases).
