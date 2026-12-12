## Total Telemetry Community Server 1.5.017

- Adds **Update Windows Service** to download and verify server updates, stage the new package, and check that Windows can start it.
- Keeps shared storage, service credentials, HTTPS certificates, startup type, and running or stopped state. If the new version cannot start, the previous service is restored.

To enable in-app service updates, open the 1.5.017 dashboard from **Program Files** as administrator and use **Reinstall Windows Service** once. Future releases can then be installed with **Update Windows Service**.
