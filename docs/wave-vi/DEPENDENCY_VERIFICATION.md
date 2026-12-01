# Gradle wrapper and dependency verification

## Wrapper
`clients/android/gradle/wrapper/gradle-wrapper.properties` pins `distributionSha256Sum` for gradle-8.14.3-bin.zip
(`bd71102213493060956ec229d946beee57158dbd89d0e62b91bca0fa2c5f3531`), copied from https://gradle.org/release-checksums/.
`gradle-wrapper.jar` in the repo hashes to the official wrapper-JAR checksum
(`7d3a4ac4de1c32b59bc6a4eb8ecb8e612ccd0cf1ae1e99f66902da64df296172`).
The wrapper download and checksum were confirmed on the workstation.

## Dependency verification
`clients/android/gradle/verification-metadata.xml` holds SHA-256 hashes for 440 components (plugins, Android Gradle Plugin
tooling, Kotlin, AndroidX, Media3, test libraries), generated with
`gradle --write-verification-metadata sha256 -PwithAndroid assemble test :app-mobile:lintDebug :app-tv:lintDebug`.

Limits (honest):
- Hashes are trust-on-first-use over TLS from Maven Central / Google Maven. PGP signature verification is off (`verify-signatures=false`).
- A build with verification on, run after generation, passes: `:app-mobile:assembleDebug :app-tv:assembleDebug test`.
- Tamper tests, 2026-12-01, fresh clone of `c24b7078` with an empty, separate Gradle home: clean build PASS; one altered hash REJECTED; one altered cached artifact REJECTED; build after restoring PASS; wrong wrapper checksum REJECTED; wrapper jar equals the official checksum. Tracked tree stayed clean.
- Dependency locking is not enabled; versions are declared explicitly.

Updating: run the command above, review `git diff` of the metadata file, and never disable verification or TLS checks to get past a failure.
