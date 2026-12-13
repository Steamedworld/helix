/** Stable rejection codes of the contract. Helix matches on the code, never on message text. */
export type ContractCode =
  | 'PACKAGE_TOO_LARGE' | 'FILE_TOO_LARGE' | 'TOO_MANY_FILES' | 'LINE_TOO_LONG' | 'TOO_MANY_RECORDS' | 'PARSE_ERROR' | 'DUPLICATE_KEY'
  | 'DEPTH_EXCEEDED' | 'STRING_TOO_LONG' | 'NON_CANONICAL' | 'FILE_SET_MISMATCH' | 'ARCHIVE_UNSAFE_PATH' | 'ARCHIVE_UNSUPPORTED_ENTRY'
  | 'ARCHIVE_MALFORMED' | 'DUPLICATE_ENTRY' | 'SCHEMA_INVALID' | 'UNSUPPORTED_CONTRACT' | 'UNSUPPORTED_MAJOR_VERSION' | 'UNKNOWN_REQUIRED_FEATURE'
  | 'DUPLICATE_ID' | 'DUPLICATE_RECORD' | 'DANGLING_REFERENCE' | 'ORDERING_VIOLATION' | 'CONTENT_SET_INCONSISTENT' | 'CHECKSUM_MISMATCH'
  | 'SIGNATURE_MISSING' | 'SIGNATURE_INVALID' | 'SIGNATURE_MALFORMED' | 'UNTRUSTED_KEY' | 'KEY_NOT_ACTIVE_FOR_GENERATION' | 'KEY_REVOKED'
  | 'TRUST_ROOT_INVALID' | 'TRUST_ROOT_FINGERPRINT_MISMATCH' | 'PUBLISHER_MISMATCH' | 'PACKAGE_ID_MISMATCH' | 'ROTATION_PROPOSED'
  | 'ROTATION_ENDORSEMENT_INVALID' | 'REPLAY' | 'DOWNGRADE' | 'EQUIVOCATION' | 'CHAIN_MISMATCH' | 'EXPIRED' | 'PUBLISHED_IN_FUTURE'
  | 'PROFILE_NOT_ALLOWED' | 'RIGHTS_CLASS_INVALID' | 'RIGHTS_CLASS_NEVER_EXPORTABLE' | 'RIGHTS_META_INCOMPLETE' | 'PROVENANCE_INCOMPLETE'
  | 'ATTRIBUTION_MISSING' | 'NAMESPACE_NOT_ALLOWED' | 'IDENTITY_BASIS_FORBIDDEN' | 'IDENTIFIER_CONFLICT' | 'FORBIDDEN_KEY' | 'LEDGER_REGRESSION'
  | 'REVOKED_CONTENT_PRESENT' | 'REVOCATION_INCONSISTENT' | 'REINSTATEMENT_INVALID' | 'REDIRECT_CYCLE' | 'REDIRECT_TOO_DEEP' | 'STATE_INVALID'
  | 'ANCHOR_REGRESSION' | 'ROLLBACK_NOT_RETAINED'

export class ContractError extends Error {
  constructor(readonly code: ContractCode, message: string, readonly where?: string) { super(message); this.name = 'ContractError' }
}

export interface Problem { code: ContractCode; message: string; where?: string }
export const problem = (code: ContractCode, message: string, where?: string): Problem => (where === undefined ? { code, message } : { code, message, where })
export const fail = (code: ContractCode, message: string, where?: string): never => { throw new ContractError(code, message, where) }
