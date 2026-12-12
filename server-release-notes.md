## Total Telemetry Community Server 1.5.024

- Renames the update button to **Update Server App and Service**.
- Clarifies that the updater downloads the new version while the service is still hosting, verifies the replacement service, and reopens the dashboard in the new version.
- Suspends automatic recovery while verifying a service upgrade, then restores the existing recovery policy. This keeps a previously stopped service stopped after an upgrade retry.
