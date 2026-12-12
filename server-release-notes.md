## Total Telemetry Community Server 1.5.011

- Adds **Install as Windows Service** to the dashboard. The switch reuses the shared storage folder, port, credentials, HTTPS settings, record cutoffs, and Trophy Discord settings.
- Adds **Start Server** and **Stop Server** controls for service hosting. The status updates when the service changes in Windows Services.
- If installation fails while desktop hosting is active, the app restores desktop hosting.
- TPR hosts can pick their existing updates folder before migration.

Open the server from a permanent folder under **Program Files** and approve the Windows administrator prompt with the same account. If you've already installed the service, stop it and replace the package files in its existing folder. Keep the `resources/service/private` folder and your community storage folder.
