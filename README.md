# Flutter Wise

<p align="center">
  <img src="https://raw.githubusercontent.com/theWiseFramework/flutter-wise/refs/heads/main/assets/product/logo.png" alt="Flutter Wise Logo" width="180" />
</p>

Flutter Wise is a VS Code extension that provides:

- a form for creating new Flutter projects
- a live list of your phones, emulators and simulators, with cable-free pairing for Android phones
- your Android device's screen in a VS Code tab, with mouse and keyboard control
- Flutter file and folder icons for the [vscode-icons](https://marketplace.visualstudio.com/items?itemName=vscode-icons-team.vscode-icons) theme

## Features

### 1. New Flutter Project

Click **New Flutter Project** in the **Flutter Wise** activity bar container to open a full-page form that runs `flutter create` for you. It shows the exact command as you fill it in. You can set the parent folder, folder name, project name, description, app ID, target platforms, template and extra arguments. The new project opens in a new window.

### 2. Devices

The **Devices** view lists what is connected or running right now: Android phones over USB or Wi-Fi, Android emulators and iOS simulators. It updates by itself. Hover over a row to mirror its screen, disconnect a Wi-Fi phone or stop an emulator.

Click **Add Device** to open a full page where you can:

- **Pair a phone over Wi-Fi.** On the phone, open **Developer options → Wireless debugging → Pair device with QR code** and scan the code. No cable, IP address or pairing code is needed. This needs Android 11 or newer, with the phone and computer on the same network.
- **Start an Android emulator** that you created in Android Studio.
- **Start an iOS simulator** (macOS with Xcode).

A paired phone reconnects when it is back on the network with Wireless debugging on, while the Devices view or the Add Device page is visible. Phones connected by USB cable need no setup beyond USB debugging.

#### One-tap reconnect

Android often turns Wireless debugging off. To avoid going back to its settings, click **Install Helper** next to a connected phone on the Add Device page. This installs [Flutter Wise for Android](phone-helper/README.md), a small helper app. From then on:

- Tap **Connect** in the app, or its Quick Settings tile, to reconnect without pairing again.
- Wireless debugging turns off when you disconnect the phone in VS Code, or after 8 hours. You can change the time in the app.
- If the network stops devices from finding each other, click **Show a connect code** and scan it with the app.

A phone set up this way over a USB cable doesn't need the pairing QR code at all.

### 3. Screen mirroring

Hover over an Android phone or emulator in the **Devices** view and click **Mirror Screen** to open it in a tab. Nothing is installed on the device.

- **Control it** by clicking, dragging, scrolling and typing. Copy and paste with the usual shortcuts.
- **Use the buttons** for Back, Home, Recent Apps, volume, power and Rotate. Closing the tab puts the rotation setting back.
- **Take a screenshot** at full size. It includes the device frame that is showing.
- **Change the frame.** Flutter Wise picks one that matches the device, or a plain one that fits any device. Choose **No frame** to hide it.

There is no sound. Apps can stop their screens from being shown, so banking apps and some password screens are black. To add a frame, add its measurements to `src/mirror/frames.ts`.

### 4. Icons for vscode-icons

Flutter Wise adds its icons to the [vscode-icons](https://marketplace.visualstudio.com/items?itemName=vscode-icons-team.vscode-icons) theme instead of shipping its own. With vscode-icons installed, turn on **Flutter icons** in the **Settings** view of the **Flutter Wise** activity bar container. All other files keep their vscode-icons icon.

Turning it on:

- copies the icons into the custom icons folder that vscode-icons uses
- adds entries to `vsicons.associations.files` and `vsicons.associations.folders` in your user settings; your own entries are kept and take priority

The icons apply to every project, because vscode-icons builds one theme for all of them. Turn the switch off to undo everything. Do this before uninstalling Flutter Wise.

## Commands

- `Flutter Wise: New Flutter Project`
- `Flutter Wise: Add Device`
- `Flutter Wise: Refresh Devices`
- `Flutter Wise: Mirror Screen`
- `Flutter Wise: Add Icons to vscode-icons`
- `Flutter Wise: Remove Icons from vscode-icons`

## Requirements

- VS Code `1.77.0` or newer
- Flutter SDK for creating projects
- Android platform-tools (`adb`) for Android phones and emulators
- Android Emulator to start Android emulators
- Xcode to start iOS simulators
- vscode-icons for the icons

`adb` and `emulator` are looked up in:

1. `ANDROID_SDK_ROOT` / `ANDROID_HOME`
2. VS Code settings: `android.androidSdkPath` or `flutter.androidSdkPath`
3. the default Android SDK folder for your system
4. `PATH`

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

Screen mirroring uses the server from [scrcpy](https://github.com/Genymobile/scrcpy), Copyright (C) 2018 Genymobile, Copyright (C) 2018-2026 Romain Vimont, Apache License 2.0 (see `assets/scrcpy/LICENSE`).

QR codes are made with [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator), Copyright (c) 2009 Kazuhiko Arase, MIT.
