# Development

## Environment

- Python 3.10 or newer
- Windows recommended for full feature coverage
- `pip install -r requirements.txt` for source runs
- `pip install -r requirements/tools.txt` to rebuild minified assets
- `pip install -r requirements/portable_build.txt` for portable packaging

## Run Locally

```bash
python tools/portable/vendor_web_assets.py
python -m flask --app run.py --debug run
```

Run the asset preparation command with a network connection before the first source launch. It supplies the local calendar, PDF and annotation libraries. Portable downloads already include these files. To refresh the minified bundles, install `requirements/tools.txt` and run `python tools/build_assets.py`.

Local calendars work without an account. See [Microsoft calendar setup](docs/calendar/MICROSOFT_SETUP.md) for Outlook ICS subscriptions and optional Graph connections.

The app starts on `127.0.0.1:5000` by default and creates runtime data under
the active instance/data directory.

## Build Portable Packages

Windows-only build entry points:

```bash
build_portable.bat
build_portable_embedded.bat
```

These scripts install build dependencies, vendor offline assets, rebuild
frontend bundles, and package the launcher/server with PyInstaller.

## Validate Source

```bash
python -m compileall run.py app packaging tools
```

## Project Layout

- `app/` runtime code
- `docs/` tutorial, schema, and portable notices
- `packaging/` launchers and PyInstaller specs
- `tools/` asset and packaging helpers
- `requirements/` dependency groups
