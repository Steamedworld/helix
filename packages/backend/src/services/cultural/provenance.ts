/**
 * Exact provenance of the contract Helix implements. Values were checked on 2026-12-13 against Steamedworld/aravien-studio
 * at the frozen revision (git object hashes, not a moving branch head). See docs/wave-xi/CONTRACT_PROVENANCE.md.
 */
export const CONTRACT_SOURCE = {
  repository: 'Steamedworld/aravien-studio',
  branch: 'feature/cultural-package-v1',
  frozenRevision: '50428f003189d5c108f255f2c0b3707bc363424e',
  governanceCheckpoint: '8807944c093d92366b578ec835104a4fc0c56cab',
  specSha256: '4bde0dd6d46ce13ea3000c6ef65333b665f96fc86268f439b5d45873b7d713ef',
  schemaSha256: '89bb463ecb025cb040df8b159878efd0533585d00c7c7df5c9779cead4f2f10f',
  /** SHA-256 of the sorted `sha256  path` list of packages/cultural-package/src blobs (reference verifier, not vendored). */
  referenceVerifierTreeDigest: 'b24fa642f7f11bb527889069bff8cad4cf913a902caf263bf8a29b08fdee8da6',
} as const

/** Paths relative to `packages/publication/fixtures` of the frozen revision. */
export const PINNED_FIXTURE_HASHES: Readonly<Record<string, string>> = {
  'cultural-package-v1/checksums.sha256': '7da89a31522d34912f85872f64cbebb8dd32c4e30f04c45538ac157f8ba626d1',
  'cultural-package-v1/generations/g1/manifest.json': 'ef73ba731d2ec809d06339cfc4404054fe48594be6ea97e11ebb6f40c882667d',
  'cultural-package-v1/generations/g2/manifest.json': '5a330bc2875c383d61792aa0706cca17d57cab7604a791b50b73ece03f24f207',
  'cultural-package-v1/generations/g3/manifest.json': '8297fa5d4286b15eff995f9a6f0d7ef42f0d2957b586afde98ff9370eea2c533',
  'cultural-package-v1/generations/g4/manifest.json': 'b1e4985840248d0dae76c2d45a634a0cea48b7f5c5b572b5ed0e3736cf2fc855',
  'cultural-package-v1/generations/g5/manifest.json': '2e7bd6b6960a69983cb0e214ebc31aece0e17bbb64dd9b961314c0e58df7f691',
  'cultural-package-v1/trust-root.json': '511ab8e1b50031f81e1b4f61ee080d5963ce15db154ded64c937fc18992cd2e4',
  'cultural-package-v1/trust-root.after-rotation.json': '56fb74b6a9404ee461345b6c540d96080d44aaebd4fccf4f778d044d585dd58b',
  'cultural-package-v1/consumer-sequences.json': 'bae06970ba68f3097d0efc4242b7fb54e657b27cfcb45acc00ef7d7328f7728d',
  'cultural-package-v1-extension-001/checksums.sha256': '7ee0e1cbd67381e300957604a6e04d8e4c5fb84448d461f975bf9e0f3435f391',
  'cultural-package-v1-extension-001/recovery-sequences.json': '82d00e4da378e27620cfa5d47ba9831e4edf08c4479b76e1fbb79f6a0eae8594',
  'cultural-package-v1-extension-001/trust-root.json': '42e483227b840312a63633e65d3d85888d167d085ac3fa07e5ccef0a1259536e',
}
