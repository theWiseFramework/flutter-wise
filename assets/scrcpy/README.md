# scrcpy server

`scrcpy-server` is the unmodified server of [scrcpy 5.0.1](https://github.com/Genymobile/scrcpy/releases/tag/v5.0.1), under the Apache License 2.0 (see `LICENSE`).

SHA-256: `764eb6f79811d5211fe9df341120882ba9994c7a61b897d7bf3fb662e53bc536`

To update it, replace the file with the one from a newer release, then change the version and checksum here and `SERVER_VERSION` in `src/mirror/protocol.ts`. The protocol changes between versions, so compare that file with scrcpy's `Streamer.java` and `ControlMessageReader.java`.
