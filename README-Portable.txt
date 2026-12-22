QualiFile Portable
===================

Usage
- Launch QualiFile.exe from this folder. Choose a browser and select Start. The window shows progress as the local server starts on 127.0.0.1. You can remember the browser for later launches.
- On first launch, pick the workspace folder to manage. This choice is saved inside data/notes/root_state.json.
- To close the app, open Settings → Utilities → Exit QualiFile. This shuts down the local server so no background processes remain.

Using the interface
- Projects includes By project, My day, Board and Classic. Workspace offers Browse, Review and Files.
- In Settings, press Ctrl + / to find a preference. Open the offline tutorial for detailed instructions.
- Local calendars work without a Microsoft account. Outlook ICS subscriptions are read-only and require a network connection for refresh. Treat each ICS address as a private link.
- Before an upgrade, stop QualiFile and back up your existing data and configuration. Keep them out of the release archive. Windows-protected connection credentials may require reconnection on a different PC or Windows account.

Data locations (all kept inside this folder)
- data/preview_cache: PDF/image previews generated on the fly.
- data/office_cache: Microsoft Office-to-PDF preview cache.
- data/notes: Root selection state and other small runtime files.
- activity.log: Written next to the data folder if logging is enabled.

Notes
- The server only listens on 127.0.0.1.
- Keep this folder together when moving or zipping the app.
- Source code is bundled inside the executables; static assets are shipped minified without source maps.
