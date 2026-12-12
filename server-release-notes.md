## Total Telemetry Community Server 1.5.013

- Adds **Install to Program Files** to the server updater and requests Windows administrator approval when needed.
- Fixes Windows service migration when an existing Caddy HTTPS certificate has a long path.

Download the server ZIP from the dashboard, then click **Install to Program Files**. Open the new copy from its install folder. If you already host through the Windows service, stop it and replace the files in its existing package folder to update that service. Keep `resources/service/private` and your community storage folder.
