## Total Telemetry Community Server 1.5.016

- Adds **Reinstall Windows Service** to recover a service registration from the dashboard.
- Repairs a disabled service or switches a registration from an older package in Program Files. It preserves the saved service settings, shared storage and HTTPS certificates.
- The new copy starts the service and checks that it responds.

The dashboard warns and blocks installation or reinstallation unless it was opened as administrator.

Open the 1.5.016 dashboard from **Program Files** using **Run as administrator**, then select **Reinstall Windows Service**. Hosting may briefly pause. Use **Install as Windows Service** for a fresh install.
