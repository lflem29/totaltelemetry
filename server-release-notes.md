## Total Telemetry Community Server 1.5.022

- Installs a Windows Defender Firewall exception for bundled Caddy on TCP 80 and 443 when HTTPS service hosting is enabled.
- Updates the rule for a new package after the service passes its startup check. Failed upgrades restore existing settings and keep the previous rule. Uninstall removes the service rule or transfers it to Caddy when returning directly to HTTPS desktop hosting.
- Requests administrator access when the dashboard is opened from Program Files. The Windows service continues to run as LocalService.
