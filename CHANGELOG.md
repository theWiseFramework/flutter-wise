# Change Log

All notable changes to the "flutter-wise" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [Unreleased]

### Changed

- Devices now lists active phones, emulators and simulators, and updates by itself.
- Add Device opens a full page where you can pair a phone by QR code, or start an Android emulator or iOS simulator. The QR code works offline.
- Paired phones reconnect over Wi-Fi without a new code.
- New Flutter Project now opens as a full page from a button in the sidebar, with template cards, inline errors and a live command preview.
- Flutter Wise icons are now added to the vscode-icons theme with a switch in the new Settings view. The standalone `Flutter Wise Icons` theme is gone.

### Removed

- Connecting by IP address or pairing code. Use the QR code instead.
- Workspace setup and undo, including all `flutterWise.*` settings. If you ran Setup Workspace, remove any leftover `flutterWise.*` entries, unwanted `files.exclude` / `search.exclude` patterns and the `workbench.iconTheme` override from `.vscode/settings.json` (or your `.code-workspace` file) by hand.
- Create Flutter Module command.
- Shortcuts view and its commands.
- Flutter Wise Dark Theme.

### Added

- Mirror Screen shows an Android phone or emulator in a tab, with mouse and keyboard control, device frames and framed screenshots.
- Flutter Wise for Android, an optional helper app that reconnects a phone with one tap and keeps Wireless debugging off the rest of the time.
- Initial release
