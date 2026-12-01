# Owner-controlled signing

Helix release APKs are produced **unsigned**. The owner signs them; Helix tooling never creates, stores or commits a production key.

1. Owner generates a keystore on a machine they control (`keytool -genkeypair ...`) and stores it outside the repository, with a backup.
2. Align and sign the unsigned APK: `zipalign -p 4 in.apk aligned.apk` then `apksigner sign --ks <keystore> --out helix-signed.apk aligned.apk`.
3. Verify: `apksigner verify --print-certs helix-signed.apk`; record the certificate SHA-256 in the release notes.
4. Never commit keystores, passwords or `keystore.properties`. Google Play publishing is out of scope and needs separate owner action.

Status: no production key generated (cloud lane). Signing NOT_RUN until the owner does it.
