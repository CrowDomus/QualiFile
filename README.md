# QualiFile

QualiFile is a Flask application for managing a local file workspace with
previews, metadata, validation flags, project tracking, and Windows portable
packaging.

## Features

- Workspace explorer with folder navigation, filtering, sorting, and file operations
- Preview support for text, code, images, PDFs, and accelerated Office documents
- Persistent workspace navigation, editable image/PDF annotations, and automatic version history
- PDF and image utilities for merge, extraction, capture, and annotation flows
- Bulk rename with original-name history, independent file duplication, and fullscreen annotation
- Notes, tags, sidecar metadata, per-file validation tracking, and note formatting helpers
- Projects, linked roots, tasks/notes, timeline, reminders, alerts, project archiving, and opt-in inline entry composition
- Local calendars, read-only Outlook ICS subscriptions and optional Microsoft Graph connections
- Git Sync Manager for project metadata export/import and repo actions

## Interface Preview

These screenshots show QualiFile in the Dark+ theme with sample projects and documents.

### Workspace

The project switcher and folder path share a toolbar with the file actions. On smaller screens the actions wrap below the path. Choose **…** to see parent folders when the full path does not fit.

![Workspace with a project switcher, pinned files, tags and a PDF preview](.github/assets/readme/1.6.1/workspace.png)

Keep the folder tree, list and preview together in **Browse**. Switch to [Review](.github/assets/readme/1.6.1/review.png) for a larger preview or **Files** for a wide, sortable table. The controls on the right of Preview let you open, annotate and inspect a file. Choose **Layout** to show individual panes or return to Classic.

### Projects

Use **By project** for tasks, notes, linked documents and the timeline. **My day** groups upcoming work across projects. Drag tasks between columns on the [Board](.github/assets/readme/1.6.1/board.png), or choose **Classic** for the original table.

![Project overview with open tasks, pinned notes and recent documents](.github/assets/readme/1.6.1/projects.png)

### Calendar

Keep local meetings and tasks alongside optional Outlook calendars. Local items can include a project, notes and multiple linked documents. Published Outlook ICS subscriptions are read-only. Keep subscription links private. Microsoft Graph connectivity requires a configured application and permissions from the organization. Editing is optional.

![Week view with three local calendars](.github/assets/readme/1.6.1/calendar.png)

### Sync and settings

Check project snapshots and recent activity in [Git Sync Manager](.github/assets/readme/1.6.1/sync.png). In Settings, press **Ctrl + /** to find a preference, select a result and press Enter to jump to the control.

![Settings with grouped navigation, theme previews and Workspace toolbar preferences](.github/assets/readme/1.6.1/settings.png)

On first launch, select a browser in the [Windows launch dialog](.github/assets/readme/startup.png), then [choose a workspace](.github/assets/readme/workspace-selection.png).

## Requirements

- Python 3.10 or newer for source runs
- Source validated against Python 3.10 and 3.12 syntax
- Windows is the primary platform, portable builds are Windows-only
- Office previews require Windows, Microsoft Office, and `pywin32`

## Install

```bash
python -m pip install -r requirements.txt
python tools/portable/vendor_web_assets.py
python -m flask --app run.py --debug run
```

Run the asset preparation command with a network connection before the first source launch. It supplies the local calendar, PDF and annotation libraries. Portable downloads already include these files. To refresh the minified bundles, install `requirements/tools.txt` and run `python tools/build_assets.py`.

Local calendars work without an account. See [Microsoft calendar setup](docs/calendar/MICROSOFT_SETUP.md) for Outlook ICS subscriptions and optional Graph connections.

Open `http://127.0.0.1:5000` and choose a workspace root.

## Upgrading from 1.5.x

Exit QualiFile and back up your data and configuration first. The first launch upgrades the local database to schema revision 9 for calendar storage. Keep that backup if you need to return to a previous version. Never publish your data folder, authentication cache or private calendar URLs.

## Portable Builds

```bash
python -m pip install -r requirements/portable_build.txt
build_portable.bat
build_portable_embedded.bat
```

Download [QualiFile v1.6.1](https://github.com/CrowDomus/QualiFile/releases/tag/v1.6.1) for Windows.

- [QualiFile Portable](https://github.com/CrowDomus/QualiFile/releases/download/v1.6.1/QualiFile_Portable.zip)
- [QualiFile Portable Embedded](https://github.com/CrowDomus/QualiFile/releases/download/v1.6.1/QualiFile_Portable_Embedded.zip)
- [SHA-256 checksums](https://github.com/CrowDomus/QualiFile/releases/download/v1.6.1/SHA256SUMS.txt)

Portable builds bundle minified frontend assets, the user tutorial, and
vendored offline web assets under `dist/`.

## Project Structure

- `app/` Flask app, blueprints, feature modules, templates, and static assets
- `docs/` tutorial assets, schema registry, portable notices, and third-party notices
- `packaging/` Windows launchers and PyInstaller specs
- `tools/` asset and portable build helpers
- `requirements/` runtime and packaging dependency sets

## Support

QualiFile is currently maintained for personal use and is not accepting
external contributions. Bug reports, questions, and feature requests should go
through [GitHub Issues](https://github.com/CrowDomus/QualiFile/issues).

## License

QualiFile is licensed under Business Source License 1.1. Personal and other non-production use is allowed. Commercial and production use requires a license from the licensor.
