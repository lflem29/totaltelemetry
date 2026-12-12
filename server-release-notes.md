## Total Telemetry Community Server 1.5.012

- Fixes Windows service installation when an existing Caddy HTTPS certificate has a long path.
- Keeps the existing HTTPS certificates and shared data when switching from desktop hosting.

Extract the Windows ZIP into a permanent folder under **Program Files** and click **Install as Windows Service**. If the service is already installed, stop it before replacing the package files in its existing folder. Keep `resources/service/private` and your community storage folder.
