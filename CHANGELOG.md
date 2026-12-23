# Changelog

All notable changes to this project are documented in this file.

## 1.6.1 - 2026-12-23

- Place the project switcher, navigation and folder path on the left of the Workspace toolbar and file actions on the right. Move actions below the path when space is limited.
- Open the parent folder menu on long paths. Hover over the current folder to see the full path.
- Align file actions on the right of Preview and keep the controls within narrow panes.
- Preserve responsive rules in the portable stylesheets. Refresh the interface gallery and offline tutorial.

## 1.6.0 - 2026-12-22

- Navigate projects with Overview, My day and Board. Keep Classic for existing table and timeline workflows.
- Switch between Browse, Review and Files, pin folders and files, filter by tag or type, and inspect notes and history from Preview.
- Find a setting with Ctrl + /, preview themes and see pending changes. Improve resizing across screens, the first folder picker and the Windows launch dialog.
- Add local calendars with tasks, meetings, notes and document links. Overlay private read-only Outlook ICS feeds or use optional Microsoft Graph accounts with editing controls.
- Improve calendar navigation, recurring events and time zone handling. Configure hours, weekends and monthly event styles.
- Read and scroll long code and text files in the preview pane.
- Include calendar dependencies and time zone data in both Windows builds. The calendar schema upgrades local storage to revision 9. Back up the current data and configuration before upgrading.

## 1.5.1 - 2026-10-15

- Serve bundled PDF JavaScript modules and workers with a valid JavaScript content type regardless of Windows file associations.
- Version PDF module URLs so an upgrade avoids incorrect content types retained in the browser cache.
- Reload the isolated PDF reader when entering or leaving fullscreen so the document remains visible.
- Verify PDF module responses during portable builds and test actual PDF rendering, annotation save and fullscreen round trips.

## 1.5.0 - 2026-10-14

- Open supported selected images and PDFs directly in a shared annotation workspace.
- Load additional annotation panels on demand and suppress the browser menu while panning.
- Use the current user's name for PDF objects and omit synthetic comment text that adds note indicators.
- Preserve editable PDF objects across saves and retain genuine existing comments.
- Optionally rename a single file when copying or moving it, with existing collision and history protection.
- Open Manage Tags directly when the current workspace or project has no tags.
- Show filenames without paths in bulk rename previews and rename history.
- Update the offline tutorial for these workflows.

## 1.4.1 - 2026-10-13

- Keep multiple files visible while annotating in fullscreen, with independent drafts, undo and PDF page state.
- Save the active file or all modified files, retaining unsaved work after partial failures.
- Export each PDF annotation as an independent vector object that compatible PDF editors can move, resize or remove.
- Align the PDF Annotate control with image controls and improve repeated image saves.
- Preserve every rapid quick capture with a unique generated filename.
- Update the tutorial for simultaneous editing and independent PDF objects.

## 1.4.0 - 2026-10-13

- Annotate PDF pages with the image annotation tools, including numbering, while preserving original text and page geometry.
- Select and transform multiple annotation objects together, with grouped undo and predictable numbering controls.
- Annotate supported images and PDFs from single-file and multiple-file fullscreen views.
- Preview bulk prefix, suffix and sequential renames, and safely restore recorded original names.
- Duplicate files with independent annotation and version histories.
- Select a tag's visible files by double-clicking its header, and fix rename cursor and drag interactions.
- Improve fullscreen discoverability, safe saves, offline assets and the user tutorial.

## 1.3.1 - 2026-09-28

- Fix blank previews of larger PDFs and Office-generated PDFs while preserving document isolation.
- Keep preview warnings compact and contained within the preview pane.
- Remove merge file-count and aggregate size limits, process image pages incrementally and serialize merges.
- Preserve existing output files when a merge fails.
- Show per-file annotation progress with concise summaries and expandable failure details.
- Add an off-by-default setting to replace matching filenames on capture and merge. Replaced captures retain image history.
- Update the offline tutorial.

## 1.3.0 - 2026-09-27

- Remember the current workspace folder across browser refreshes and improve the project workspace selector.
- Copy annotations from a reference image to one or multiple images, with reference preview, visible selection and optional preservation of existing annotations.
- Navigate between images in the annotation tool with save or discard prompts, and refresh the preview after saving.
- Keep automatic image history in internal application storage and restore previous versions with previews while preserving tags.
- Improve modal close controls, annotation toolbar labels and capture controls.
- Preserve successfully exported Word previews when document cleanup disconnects, and restart the affected preview session.
- Accelerate uncached Office previews with a controlled reusable Office session, bounded waits and cleanup. Existing Fast and Standard quality modes remain available, and acceleration can be disabled in Settings.
- Harden local request validation, OS capabilities, logging privacy, file target containment and overwrite recovery.
- Update PDF processing to pypdf 6.15.0 and refresh the offline user tutorial.

## [1.0.0] - 2026-03-29

### Added

- Initial production release of QualiFile
- Workspace explorer, previews, PDF/image tooling, notes, tags, and validation flows
- Projects, timeline, alerts, and Git Sync Manager
- Windows portable and embedded portable packaging

### Fixed

- Release alignment for versioning, documentation, and runtime request size defaults
