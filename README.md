# Flutter Wise

<p align="center">
  <img src="https://raw.githubusercontent.com/theWiseFramework/flutter-wise/refs/heads/main/assets/product/logo.png" alt="Flutter Wise Logo" width="180" />
</p>

Flutter Wise is a VS Code extension that provides:

- a form for creating new Flutter projects
- Android device discovery and wireless ADB pairing tools
- Flutter file and folder icons for the [vscode-icons](https://marketplace.visualstudio.com/items?itemName=vscode-icons-team.vscode-icons) theme

## Features

### 1. New Flutter Project

Click **New Flutter Project** in the **Flutter Wise** activity bar container to open a full-page form that runs `flutter create` for you. It shows the exact command as you fill it in. You can set the parent folder, folder name, project name, description, app ID, target platforms, template and extra arguments. The new project opens in a new window.

### 2. Devices (ADB)

The **Devices** view provides:

- ADB status checks
- connected device list
- connection actions:
  - Connect by IP
  - Connect by pairing code
  - Connect by QR (Wireless Debugging flow)
  - Refresh

The QR flow opens a webview QR panel, waits for mDNS pairing discovery, pairs with `adb pair`, and attempts automatic `adb connect`.

### 3. Icons for vscode-icons

Flutter Wise adds its icons to the [vscode-icons](https://marketplace.visualstudio.com/items?itemName=vscode-icons-team.vscode-icons) theme instead of shipping its own. With vscode-icons installed, turn on **Flutter icons** in the **Settings** view of the **Flutter Wise** activity bar container. All other files keep their vscode-icons icon.

Turning it on:

- copies the icons into the custom icons folder that vscode-icons uses
- adds entries to `vsicons.associations.files` and `vsicons.associations.folders` in your user settings; your own entries are kept and take priority

The icons apply to every project, because vscode-icons builds one theme for all of them. Turn the switch off to undo everything. Do this before uninstalling Flutter Wise.

## Commands

- `Flutter Wise: New Flutter Project`
- `Flutter Wise: Refresh Devices`
- `Flutter Wise: Connect Device`
- `Flutter Wise: Connect Device by IP`
- `Flutter Wise: Connect Device by QR`
- `Flutter Wise: Connect Device by Pairing Code`
- `Flutter Wise: Add Icons to vscode-icons`
- `Flutter Wise: Remove Icons from vscode-icons`

## Requirements

- VS Code `1.77.0` or newer
- Flutter SDK for creating projects
- Android platform-tools (`adb`) installed for device features
- vscode-icons for the icons

`adb` is resolved from:

1. `ANDROID_SDK_ROOT` / `ANDROID_HOME`
2. VS Code settings: `android.androidSdkPath` or `flutter.androidSdkPath`
3. macOS default: `~/Library/Android/sdk`
4. PATH fallback (`adb`)

## Installation

### Visual Studio Marketplace

1. Open **Extensions** in VS Code.
2. Search for `Flutter Wise`.
3. Click **Install**.

### Open VSX

1. Open extensions in your Open VSX-based editor (for example, VSCodium).
2. Search for `Flutter Wise`.
3. Click **Install**.

## License

MIT (see `LICENSE`).
