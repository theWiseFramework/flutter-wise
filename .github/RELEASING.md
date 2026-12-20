# Releasing

Pushing a tag such as `v0.0.6` runs [publish.yml](workflows/publish.yml). It tests the extension, builds the Android app with the release key, and publishes the same version to the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=wiseframework.flutter-wise) and [Open VSX](https://open-vsx.org/namespace/theWiseframework). No store token is stored: both stores trust the workflow itself.

## Each release

1. Raise `version` in `package.json`, and add the changes to `CHANGELOG.md`.
2. If the Android app changed, raise `versionCode` in `phone-helper/app/build.gradle.kts`.
3. Commit and push, then tag that commit:

   ```bash
   git tag v0.0.6
   git push origin v0.0.6
   ```

The tag must match the version in `package.json`, or nothing is published. A version can only be published once, so if a release fails after publishing to one store, raise the version and tag again.

## Setting up, once

### VS Code Marketplace

1. Open the [publisher management page](https://marketplace.visualstudio.com/manage) and choose `wiseframework`.
2. Select **Trusted Publishing**, then **Create**, and enter:
   - **Repository owner:** `theWiseFramework`
   - **Repository:** `flutter-wise`
   - **Workflow:** `publish.yml`
   - **Environment:** `release`

### Open VSX

The extension is published there as `theWiseframework.flutter-wise`, because Open VSX names extensions after the namespace. The workflow changes the publisher for that copy only.

1. Sign in to [open-vsx.org](https://open-vsx.org) as an owner of the `theWiseframework` namespace.
2. Open [Trusted publishers](https://open-vsx.org/user-settings/trusted-publishers) and add the same repository, workflow and environment.

### GitHub

In the repository, open **Settings → Secrets and variables → Actions** and add:

| Secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | The key file, encoded: run `base64 -i flutter_wise.jks \| pbcopy` and paste |
| `ANDROID_STORE_PASSWORD` | `storePassword` from `phone-helper/key.properties` |
| `ANDROID_KEY_ALIAS` | `keyAlias` |
| `ANDROID_KEY_PASSWORD` | `keyPassword` |

Optionally, under **Settings → Environments → release**, add yourself as a required reviewer. Each release then waits for your approval before it is published.
