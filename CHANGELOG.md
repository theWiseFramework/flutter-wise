# Change Log

All notable changes to the "flutter-wise" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [Unreleased]

### Changed

- New Flutter Project now opens as a full page from a button in the sidebar, with template cards, inline errors and a live command preview.
- Flutter Wise icons are now added to the vscode-icons theme with a switch in the new Settings view. The standalone `Flutter Wise Icons` theme is gone.

### Removed

- Workspace setup and undo, including all `flutterWise.*` settings. If you ran Setup Workspace, remove any leftover `flutterWise.*` entries, unwanted `files.exclude` / `search.exclude` patterns and the `workbench.iconTheme` override from `.vscode/settings.json` (or your `.code-workspace` file) by hand.
- Create Flutter Module command.
- Shortcuts view and its commands.
- Flutter Wise Dark Theme.

### Added

- Initial release
