# Owner-controlled signing procedure (proposal; no key exists, none was generated)

Applies to the unsigned release APKs (`app-mobile-release-unsigned.apk`, `app-tv-release-unsigned.apk`). Helix tooling never creates, stores, reads or commits a production key; `tests/releaseHygiene.test.ts` fails if key material or a signing config appears in the tree.

1. **Prepare offline.** On a machine the owner controls, with no network exposure to Helix tooling: install Android build-tools (matching the manifest's platform) and a JDK.
2. **Generate the key (owner only).** `keytool -genkeypair -v -keystore helix-release.jks -alias helix -keyalg RSA -keysize 4096 -validity 10000`. Store the keystore and passphrase outside every Helix repository and outside any cloud session; keep two encrypted copies in separate places. Record who holds them. Losing the key means users must reinstall.
3. **Verify inputs.** Check the unsigned APK's SHA-256 against the release manifest's artifact list for the exact revision (`sha256sum -c`), and confirm `release-manifest.json` revision equals the tagged commit and `dirty:false`.
4. **Align and sign.** `zipalign -p 4 in.apk aligned.apk` then `apksigner sign --ks helix-release.jks --out helix-<surface>-<version>-signed.apk aligned.apk`.
5. **Verify.** `apksigner verify --print-certs signed.apk`; record the certificate SHA-256 fingerprint in the release notes and in a signed tag message. Re-run the purity check on the signed APK.
6. **Record.** Append signed-APK checksums and the fingerprint to a release record kept with the owner's archive. Do not put the keystore or passphrase in the record.
7. **Key rotation / compromise.** Android supports signature-lineage rotation with a new key from API 28; plan before first release (decision D-4).

Status: NOT_RUN (owner action). Signing, publication and Google Play are outside this wave.
