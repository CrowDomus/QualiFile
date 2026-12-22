# Third-Party Notices (Portable Windows)

This portable build vendors the following third-party assets:

- Bootstrap 5.3.3
  - License: docs/portable_windows/licenses/bootstrap-LICENSE.txt
- PrismJS 1.29.0 (core + autoloader + components)
  - License: docs/portable_windows/licenses/prismjs-LICENSE.txt
- html2canvas 1.4.1
  - License: docs/portable_windows/licenses/html2canvas-LICENSE.txt
- Konva 9.3.1
  - License: docs/portable_windows/licenses/konva-LICENSE.txt

- PDF.js 6.4.299 (Mozilla, Apache 2.0)
  - License: docs/portable_windows/licenses/pdfjs-LICENSE.txt
  - Bundled font and codec notices remain beside their assets.
- FullCalendar Standard 7.1.5 (MIT)
  - License: docs/portable_windows/licenses/fullcalendar-LICENSE.txt
  - Standard calendar views only, no Premium plugins.

## Outlook calendar authentication

- MSAL Python 1.39.0, MIT, `licenses/msal-LICENSE.txt`.
- MSAL Extensions 1.3.1, MIT, `licenses/msal-extensions-LICENSE.txt`.
- cryptography 50.0.2, Apache 2.0 or BSD, the three `licenses/cryptography-LICENSE*.txt` notices.
- PyJWT 2.15.1, MIT, `licenses/pyjwt-LICENSE.txt`.
- CFFI 2.1.1, MIT, `licenses/cffi-LICENSE.txt`.
- pycparser 3.11, BSD, `licenses/pycparser-LICENSE.txt`.

License paths above are relative to the portable notices directory. The source copies live under `docs/portable_windows/licenses`. The controlled build records a complete dependency license inventory. Authentication requires explicit user sign-in and organization permissions.

- tzdata 2026.6, `licenses/tzdata-LICENSE.txt`, IANA timezone data.
- Unicode CLDR 48 Windows zone mapping, Unicode License V3, `licenses/unicode-cldr-LICENSE.txt`.

## Published Outlook calendars

- icalendar 7.3.0, BSD-2-Clause, `licenses/icalendar-LICENSE.txt`.
- python-dateutil 2.9.0.post0, Apache 2.0 and BSD notices, `licenses/python-dateutil-LICENSE.txt`.
- six 1.17.0, MIT, `licenses/six-LICENSE.txt`.

These unmodified Python libraries parse published calendar data and bounded recurrence rules. ICS links are Windows-protected user data and are excluded from distribution packages.
