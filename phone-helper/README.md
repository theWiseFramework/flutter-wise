# Flutter Wise Helper

An Android app that turns Wireless debugging on and off, so that a phone can reconnect to VS Code with one tap. The Flutter Wise extension installs it from its **Add Device** page.

It can't replace the first connection. Android only accepts a new computer through its own pairing screen or a USB cable.

## How it works

- **Connect** (in the app or the Quick Settings tile) sets Android's `adb_wifi_enabled` setting. The computer then finds the phone by itself.
- **Scan Code in VS Code** is for networks where that doesn't work. The code holds the computer's address and a one-time token. The app sends back the port that Wireless debugging is using, and the extension connects to it.
- Wireless debugging turns off after 8 hours by default, or when the phone is disconnected in VS Code.

Changing that setting needs `WRITE_SECURE_SETTINGS`, which only adb can grant. The extension does this after installing:

```bash
adb shell pm grant com.wiseframework.flutterhelper android.permission.WRITE_SECURE_SETTINGS
```

The app needs Android 11 or newer.

## Building

From the root of the repository:

```bash
npm run build:helper
```

This builds the app and copies it to `dist/helper`, where the extension looks for it. It needs the Android SDK and Java; it finds Android Studio's copies by itself. Publishing the extension runs this automatically.

Raise `versionCode` in `app/build.gradle.kts` with every change. The extension compares it with the version on the phone to offer updates.

## Signing

Without a release key, the app is signed with your computer's debug key. That is fine for development, but **set up a release key before publishing**. Phones only accept updates signed with the same key, so if it changes, everyone has to uninstall the app first.

Make a key once:

```bash
keytool -genkeypair -keystore phone-helper/release.jks -alias helper -keyalg RSA -keysize 4096 -validity 10000
```

Then create `phone-helper/keystore.properties`:

```properties
storeFile=release.jks
storePassword=...
keyAlias=helper
keyPassword=...
```

Git ignores both files. Back them up somewhere safe: a lost key can't be replaced.
