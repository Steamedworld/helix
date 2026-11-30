import { useEffect, useState, useRef } from 'react'
import { useAuth } from '../context/AuthContext'
import {
  listNodes,
  createNode,
  deleteNode,
  revokeNodeAccess,
  testNode,
  syncNode,
  forceFullSync,
  checkNodePlayback,
  getFederationTokenStatus,
  generateFederationToken,
  revokeFederationToken,
  createInvite,
  listInvites,
  revokeInvite,
  acceptInvite,
  getNodeAccessSummary,
  updateNodeAccess,
  getSyncDiagnostics,
  updateNodeSettings,
  getAuditEvents,
} from '../api/nodes'
import { getServerConfig } from '../api/config'
import { getHealth } from '../api/health'
import { ConnectedHomeRow, CredentialControls, PendingRevocations, inviteStatusView } from '../components/nodes/TrustedHomeRelationships'
import type { NodeRecord, NodeCapabilities, DirectPlaybackDiagnostic, RemotePlaybackDiagnostic, PlaybackIssueDiagnostic, InviteSummary, AcceptInviteResponse, AccessLibrarySummary, AccessUpdateGrant, SyncResponse, SyncDiagnosticsResponse, SyncDiagnosticsHomeEntry, RefreshSecretHealthEntry, SyncDiagnosticsResponseExtended, PlaybackDiagnosticsResponse, AuditEvent, AuditEventsResponse, AuditSummaryResponse } from '../api/nodes'
import type { ServerConfig } from '../api/config'
import type { HealthResponse } from '../api/health'

// ─── Status chip ──────────────────────────────────────────────────────────────

function StatusChip({ status }: { status: NodeRecord['status'] }) {
  if (status === 'online') {
    return <span className="chip chip-accent">Online</span>
  }
  if (status === 'error') {
    return (
      <span
        className="chip"
        style={{
          background: 'oklch(0.70 0.13 25 / 0.10)',
          borderColor: 'oklch(0.70 0.13 25 / 0.35)',
          color: 'var(--bad)',
        }}
      >
        Error
      </span>
    )
  }
  if (status === 'offline') {
    return (
      <span
        className="chip"
        style={{
          background: 'oklch(0.70 0.13 25 / 0.10)',
          borderColor: 'oklch(0.70 0.13 25 / 0.35)',
          color: 'var(--bad)',
        }}
      >
        Offline
      </span>
    )
  }
  return <span className="chip chip-ghost">Unknown</span>
}

// ─── Timestamp ────────────────────────────────────────────────────────────────

function formatRelativeTime(ts: number): string {
  const diffMs = Date.now() - ts
  const diffSecs = Math.floor(diffMs / 1000)
  if (diffSecs < 60) return 'just now'
  const diffMins = Math.floor(diffSecs / 60)
  if (diffMins < 60) return `${diffMins} ${diffMins === 1 ? 'minute' : 'minutes'} ago`
  const diffHours = Math.floor(diffMins / 60)
  if (diffHours < 24) return `${diffHours} ${diffHours === 1 ? 'hour' : 'hours'} ago`
  const diffDays = Math.floor(diffHours / 24)
  return `${diffDays} ${diffDays === 1 ? 'day' : 'days'} ago`
}

function RelativeTime({ ts }: { ts: number | null }) {
  if (!ts) return <span style={{ color: 'var(--ink-4)' }}>Never</span>
  const d = new Date(ts)
  return (
    <span style={{ color: 'var(--ink-3)' }} title={d.toLocaleString()}>
      {formatRelativeTime(ts)}
    </span>
  )
}

// ─── Direct playback status ───────────────────────────────────────────────────

function DirectPlaybackStatus({ capabilities }: { capabilities: NodeCapabilities | null }) {
  if (!capabilities) {
    return (
      <span className="chip chip-ghost" title="Run Check connection or Sync to fetch capabilities">
        Unknown
      </span>
    )
  }
  if (!capabilities.supportsRemotePlayback) {
    return (
      <span
        className="chip"
        style={{
          background: 'oklch(0.70 0.13 25 / 0.10)',
          borderColor: 'oklch(0.70 0.13 25 / 0.35)',
          color: 'var(--bad)',
        }}
      >
        Not supported
      </span>
    )
  }
  if (!capabilities.baseUrlConfigured) {
    return (
      <span
        className="chip"
        style={{
          background: 'oklch(0.78 0.14 65 / 0.12)',
          borderColor: 'oklch(0.78 0.14 65 / 0.35)',
          color: '#e6a817',
        }}
        title="Home server address is not set or is localhost — direct playback may fail for remote browsers"
      >
        ⚠ Needs address
      </span>
    )
  }
  return <span className="chip chip-accent">Ready</span>
}

// ─── Inline diagnostics panel ─────────────────────────────────────────────────

interface DiagnosticsPanelProps {
  diagnostic: DirectPlaybackDiagnostic
}

function DiagnosticsPanel({ diagnostic }: DiagnosticsPanelProps) {
  if (diagnostic.directPlaybackAvailable && diagnostic.baseUrlConfigured) {
    return (
      <div
        style={{
          fontSize: 12,
          color: 'var(--ok)',
          background: 'oklch(0.78 0.10 152 / 0.07)',
          border: '1px solid oklch(0.78 0.10 152 / 0.25)',
          borderRadius: 'var(--r-1)',
          padding: '6px 10px',
          lineHeight: 1.5,
          display: 'flex',
          alignItems: 'center',
          gap: 6,
        }}
      >
        <span>✓</span>
        <span>
          <strong>Ready.</strong> Direct playback is available and the home server address is
          reachable.
        </span>
      </div>
    )
  }

  if (diagnostic.directPlaybackAvailable && !diagnostic.baseUrlConfigured) {
    return (
      <div
        style={{
          fontSize: 12,
          color: '#e6a817',
          background: 'oklch(0.78 0.14 65 / 0.07)',
          border: '1px solid oklch(0.78 0.14 65 / 0.25)',
          borderRadius: 'var(--r-1)',
          padding: '6px 10px',
          lineHeight: 1.5,
        }}
      >
        <strong>⚠ Warning.</strong>{' '}
        {diagnostic.warning ??
          'Browser reachability cannot be verified by the server. Make sure this home\'s server address is reachable from your browser.'}{' '}
        Set <code>BASE_URL</code> on this home to a LAN, VPN, or HTTPS reverse-proxy URL.
      </div>
    )
  }

  return (
    <div
      style={{
        fontSize: 12,
        color: 'var(--bad)',
        background: 'oklch(0.70 0.13 25 / 0.07)',
        border: '1px solid oklch(0.70 0.13 25 / 0.25)',
        borderRadius: 'var(--r-1)',
        padding: '6px 10px',
        lineHeight: 1.5,
      }}
    >
      <strong>Direct playback not available.</strong>{' '}
      {diagnostic.warning ?? 'This home does not support direct playback.'}
    </div>
  )
}

// ─── Remote playback panel ────────────────────────────────────────────────────

function RemotePlaybackPanel({
  remotePlayback,
  lastPlaybackIssue,
}: {
  remotePlayback: RemotePlaybackDiagnostic
  lastPlaybackIssue?: PlaybackIssueDiagnostic | null
}) {
  const modeLabel: Record<RemotePlaybackDiagnostic['recommendedMode'], string> = {
    proxy: 'Proxy playback: available',
    direct: 'Direct playback: available',
    unavailable: 'Remote playback: unavailable',
  }

  const modeColor =
    remotePlayback.recommendedMode === 'unavailable' ? 'var(--bad)'
    : remotePlayback.recommendedMode === 'proxy' ? 'var(--ok)'
    : 'var(--ink-2)'

  return (
    <div
      style={{
        marginTop: 8,
        fontSize: 12,
        color: 'var(--ink-3)',
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
      }}
    >
      <span style={{ color: modeColor, fontWeight: 500 }}>
        {modeLabel[remotePlayback.recommendedMode]}
      </span>
      {remotePlayback.warnings.map((w, i) => (
        <span key={i} style={{ color: 'var(--ink-4)', fontSize: 11 }}>
          {w}
        </span>
      ))}
      {lastPlaybackIssue && (
        <div
          style={{
            marginTop: 4,
            padding: '5px 9px',
            background: 'oklch(0.70 0.13 25 / 0.07)',
            border: '1px solid oklch(0.70 0.13 25 / 0.20)',
            borderRadius: 'var(--r-1)',
            fontSize: 11,
            color: 'var(--bad)',
            lineHeight: 1.5,
          }}
        >
          Last playback issue: {lastPlaybackIssue.safeMessage}
          <span style={{ color: 'var(--ink-4)', marginLeft: 6 }}>
            ({new Date(lastPlaybackIssue.at).toLocaleString()})
          </span>
        </div>
      )}
    </div>
  )
}

// ─── Progress sync status ─────────────────────────────────────────────────────

interface ProgressSyncStatusProps {
  node: NodeRecord
  onUpdated: (node: NodeRecord) => void
}

function ProgressSyncStatus({ node, onUpdated }: ProgressSyncStatusProps) {
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  async function handleToggle(field: 'progressSyncEnabled' | 'allowProgressPush' | 'allowProgressReceive' | 'allowProgressUserIdentity', value: boolean) {
    setSaving(true)
    setSaveError(null)
    const res = await updateNodeSettings(node.id, { [field]: value })
    setSaving(false)
    if (res.ok) {
      onUpdated({ ...node, progressSyncEnabled: res.data.progressSyncEnabled, allowProgressPush: res.data.allowProgressPush, allowProgressReceive: res.data.allowProgressReceive, allowProgressUserIdentity: res.data.allowProgressUserIdentity })
    } else {
      setSaveError(res.error ?? 'Failed to save setting')
    }
  }

  return (
    <div
      style={{
        marginTop: 4,
        fontSize: 12,
        color: 'var(--ink-3)',
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
      }}
    >
      <div style={{ color: 'var(--ink-4)', fontWeight: 500, marginBottom: 2 }}>Progress sync</div>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
        <input
          type="checkbox"
          checked={node.progressSyncEnabled}
          disabled={saving}
          onChange={(e) => handleToggle('progressSyncEnabled', e.target.checked)}
        />
        <span>
          Progress sync: <strong>{node.progressSyncEnabled ? 'enabled' : 'disabled'}</strong>
        </span>
      </label>
      {node.progressSyncEnabled && (
        <>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginLeft: 16 }}>
            <input
              type="checkbox"
              checked={node.allowProgressPush}
              disabled={saving}
              onChange={(e) => handleToggle('allowProgressPush', e.target.checked)}
            />
            <span>Allow pushing our progress to this Home</span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginLeft: 16 }}>
            <input
              type="checkbox"
              checked={node.allowProgressReceive}
              disabled={saving}
              onChange={(e) => handleToggle('allowProgressReceive', e.target.checked)}
            />
            <span>Allow receiving progress from this Home</span>
          </label>
          {node.allowProgressPush && node.capabilities?.supportsPerUserProgressIdentity && (
            <div style={{ marginLeft: 32, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={node.allowProgressUserIdentity}
                  disabled={saving}
                  onChange={(e) => handleToggle('allowProgressUserIdentity', e.target.checked)}
                />
                <span>Use per-user progress identity</span>
              </label>
              <div style={{ fontSize: 11, color: 'var(--ink-3)', lineHeight: 1.4 }}>
                Per-user progress identity improves multi-user resume behavior.
                Actual user IDs, names, and emails are never sent. Both Homes must opt in.
                Per-user identity affects future progress sync only.
                Secret rotation may reset per-user resume continuity.
              </div>
            </div>
          )}
        </>
      )}
      {saveError && (
        <div style={{ color: 'var(--bad)', fontSize: 11 }}>{saveError}</div>
      )}
    </div>
  )
}

// ─── Secrets health warning ───────────────────────────────────────────────────

// Presentational warning for a signing-key health state. Defaults to the playback
// refresh key messaging; pass `messages` to reuse it for another secret (e.g. the
// viewer identity key). Renders nothing when the key is healthy (explicit_secret).
type SecretHealthMessages = {
  derived_fallback: string
  dev_random: string
  missing: string
}

const PLAYBACK_REFRESH_HEALTH_MESSAGES: SecretHealthMessages = {
  derived_fallback: 'Playback refresh key is using a derived fallback. Set TRUSTED_HOME_PLAYBACK_REFRESH_SECRET for isolation.',
  dev_random: 'Playback refresh key is randomly generated each restart (development mode). Tokens do not survive server restarts.',
  missing: 'No playback refresh signing secret is configured. Production startup will fail.',
}

const VIEWER_IDENTITY_HEALTH_MESSAGES: SecretHealthMessages = {
  derived_fallback: 'Per-user identity key is using a derived fallback. Set TRUSTED_HOME_VIEWER_IDENTITY_SECRET for isolation.',
  dev_random: 'Per-user identity key is a deterministic development key. Set TRUSTED_HOME_VIEWER_IDENTITY_SECRET or MEDIA_TOKEN_SECRET so per-user resume stays stable across restarts.',
  missing: 'No per-user identity signing secret is configured. Production startup will fail if per-user identity is enabled.',
}

// Pure selector: maps a secret-health state to its operator-facing message, or
// null when the key is healthy / state is unknown. Exported for unit testing.
export function pickSecretHealthMessage(
  state: RefreshSecretHealthEntry['state'] | undefined,
  messages: SecretHealthMessages
): string | null {
  switch (state) {
    case 'derived_fallback':
      return messages.derived_fallback
    case 'dev_random':
      return messages.dev_random
    case 'missing':
      return messages.missing
    default:
      // explicit_secret (healthy) or unknown → no warning
      return null
  }
}

export const SECRET_HEALTH_MESSAGES = {
  playbackRefresh: PLAYBACK_REFRESH_HEALTH_MESSAGES,
  viewerIdentity: VIEWER_IDENTITY_HEALTH_MESSAGES,
}

function SecretsHealthWarning({
  health,
  messages = PLAYBACK_REFRESH_HEALTH_MESSAGES,
}: {
  health: RefreshSecretHealthEntry | undefined
  messages?: SecretHealthMessages
}) {
  if (!health) return null

  const message = pickSecretHealthMessage(health.state, messages)

  if (!message) return null

  return (
    <div
      style={{
        fontSize: 11,
        color: '#e6a817',
        background: 'oklch(0.78 0.14 65 / 0.07)',
        border: '1px solid oklch(0.78 0.14 65 / 0.25)',
        borderRadius: 'var(--r-1)',
        padding: '5px 9px',
        lineHeight: 1.5,
        marginTop: 4,
      }}
    >
      <strong>⚠ Key health:</strong> {message}
    </div>
  )
}

// ─── Admin banner ─────────────────────────────────────────────────────────────

interface AdminBannerProps {
  hasRemoteNodes: boolean
  serverConfig: ServerConfig | null
  dismissed: boolean
  onDismiss: () => void
}

function AdminBanner({ hasRemoteNodes, serverConfig, dismissed, onDismiss }: AdminBannerProps) {
  if (dismissed) return null
  if (!hasRemoteNodes) return null
  if (!serverConfig) return null
  if (serverConfig.baseUrlConfigured && !serverConfig.baseUrlIsLoopback) return null

  return (
    <div
      role="alert"
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 12,
        padding: '12px 16px',
        background: 'oklch(0.78 0.14 65 / 0.09)',
        border: '1px solid oklch(0.78 0.14 65 / 0.30)',
        borderRadius: 'var(--r-2)',
        fontSize: 13,
        color: '#e6a817',
        lineHeight: 1.55,
      }}
    >
      <span style={{ fontSize: 16, flexShrink: 0, marginTop: 1 }}>⚠</span>
      <div style={{ flex: 1 }}>
        <strong style={{ color: '#f0b429' }}>
          Trusted-home playback may fail because this home's server address is not set to a
          browser-reachable URL.
        </strong>{' '}
        Set <code>BASE_URL</code> to a LAN, VPN, or HTTPS reverse-proxy URL.{' '}
        <a
          href="/settings"
          style={{ color: 'var(--accent)', textDecoration: 'underline', cursor: 'pointer' }}
        >
          Go to Settings → Server address
        </a>
      </div>
      <button
        onClick={onDismiss}
        className="btn btn-icon btn-sm btn-ghost"
        title="Dismiss"
        style={{ color: '#e6a817', flexShrink: 0 }}
      >
        ×
      </button>
    </div>
  )
}

// ─── Sync diagnostics panel ───────────────────────────────────────────────────

function formatRelativeDateIso(iso: string | null): string {
  if (!iso) return 'never'
  const diffMs = Date.now() - new Date(iso).getTime()
  const diffSecs = Math.floor(diffMs / 1000)
  if (diffSecs < 60) return 'just now'
  const diffMins = Math.floor(diffSecs / 60)
  if (diffMins < 60) return `${diffMins} ${diffMins === 1 ? 'minute' : 'minutes'} ago`
  const diffHours = Math.floor(diffMins / 60)
  if (diffHours < 24) return `${diffHours} ${diffHours === 1 ? 'hour' : 'hours'} ago`
  const diffDays = Math.floor(diffHours / 24)
  return `${diffDays} ${diffDays === 1 ? 'day' : 'days'} ago`
}

function nextSyncLabel(entry: SyncDiagnosticsHomeEntry): string {
  if (entry.nextSyncModeEstimate === 'incremental') return 'Incremental'
  if (entry.nextSyncReason === 'tombstone_retention_exceeded') return 'Full sync ⚠ (window exceeded)'
  if (entry.nextSyncReason === 'no_last_sync') return 'Full sync (first sync)'
  return 'Full sync'
}

function lastResultSummary(entry: SyncDiagnosticsHomeEntry): string {
  if (!entry.lastSyncMode) return 'No sync yet'
  const c = entry.lastSyncCounts
  const parts: string[] = []
  if (c.itemsSynced > 0) parts.push(`${c.itemsSynced} items`)
  if (c.versionsSynced > 0) parts.push(`${c.versionsSynced} versions`)
  if (c.filesSynced > 0) parts.push(`${c.filesSynced} files`)
  const removed = c.librariesRemoved + c.itemsRemoved + c.versionsRemoved + c.filesRemoved
  if (removed > 0) parts.push(`${removed} removed`)
  if (parts.length === 0) {
    if (entry.lastSyncMode === 'full') return 'Last sync used full sync'
    return 'No changes'
  }
  return parts.join(', ')
}

interface SyncDiagnosticsPanelProps {
  diagnostics: SyncDiagnosticsResponse
}

function syncHealthLabel(health: SyncDiagnosticsHomeEntry['syncHealth']): string {
  switch (health) {
    case 'healthy': return 'Healthy'
    case 'failing': return 'Failing ⚠'
    case 'stale': return 'Stale ⚠'
    case 'never_synced': return 'Never synced'
    case 'unknown': return 'Unknown'
  }
}

function syncHealthColor(health: SyncDiagnosticsHomeEntry['syncHealth']): string {
  switch (health) {
    case 'healthy': return 'var(--ok)'
    case 'failing': return 'var(--bad)'
    case 'stale': return '#e6a817'
    case 'never_synced': return 'var(--ink-4)'
    case 'unknown': return 'var(--ink-4)'
  }
}

function SyncDiagnosticsPanel({ diagnostics }: SyncDiagnosticsPanelProps) {
  const { tombstoneStats, trustedHomeSync } = diagnostics
  const safeCount = trustedHomeSync.filter((h) => h.incrementalSafeNow).length
  const fullCount = trustedHomeSync.length - safeCount
  const failingCount = trustedHomeSync.filter((h) => h.hasActiveSyncError).length

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Tombstone stats */}
      <div
        style={{
          background: 'var(--bg-2)',
          borderRadius: 'var(--r-1)',
          padding: '10px 12px',
          fontSize: 12,
          color: 'var(--ink-3)',
          lineHeight: 1.6,
        }}
      >
        <div>
          Deletion history retained for <strong>{tombstoneStats.tombstoneRetentionDays} days</strong>.
        </div>
        <div>
          <strong>{tombstoneStats.total}</strong> tombstones total.
          {tombstoneStats.ageBuckets.olderThanRetention > 0 && (
            <span style={{ color: '#e6a817', marginLeft: 6 }}>
              ({tombstoneStats.ageBuckets.olderThanRetention} past prune cutoff — will be removed next prune run)
            </span>
          )}
        </div>
        {tombstoneStats.oldestDeletedAt && (
          <div>
            Oldest: <strong>{formatRelativeDateIso(tombstoneStats.oldestDeletedAt)}</strong>.
          </div>
        )}
      </div>

      {/* Summary line */}
      {trustedHomeSync.length > 0 && (
        <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>
          {failingCount > 0 && (
            <span style={{ color: 'var(--bad)', marginRight: 8 }}>
              {failingCount} {failingCount === 1 ? 'home' : 'homes'} failing sync.
            </span>
          )}
          {safeCount > 0 && (
            <span style={{ color: 'var(--ok)' }}>
              {safeCount} {safeCount === 1 ? 'home' : 'homes'} safe for incremental sync.
            </span>
          )}
          {fullCount > 0 && (
            <span style={{ color: fullCount > 0 && safeCount > 0 ? '#e6a817' : 'var(--ink-3)', marginLeft: safeCount > 0 ? 8 : 0 }}>
              {fullCount} {fullCount === 1 ? 'home' : 'homes'} will use full sync next time.
            </span>
          )}
        </div>
      )}

      {/* Per-home table */}
      {trustedHomeSync.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr style={{ color: 'var(--ink-4)', textAlign: 'left', borderBottom: '1px solid var(--border)' }}>
                <th style={{ paddingBottom: 6, fontWeight: 500 }}>Home</th>
                <th style={{ paddingBottom: 6, fontWeight: 500 }}>Last sync</th>
                <th style={{ paddingBottom: 6, fontWeight: 500 }}>Next sync</th>
                <th style={{ paddingBottom: 6, fontWeight: 500 }}>Last result</th>
              </tr>
            </thead>
            <tbody>
              {trustedHomeSync.map((entry) => (
                <>
                  <tr key={entry.nodeId} style={{ borderBottom: entry.hasActiveSyncError ? 'none' : '1px solid var(--border)' }}>
                    <td style={{ padding: '6px 0', paddingRight: 16 }}>
                      <div style={{ color: 'var(--ink-1)' }}>{entry.name}</div>
                      <div style={{ color: syncHealthColor(entry.syncHealth), fontSize: 11, marginTop: 2 }}>
                        {syncHealthLabel(entry.syncHealth)}
                      </div>
                    </td>
                    <td style={{ padding: '6px 0', color: 'var(--ink-3)', paddingRight: 16 }}>
                      <div>
                        {entry.lastSuccessfulSyncAt
                          ? formatRelativeDateIso(entry.lastSuccessfulSyncAt)
                          : <span style={{ color: 'var(--ink-4)' }}>—</span>}
                      </div>
                      <div style={{ color: 'var(--ink-4)', fontSize: 11, marginTop: 1 }}>
                        {entry.lastSyncAttemptAt
                          ? <>Last attempt: {formatRelativeDateIso(entry.lastSyncAttemptAt)}</>
                          : 'No attempt yet'}
                      </div>
                    </td>
                    <td style={{ padding: '6px 0', paddingRight: 16 }}>
                      <span style={{ color: entry.nextSyncModeEstimate === 'full' ? '#e6a817' : 'var(--ok)' }}>
                        {nextSyncLabel(entry)}
                      </span>
                    </td>
                    <td style={{ padding: '6px 0', color: 'var(--ink-3)' }}>
                      {lastResultSummary(entry)}
                    </td>
                  </tr>
                  {entry.hasActiveSyncError && (
                    <tr key={`${entry.nodeId}-error`} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td colSpan={4} style={{ paddingBottom: 8, paddingTop: 0 }}>
                        <div
                          style={{
                            fontSize: 11,
                            color: 'var(--bad)',
                            background: 'oklch(0.70 0.13 25 / 0.07)',
                            border: '1px solid oklch(0.70 0.13 25 / 0.25)',
                            borderRadius: 'var(--r-1)',
                            padding: '5px 9px',
                            lineHeight: 1.5,
                          }}
                        >
                          Background sync may be failing — last error: {entry.lastSyncErrorMessage ?? 'Sync failed.'}
                        </div>
                      </td>
                    </tr>
                  )}
                </>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {trustedHomeSync.length === 0 && (
        <div style={{ fontSize: 12, color: 'var(--ink-4)' }}>
          No trusted homes connected.
        </div>
      )}
    </div>
  )
}

// ─── Playback health panel ────────────────────────────────────────────────────

function PlaybackHealthPanel({ playbackDiagnostics }: { playbackDiagnostics: PlaybackDiagnosticsResponse }) {
  const { proxyEnabled, recentProxyFailures, refreshTokenHealth, homesWithPlaybackIssue, homesWithProxyAvailable } = playbackDiagnostics

  const refreshStateLabel: Record<string, string> = {
    explicit_secret: 'Explicit key (secure)',
    derived_fallback: 'Derived fallback ⚠',
    dev_random: 'Random per-restart ⚠',
    missing: 'Not configured ✗',
  }

  const totalFailures = Object.values(recentProxyFailures).reduce((a, b) => a + b, 0)

  return (
    <div
      style={{
        marginTop: 10,
        background: 'var(--bg-2)',
        borderRadius: 'var(--r-1)',
        padding: '10px 12px',
        fontSize: 12,
        color: 'var(--ink-3)',
        lineHeight: 1.6,
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
      }}
    >
      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>
        Playback health
      </div>
      <div>
        Remote playback proxy:{' '}
        <span style={{ color: proxyEnabled ? 'var(--ok)' : 'var(--bad)', fontWeight: 500 }}>
          {proxyEnabled ? 'enabled' : 'disabled'}
        </span>
        {!proxyEnabled && (
          <span style={{ color: 'var(--ink-4)', marginLeft: 6, fontSize: 11 }}>
            (set TRUSTED_HOME_PLAYBACK_PROXY_ENABLED=true to enable)
          </span>
        )}
      </div>
      <div>
        Homes with active playback issue:{' '}
        <span style={{ color: homesWithPlaybackIssue > 0 ? 'var(--bad)' : 'var(--ok)', fontWeight: 500 }}>
          {homesWithPlaybackIssue}
        </span>
        <span style={{ color: 'var(--ink-4)', marginLeft: 4 }}>of {homesWithProxyAvailable} with proxy available</span>
      </div>
      <div>
        Refresh token:{' '}
        <span
          style={{
            fontWeight: 500,
            color: refreshTokenHealth.state === 'explicit_secret' ? 'var(--ok)'
              : refreshTokenHealth.state === 'missing' ? 'var(--bad)'
              : '#e6a817',
          }}
        >
          {refreshStateLabel[refreshTokenHealth.state] ?? refreshTokenHealth.state}
        </span>
      </div>
      {(refreshTokenHealth.state === 'derived_fallback' || refreshTokenHealth.state === 'dev_random') && (
        <div
          style={{
            fontSize: 11,
            color: '#e6a817',
            background: 'oklch(0.78 0.14 65 / 0.07)',
            border: '1px solid oklch(0.78 0.14 65 / 0.25)',
            borderRadius: 'var(--r-1)',
            padding: '4px 8px',
            marginTop: 2,
          }}
        >
          {refreshTokenHealth.state === 'derived_fallback'
            ? 'Set TRUSTED_HOME_PLAYBACK_REFRESH_SECRET for explicit key isolation.'
            : 'Random per-process key in use (development only). Tokens do not survive server restarts.'}
        </div>
      )}
      {totalFailures > 0 && (
        <div style={{ marginTop: 2 }}>
          <div style={{ color: 'var(--ink-4)', fontSize: 11, marginBottom: 2 }}>Proxy failure codes (active issues):</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {Object.entries(recentProxyFailures)
              .filter(([, count]) => count > 0)
              .map(([code, count]) => (
                <span
                  key={code}
                  style={{
                    fontSize: 11,
                    padding: '1px 7px',
                    background: 'oklch(0.70 0.13 25 / 0.07)',
                    border: '1px solid oklch(0.70 0.13 25 / 0.20)',
                    borderRadius: 10,
                    color: 'var(--bad)',
                  }}
                >
                  {code}: {count}
                </span>
              ))}
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Create Invite panel ──────────────────────────────────────────────────────

interface CreateInvitePanelProps {
  onDone: () => void
  serverConfig: ServerConfig | null
}

function CreateInvitePanel({ onDone, serverConfig }: CreateInvitePanelProps) {
  const [label, setLabel] = useState('')
  const [expiryDays, setExpiryDays] = useState<string>('30')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<{ compact: string; warning: string; baseUrlWarning?: string } | null>(null)
  const [copied, setCopied] = useState(false)

  const baseUrlOk = serverConfig?.baseUrlConfigured && !serverConfig?.baseUrlIsLoopback

  async function handleGenerate() {
    setBusy(true)
    setError(null)
    const body: { label?: string; expires_in_days?: number } = {}
    if (label.trim()) body.label = label.trim()
    if (expiryDays && expiryDays !== 'none') body.expires_in_days = Number(expiryDays)

    const res = await createInvite(body)
    setBusy(false)
    if (res.ok) {
      setResult({
        compact: res.data.compact,
        warning: res.data.invite.warning,
        baseUrlWarning: res.data.base_url_warning,
      })
    } else {
      setError(res.error ?? 'Failed to create invite.')
    }
  }

  async function handleCopy() {
    if (!result) return
    try {
      await navigator.clipboard.writeText(result.compact)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setError('Could not copy to clipboard — select and copy manually.')
    }
  }

  if (result) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {result.baseUrlWarning && (
          <div
            style={{
              fontSize: 12,
              color: '#e6a817',
              background: 'oklch(0.78 0.14 65 / 0.07)',
              border: '1px solid oklch(0.78 0.14 65 / 0.25)',
              borderRadius: 'var(--r-1)',
              padding: '8px 12px',
              lineHeight: 1.5,
            }}
          >
            <strong>⚠ Server address not configured.</strong> {result.baseUrlWarning}
          </div>
        )}

        <div
          style={{
            background: 'var(--bg-2)',
            borderRadius: 'var(--r-1)',
            padding: '10px 12px',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 500 }}>
            Invite string — copy this and send to the other home's admin
          </div>
          <code
            style={{
              fontSize: 11,
              fontFamily: 'var(--font-mono)',
              color: 'var(--accent)',
              wordBreak: 'break-all',
              userSelect: 'all',
              lineHeight: 1.5,
            }}
          >
            {result.compact}
          </code>
        </div>

        <div
          style={{
            fontSize: 12,
            color: 'var(--bad)',
            background: 'oklch(0.70 0.13 25 / 0.06)',
            border: '1px solid oklch(0.70 0.13 25 / 0.20)',
            borderRadius: 'var(--r-1)',
            padding: '8px 12px',
            lineHeight: 1.5,
          }}
        >
          <strong>Security:</strong> This invite can only be used once. Share it only with the admin of a trusted Helix home. Treat it like a password — revoke it immediately if exposed.
        </div>

        <div style={{ fontSize: 12, color: 'var(--ink-3)', lineHeight: 1.5 }}>
          After the other admin connects using this invite, go to <strong>Library settings</strong> to choose
          which libraries users can access from that home.
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-primary btn-sm" onClick={handleCopy}>
            {copied ? 'Copied!' : 'Copy invite string'}
          </button>
          <button className="btn btn-ghost btn-sm" onClick={onDone}>
            Done
          </button>
        </div>
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {!baseUrlOk && serverConfig && (
        <div
          style={{
            fontSize: 12,
            color: '#e6a817',
            background: 'oklch(0.78 0.14 65 / 0.07)',
            border: '1px solid oklch(0.78 0.14 65 / 0.25)',
            borderRadius: 'var(--r-1)',
            padding: '8px 12px',
            lineHeight: 1.5,
          }}
        >
          <strong>⚠ Server address not configured.</strong> Set <code>BASE_URL</code> to a LAN, VPN, or HTTPS
          reverse-proxy URL so the other home can reach this server.{' '}
          <a href="/settings" style={{ color: 'var(--accent)', textDecoration: 'underline' }}>
            Settings → Server address
          </a>
        </div>
      )}

      <div style={{ fontSize: 13, color: 'var(--ink-3)', lineHeight: 1.5 }}>
        Accepting this invite gives the other home its own connection to your catalog. You can end that connection at any time under Connected Homes; library access on its side still depends on grants its admin gives its users.
        Normal users do not get access automatically — you choose which libraries they can see in Library settings.
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div>
          <label className="field-label" htmlFor="Nodes-field-1">Label (optional)</label>
          <input id="Nodes-field-1"
            type="text"
            className="input"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="e.g. For living-room Helix"
          />
        </div>
        <div>
          <label className="field-label" htmlFor="Nodes-field-2">Expiry</label>
          <select id="Nodes-field-2"
            className="input"
            value={expiryDays}
            onChange={(e) => setExpiryDays(e.target.value)}
            style={{ width: 'auto' }}
          >
            <option value="7">7 days</option>
            <option value="30">30 days</option>
            <option value="90">90 days</option>
            <option value="none">No expiry</option>
          </select>
          <div style={{ fontSize: 11, color: 'var(--ink-4)', marginTop: 4 }}>
            {expiryDays === 'none'
              ? 'This invite has no expiry — revoke it manually when no longer needed.'
              : `This invite expires in ${expiryDays} days.`}
          </div>
        </div>
      </div>

      <div
        style={{
          fontSize: 12,
          color: 'var(--bad)',
          background: 'oklch(0.70 0.13 25 / 0.06)',
          border: '1px solid oklch(0.70 0.13 25 / 0.20)',
          borderRadius: 'var(--r-1)',
          padding: '8px 12px',
          lineHeight: 1.5,
        }}
      >
        <strong>One-time use.</strong> This invite can only be used once. Share it only with the admin of a trusted Helix home.
      </div>

      {error && <div style={{ fontSize: 13, color: 'var(--bad)' }}>{error}</div>}

      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn btn-primary btn-sm" onClick={handleGenerate} disabled={busy}>
          {busy ? 'Generating…' : 'Generate invite'}
        </button>
        <button className="btn btn-ghost btn-sm" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  )
}

// ─── Accept Invite panel ──────────────────────────────────────────────────────

interface AcceptInvitePanelProps {
  onConnected: () => void
  onCancel: () => void
  onSetupAccess?: (nodeId: string) => void
}

function AcceptInvitePanel({ onConnected, onCancel, onSetupAccess }: AcceptInvitePanelProps) {
  const [inviteText, setInviteText] = useState('')
  const [preview, setPreview] = useState<{
    home_name: string
    server_address: string
    expires_at: string | null
    label: string | null
  } | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [syncNow, setSyncNow] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<{
    name: string
    nodeId: string
    message: string
    alreadyConnected?: boolean
    syncResult?: AcceptInviteResponse['sync_result']
    syncWarning?: string
    connectWarning?: string
  } | null>(null)

  function tryPreview(text: string) {
    const trimmed = text.trim()
    if (!trimmed) {
      setPreview(null)
      setPreviewError(null)
      return
    }
    try {
      let parsed: Record<string, unknown>
      if (trimmed.startsWith('{')) {
        parsed = JSON.parse(trimmed)
      } else {
        const padded =
          trimmed.replace(/-/g, '+').replace(/_/g, '/') +
          '='.repeat((4 - (trimmed.length % 4)) % 4)
        parsed = JSON.parse(atob(padded))
      }
      if (!parsed.server_address || !parsed.token) {
        setPreview(null)
        setPreviewError('Invite is missing required fields.')
        return
      }
      setPreview({
        home_name: String(parsed.home_name ?? 'Unknown'),
        server_address: String(parsed.server_address ?? ''),
        expires_at: parsed.expires_at ? String(parsed.expires_at) : null,
        label: parsed.label ? String(parsed.label) : null,
      })
      setPreviewError(null)
    } catch {
      setPreview(null)
      setPreviewError('Could not parse invite — make sure you pasted the full string.')
    }
  }

  function handleChange(text: string) {
    setInviteText(text)
    setError(null)
    setResult(null)
    tryPreview(text)
  }

  async function handleConnect() {
    if (!inviteText.trim()) return
    setBusy(true)
    setError(null)
    const res = await acceptInvite(inviteText.trim(), syncNow)
    setBusy(false)
    if (res.ok) {
      setResult({
        name: res.data.node_name ?? 'Remote Home',
        nodeId: res.data.node_id,
        message: res.data.message ?? 'Connected.',
        alreadyConnected: res.data.already_connected,
        syncResult: res.data.sync_result,
        syncWarning: res.data.sync_warning,
        connectWarning: res.data.connect_warning,
      })
      onConnected()
    } else {
      setError(res.error ?? 'Failed to connect.')
    }
  }

  if (result) {
    const hasSyncedItems = result.syncResult && result.syncResult.items_synced > 0
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div
          style={{
            fontSize: 13,
            color: result.alreadyConnected ? '#e6a817' : 'var(--ok)',
            background: result.alreadyConnected
              ? 'oklch(0.78 0.14 65 / 0.07)'
              : 'oklch(0.78 0.10 152 / 0.07)',
            border: `1px solid ${result.alreadyConnected ? 'oklch(0.78 0.14 65 / 0.25)' : 'oklch(0.78 0.10 152 / 0.25)'}`,
            borderRadius: 'var(--r-1)',
            padding: '10px 12px',
            lineHeight: 1.5,
          }}
        >
          <strong>{result.alreadyConnected ? 'Already connected.' : `Connected to ${result.name}.`}</strong>
          {result.syncResult && !result.alreadyConnected && (
            <>
              <br />
              {hasSyncedItems
                ? `Synced ${result.syncResult.items_synced} ${result.syncResult.items_synced === 1 ? 'item' : 'items'} from remote catalog.`
                : 'No items synced from remote catalog.'}
            </>
          )}
        </div>

        {result.syncWarning && (
          <div style={{ fontSize: 12, color: '#e6a817' }}>
            Sync warning: {result.syncWarning}
          </div>
        )}

        {result.connectWarning && (
          <div style={{ fontSize: 12, color: '#e6a817' }}>
            {result.connectWarning}
          </div>
        )}

        {!result.alreadyConnected && (
          <>
            {(!syncNow || !hasSyncedItems) && (
              <div style={{ fontSize: 12, color: 'var(--ink-3)', lineHeight: 1.5 }}>
                Sync this home's catalog before assigning library access.
              </div>
            )}
            {onSetupAccess && (
              <button
                className="btn btn-primary btn-sm"
                style={{ alignSelf: 'flex-start' }}
                onClick={() => onSetupAccess(result.nodeId)}
              >
                Set up access
              </button>
            )}
          </>
        )}

        <button className="btn btn-ghost btn-sm" onClick={onCancel}>
          Close
        </button>
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ fontSize: 13, color: 'var(--ink-3)', lineHeight: 1.5 }}>
        Paste the invite string you received from the other home's admin.
      </div>

      <textarea
        className="input"
        rows={4}
        style={{ fontFamily: 'var(--font-mono)', fontSize: 12, resize: 'vertical' }}
        value={inviteText}
        onChange={(e) => handleChange(e.target.value)}
        placeholder="Paste invite string here…"
      />

      {previewError && (
        <div style={{ fontSize: 12, color: 'var(--bad)' }}>{previewError}</div>
      )}

      {preview && (
        <div
          style={{
            fontSize: 12,
            background: 'var(--bg-2)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--r-1)',
            padding: '8px 12px',
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
          }}
        >
          <div style={{ fontWeight: 600, color: 'var(--ink-1)' }}>Preview</div>
          <div><span style={{ color: 'var(--ink-4)' }}>Home name:</span> {preview.home_name}</div>
          <div><span style={{ color: 'var(--ink-4)' }}>Server address:</span> {preview.server_address}</div>
          {preview.label && <div><span style={{ color: 'var(--ink-4)' }}>Label:</span> {preview.label}</div>}
          {preview.expires_at && (
            <div>
              <span style={{ color: 'var(--ink-4)' }}>Expires:</span>{' '}
              {new Date(preview.expires_at).toLocaleString()}
            </div>
          )}
        </div>
      )}

      {/* Sync on connect checkbox */}
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--ink-2)', cursor: 'pointer' }}>
        <input
          type="checkbox"
          checked={syncNow}
          onChange={(e) => setSyncNow(e.target.checked)}
        />
        Sync catalog after connecting
      </label>

      {error && <div style={{ fontSize: 13, color: 'var(--bad)' }}>{error}</div>}

      <div style={{ display: 'flex', gap: 8 }}>
        <button
          className="btn btn-primary btn-sm"
          onClick={handleConnect}
          disabled={busy || !inviteText.trim() || !!previewError}
        >
          {busy ? 'Connecting…' : 'Connect'}
        </button>
        <button className="btn btn-ghost btn-sm" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  )
}

// ─── Invite list ──────────────────────────────────────────────────────────────

interface InviteListProps {
  refreshKey: number
}

function InviteList({ refreshKey }: InviteListProps) {
  const [invites, setInvites] = useState<InviteSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [revoking, setRevoking] = useState<string | null>(null)

  useEffect(() => {
    setLoading(true)
    listInvites().then((res) => {
      if (res.ok) setInvites(res.data)
      setLoading(false)
    })
  }, [refreshKey])

  async function handleRevoke(id: string, label: string | null) {
    if (!confirm(`Revoke invite "${label ?? id}"? The invite string will stop working. Homes that already accepted it stay connected.`)) return
    setRevoking(id)
    const res = await revokeInvite(id)
    setRevoking(null)
    if (res.ok && res.data.revoked) {
      setInvites((prev) =>
        prev.map((inv) =>
          inv.id === id ? { ...inv, revoked_at: Date.now(), status: 'revoked' } : inv
        )
      )
    }
  }

  if (loading) return <div style={{ fontSize: 13, color: 'var(--ink-4)' }}>Loading…</div>
  if (invites.length === 0) {
    return (
      <div style={{ fontSize: 12, color: 'var(--ink-4)', padding: '8px 0' }}>
        No invites created yet.
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {invites.map((inv) => {
        const view = inviteStatusView(inv)
        return (
          <div
            key={inv.id}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '8px 10px',
              background: 'var(--bg-2)',
              borderRadius: 'var(--r-1)',
              fontSize: 12,
            }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 500, color: 'var(--ink-1)', marginBottom: 2 }}>
                {inv.label ?? <span style={{ color: 'var(--ink-4)' }}>(no label)</span>}
              </div>
              <div style={{ color: 'var(--ink-4)', display: 'flex', flexWrap: 'wrap', gap: '0 12px' }}>
                <span>Created: {new Date(inv.created_at).toLocaleDateString()}</span>
                {inv.expires_at && (
                  <span>Expires: {new Date(inv.expires_at).toLocaleDateString()}</span>
                )}
                {inv.used_at && (
                  <span style={{ color: 'var(--ok)' }}>Accepted: {new Date(inv.used_at).toLocaleDateString()}</span>
                )}
              </div>
              <div style={{ color: 'var(--ink-4)', marginTop: 2 }}>{view.hint}</div>
            </div>
            <div style={{ flexShrink: 0 }}>
              <span className="chip chip-accent" style={view.tone === 'bad' ? { color: 'var(--bad)', borderColor: 'var(--bad)' } : undefined}>{view.label}</span>
            </div>
            {inv.status === 'pending' && (
              <button
                className="btn btn-ghost btn-sm"
                style={{ color: 'var(--bad)', flexShrink: 0 }}
                onClick={() => handleRevoke(inv.id, inv.label)}
                disabled={revoking === inv.id}
              >
                {revoking === inv.id ? '…' : 'Revoke'}
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ─── Trusted Home Activity panel ─────────────────────────────────────────────

const AUDIT_ACTION_LABELS: Record<string, string> = {
  trusted_home_settings_changed: 'Settings changed',
  progress_push_enqueued: 'Push enqueued',
  progress_push_synced: 'Push synced',
  progress_push_abandoned: 'Push abandoned',
  progress_push_failed: 'Push failed',
  remote_progress_read_denied: 'Read denied',
  remote_progress_received: 'Progress received',
  playback_proxy_attempt: 'Proxy attempt',
  invite_created: 'Invite created',
  invite_redeemed: 'Invite accepted',
  invite_redemption_denied: 'Invite refused',
  invite_revoked: 'Invite revoked',
  relationship_established: 'Connection established',
  relationship_revoked: 'Connection revoked',
  relationship_credential_rotated: 'Connection credential renewed',
}

const AUDIT_RESULT_COLORS: Record<string, string> = {
  success: 'var(--accent)',
  denied: 'var(--bad)',
  skipped: 'var(--ink-3)',
  error: 'var(--bad)',
}

function AuditResultChip({ result }: { result: string }) {
  return (
    <span style={{ color: AUDIT_RESULT_COLORS[result] ?? 'var(--ink-3)', fontWeight: 600, fontSize: 11 }}>
      {result}
    </span>
  )
}

function formatAuditTime(iso: string): string {
  try {
    const d = new Date(iso)
    const diffMs = Date.now() - d.getTime()
    const diffSecs = Math.floor(diffMs / 1000)
    if (diffSecs < 60) return 'just now'
    const diffMins = Math.floor(diffSecs / 60)
    if (diffMins < 60) return `${diffMins}m ago`
    const diffHours = Math.floor(diffMins / 60)
    if (diffHours < 24) return `${diffHours}h ago`
    return d.toLocaleDateString()
  } catch {
    return iso
  }
}

interface TrustedHomeActivityProps {
  nodes: NodeRecord[]
}

function TrustedHomeActivity({ nodes }: TrustedHomeActivityProps) {
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<AuditEventsResponse | null>(null)
  const [auditSummary, setAuditSummary] = useState<AuditSummaryResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [offset, setOffset] = useState(0)
  const PAGE = 20

  const nodeMap = new Map(nodes.map((n) => [n.id, n.name]))

  function loadPage(off: number) {
    setLoading(true)
    setError(null)
    Promise.all([
      getAuditEvents({ limit: PAGE, offset: off }),
      off === 0 ? getSyncDiagnostics() : Promise.resolve(null),
    ])
      .then(([evRes, diagRes]) => {
        if (evRes.ok) setData(evRes.data)
        else setError('Failed to load activity')
        if (diagRes && 'ok' in diagRes && diagRes.ok && diagRes.data.auditSummary) {
          setAuditSummary(diagRes.data.auditSummary)
        }
      })
      .catch(() => setError('Failed to load activity'))
      .finally(() => setLoading(false))
  }

  function handleToggle() {
    if (!open && !data) loadPage(0)
    setOpen((o) => !o)
  }

  function handlePrev() {
    const newOff = Math.max(0, offset - PAGE)
    setOffset(newOff)
    loadPage(newOff)
  }

  function handleNext() {
    const newOff = offset + PAGE
    setOffset(newOff)
    loadPage(newOff)
  }

  const total = data?.total ?? 0
  const canPrev = offset > 0
  const canNext = offset + PAGE < total

  return (
    <div
      className="surface"
      style={{ marginTop: 12, padding: '12px 16px', background: 'var(--bg-3)' }}
    >
      <button
        onClick={handleToggle}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          background: 'none',
          border: 'none',
          cursor: 'pointer',
          color: 'var(--ink-2)',
          fontSize: 12,
          fontWeight: 600,
          padding: 0,
          width: '100%',
          textAlign: 'left',
        }}
      >
        <span style={{ fontSize: 10 }}>{open ? '▼' : '▶'}</span>
        Trusted Home Activity
        {total > 0 && (
          <span style={{ marginLeft: 6, color: 'var(--ink-4)', fontWeight: 400 }}>
            {total} events
          </span>
        )}
      </button>

      {open && (
        <div style={{ marginTop: 12 }}>
          {auditSummary && (
            <div style={{ display: 'flex', gap: 16, marginBottom: 10, fontSize: 11, color: 'var(--ink-4)', flexWrap: 'wrap' }}>
              <span>Retention: <strong style={{ color: 'var(--ink-2)' }}>{auditSummary.retentionDays}d</strong></span>
              <span>Prune cutoff: <strong style={{ color: 'var(--ink-2)' }}>{new Date(auditSummary.pruneCutoff).toLocaleDateString()}</strong></span>
              {auditSummary.oldAuditEventsCount > 0 && (
                <span style={{ color: 'var(--warn, #b8860b)' }}>
                  {auditSummary.oldAuditEventsCount} events past cutoff (will be pruned)
                </span>
              )}
              <span>
                Last cleanup:{' '}
                <strong style={{ color: auditSummary.lastPruneStatus === 'failed' ? 'var(--bad)' : 'var(--ink-2)' }}>
                  {auditSummary.lastPruneStatus === 'ok'
                    ? auditSummary.lastPruneAt
                      ? new Date(auditSummary.lastPruneAt).toLocaleString()
                      : 'OK'
                    : auditSummary.lastPruneStatus === 'failed'
                    ? 'Failed'
                    : 'Not run yet'}
                </strong>
                {auditSummary.lastPruneStatus === 'ok' && auditSummary.lastPruneDeletedCount !== null && auditSummary.lastPruneDeletedCount > 0 && (
                  <span style={{ color: 'var(--ink-4)', marginLeft: 4 }}>({auditSummary.lastPruneDeletedCount} deleted)</span>
                )}
              </span>
            </div>
          )}
          {loading && <div style={{ fontSize: 12, color: 'var(--ink-4)' }}>Loading…</div>}
          {error && <div style={{ fontSize: 12, color: 'var(--bad)' }}>{error}</div>}
          {!loading && !error && data && (
            <>
              {data.events.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--ink-4)' }}>No audit events yet.</div>
              ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                  <thead>
                    <tr style={{ color: 'var(--ink-3)', textAlign: 'left' }}>
                      <th style={{ padding: '4px 8px 4px 0', fontWeight: 600 }}>Time</th>
                      <th style={{ padding: '4px 8px', fontWeight: 600 }}>Action</th>
                      <th style={{ padding: '4px 8px', fontWeight: 600 }}>Result</th>
                      <th style={{ padding: '4px 8px', fontWeight: 600 }}>Home</th>
                      <th style={{ padding: '4px 8px', fontWeight: 600 }}>Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.events.map((ev: AuditEvent) => (
                      <tr
                        key={ev.id}
                        style={{ borderTop: '1px solid var(--border)', verticalAlign: 'top' }}
                      >
                        <td style={{ padding: '4px 8px 4px 0', color: 'var(--ink-4)', whiteSpace: 'nowrap' }}>
                          {formatAuditTime(ev.occurredAt)}
                        </td>
                        <td style={{ padding: '4px 8px', color: 'var(--ink-2)' }}>
                          {AUDIT_ACTION_LABELS[ev.action] ?? ev.action}
                        </td>
                        <td style={{ padding: '4px 8px' }}>
                          <AuditResultChip result={ev.result} />
                        </td>
                        <td style={{ padding: '4px 8px', color: 'var(--ink-3)' }}>
                          {ev.nodeId ? (nodeMap.get(ev.nodeId) ?? ev.nodeId.slice(0, 8)) : '—'}
                        </td>
                        <td style={{ padding: '4px 8px', color: 'var(--ink-4)', fontFamily: 'monospace', fontSize: 10 }}>
                          {ev.reasonCode ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {(canPrev || canNext) && (
                <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center', fontSize: 11 }}>
                  <button className="btn btn-ghost btn-sm" style={{ fontSize: 11 }} onClick={handlePrev} disabled={!canPrev}>
                    ← Prev
                  </button>
                  <span style={{ color: 'var(--ink-4)' }}>
                    {offset + 1}–{Math.min(offset + PAGE, total)} of {total}
                  </span>
                  <button className="btn btn-ghost btn-sm" style={{ fontSize: 11 }} onClick={handleNext} disabled={!canNext}>
                    Next →
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}

// ─── This home section ────────────────────────────────────────────────────────

interface ThisHomeSectionProps {
  serverConfig: ServerConfig | null
  inviteRefreshKey: number
  onInviteCreated: () => void
}

function ThisHomeSection({ serverConfig, inviteRefreshKey, onInviteCreated }: ThisHomeSectionProps) {
  const [hasToken, setHasToken] = useState(false)
  const [loading, setLoading] = useState(true)
  const [generatedToken, setGeneratedToken] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showCreateInvite, setShowCreateInvite] = useState(false)
  const [showInviteList, setShowInviteList] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)

  useEffect(() => {
    getFederationTokenStatus().then((res) => {
      if (res.ok) setHasToken(res.data.hasToken)
      setLoading(false)
    })
  }, [])

  async function handleGenerate() {
    setBusy(true)
    setError(null)
    const res = await generateFederationToken()
    setBusy(false)
    if (res.ok) {
      setHasToken(true)
      setGeneratedToken(res.data.token)
    } else {
      setError(res.error ?? 'Failed to generate token.')
    }
  }

  async function handleRevoke() {
    if (!confirm('Revoke the access token? Trusted homes using it will lose access.')) return
    setBusy(true)
    setError(null)
    const res = await revokeFederationToken()
    setBusy(false)
    if (res.ok) {
      setHasToken(false)
      setGeneratedToken(null)
    } else {
      setError(res.error ?? 'Failed to revoke token.')
    }
  }

  function handleInviteDone() {
    setShowCreateInvite(false)
    onInviteCreated()
    setShowInviteList(true)
  }

  return (
    <div className="surface" style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div>
        <h3 style={{ fontSize: 15, fontWeight: 600, margin: '0 0 4px', color: 'var(--ink-1)' }}>
          This Home
        </h3>
        <p style={{ fontSize: 13, color: 'var(--ink-3)', margin: 0 }}>
          Create an invite so another Helix home's admin can connect to this home.
          Accepting it gives that home its own connection credential — revocable at any time.
        </p>
      </div>

      {loading ? (
        <span style={{ fontSize: 13, color: 'var(--ink-4)' }}>Loading…</span>
      ) : showCreateInvite ? (
        <CreateInvitePanel serverConfig={serverConfig} onDone={handleInviteDone} />
      ) : (
        <>
          {/* Primary invite action */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              className="btn btn-primary btn-sm"
              onClick={() => setShowCreateInvite(true)}
              disabled={busy}
            >
              Create invite
            </button>
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => setShowInviteList((v) => !v)}
            >
              {showInviteList ? 'Hide invite history' : 'Show invite history'}
            </button>
          </div>

          {/* Invite list */}
          {showInviteList && (
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 8 }}>
                Invite history
              </div>
              <InviteList refreshKey={inviteRefreshKey} />
            </div>
          )}

          {error && <div style={{ fontSize: 13, color: 'var(--bad)' }}>{error}</div>}

          {/* Advanced manual setup (collapsed) */}
          <div>
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => setShowAdvanced((v) => !v)}
              style={{ fontSize: 12, color: 'var(--ink-4)' }}
            >
              {showAdvanced ? '▲ Hide advanced setup' : '▼ Advanced manual setup'}
            </button>

            {showAdvanced && (
              <div
                style={{
                  marginTop: 10,
                  padding: '14px',
                  background: 'var(--bg-2)',
                  borderRadius: 'var(--r-1)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ fontSize: 12, color: 'var(--ink-3)', lineHeight: 1.5 }}>
                  Generate a raw access token to manually configure a connection without using the invite flow.
                  The other admin must paste this token directly into their home's "Add Trusted Home" form.
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ fontSize: 12, color: 'var(--ink-2)' }}>Access token:</span>
                  {hasToken ? (
                    <span className="chip chip-accent">Active</span>
                  ) : (
                    <span className="chip chip-ghost">Not set</span>
                  )}
                </div>

                {generatedToken && (
                  <div
                    style={{
                      padding: '10px 12px',
                      background: 'var(--bg-3)',
                      borderRadius: 'var(--r-1)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <span style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 500 }}>
                      Copy this token now — it will not be shown again.
                    </span>
                    <code
                      style={{
                        fontSize: 12,
                        fontFamily: 'var(--font-mono)',
                        color: 'var(--accent)',
                        wordBreak: 'break-all',
                        userSelect: 'all',
                      }}
                    >
                      {generatedToken}
                    </code>
                  </div>
                )}

                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={handleGenerate}
                    disabled={busy}
                  >
                    {hasToken ? 'Regenerate token' : 'Generate token'}
                  </button>
                  {hasToken && (
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={handleRevoke}
                      disabled={busy}
                      style={{ color: 'var(--bad)' }}
                    >
                      Revoke
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}

// ─── Connect using invite section ─────────────────────────────────────────────

interface ConnectWithInviteSectionProps {
  onConnected: () => void
  onSetupAccess: (nodeId: string) => void
}

function ConnectWithInviteSection({ onConnected, onSetupAccess }: ConnectWithInviteSectionProps) {
  const [showPanel, setShowPanel] = useState(false)

  function handleConnected() {
    onConnected()
  }

  return (
    <div className="surface" style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div>
        <h3 style={{ fontSize: 15, fontWeight: 600, margin: '0 0 4px', color: 'var(--ink-1)' }}>
          Connect using invite
        </h3>
        <p style={{ fontSize: 13, color: 'var(--ink-3)', margin: 0 }}>
          Paste an invite string from another Helix home's admin to establish a connection.
        </p>
      </div>

      {showPanel ? (
        <AcceptInvitePanel
          onConnected={handleConnected}
          onCancel={() => setShowPanel(false)}
          onSetupAccess={onSetupAccess}
        />
      ) : (
        <button className="btn btn-ghost btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setShowPanel(true)}>
          Paste invite and connect
        </button>
      )}
    </div>
  )
}

// ─── Add trusted home form (manual, advanced) ─────────────────────────────────

interface AddNodeFormProps {
  onCreated: (node: NodeRecord) => void
  onCancel: () => void
}

function AddNodeForm({ onCreated, onCancel }: AddNodeFormProps) {
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [apiToken, setApiToken] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim() || !baseUrl.trim() || !apiToken.trim()) {
      setError('All fields are required.')
      return
    }
    setSaving(true)
    setError(null)
    const res = await createNode({
      name: name.trim(),
      base_url: baseUrl.trim(),
      api_token: apiToken.trim(),
    })
    setSaving(false)
    if (res.ok) {
      onCreated(res.data)
    } else {
      setError(res.error ?? 'Failed to add trusted home.')
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="surface"
      style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: 14 }}
    >
      <h3 style={{ fontSize: 15, fontWeight: 600, margin: 0, color: 'var(--ink-1)' }}>
        Add Trusted Home (manual)
      </h3>

      <div>
        <label className="field-label" htmlFor="Nodes-field-3">Name</label>
        <input id="Nodes-field-3"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Living Room Helix"
          className="input"
        />
      </div>

      <div>
        <label className="field-label" htmlFor="Nodes-field-4">Home server address</label>
        <input id="Nodes-field-4"
          type="url"
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
          placeholder="http://media-box.local:3001"
          className="input"
        />
      </div>

      <div>
        <label className="field-label" htmlFor="Nodes-field-5">Access token</label>
        <input id="Nodes-field-5"
          type="password"
          value={apiToken}
          onChange={(e) => setApiToken(e.target.value)}
          placeholder="Paste access token from the trusted home"
          className="input"
        />
      </div>

      {error && (
        <div style={{ color: 'var(--bad)', fontSize: 13 }}>{error}</div>
      )}

      <div style={{ display: 'flex', gap: 8 }}>
        <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
          {saving ? 'Adding…' : 'Add Trusted Home'}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}

// ─── Manage Access panel ─────────────────────────────────────────────────────

interface ManageAccessPanelProps {
  nodeId: string
}

function ManageAccessPanel({ nodeId }: ManageAccessPanelProps) {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saveSuccess, setSaveSuccess] = useState(false)
  const [libraries, setLibraries] = useState<AccessLibrarySummary[]>([])
  // Local grant state: Map<`${libraryId}:${userId}`, { canView, canPlay }>
  const [grantState, setGrantState] = useState<Map<string, { canView: boolean; canPlay: boolean }>>(new Map())

  useEffect(() => {
    setLoading(true)
    setError(null)
    getNodeAccessSummary(nodeId).then((res) => {
      setLoading(false)
      if (res.ok) {
        setLibraries(res.data.libraries)
        // Initialise local grant state from existing grants
        const map = new Map<string, { canView: boolean; canPlay: boolean }>()
        for (const lib of res.data.libraries) {
          for (const g of lib.grants) {
            map.set(`${lib.id}:${g.userId}`, { canView: g.canView, canPlay: g.canPlay })
          }
          for (const u of lib.ungrantedUsers) {
            map.set(`${lib.id}:${u.userId}`, { canView: false, canPlay: false })
          }
        }
        setGrantState(map)
      } else {
        setError(res.error ?? 'Failed to load access summary.')
      }
    })
  }, [nodeId])

  function handleToggle(libraryId: string, userId: string, field: 'canView' | 'canPlay') {
    setGrantState((prev) => {
      const key = `${libraryId}:${userId}`
      const cur = prev.get(key) ?? { canView: false, canPlay: false }
      const next = { ...cur }
      if (field === 'canView') {
        next.canView = !cur.canView
        // Revoking view also revokes play
        if (!next.canView) next.canPlay = false
      } else {
        next.canPlay = !cur.canPlay
        // Granting play requires view
        if (next.canPlay) next.canView = true
      }
      const updated = new Map(prev)
      updated.set(key, next)
      return updated
    })
    setSaveSuccess(false)
  }

  async function handleSave() {
    setSaving(true)
    setSaveError(null)
    setSaveSuccess(false)

    const grants: AccessUpdateGrant[] = []
    for (const [key, val] of grantState) {
      const [libraryId, userId] = key.split(':')
      grants.push({ libraryId, userId, canView: val.canView, canPlay: val.canPlay })
    }

    if (grants.length === 0) {
      setSaving(false)
      setSaveSuccess(true)
      return
    }

    const res = await updateNodeAccess(nodeId, grants)
    setSaving(false)
    if (res.ok) {
      // Update local library state with server response
      setLibraries(res.data.libraries)
      setSaveSuccess(true)
    } else {
      setSaveError(res.error ?? 'Failed to save access settings.')
    }
  }

  if (loading) {
    return <div style={{ fontSize: 12, color: 'var(--ink-4)', padding: '8px 0' }}>Loading access settings…</div>
  }
  if (error) {
    return <div style={{ fontSize: 12, color: 'var(--bad)' }}>{error}</div>
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ fontSize: 12, color: 'var(--ink-3)', lineHeight: 1.5 }}>
        Admins always have access. Regular users only see libraries you grant.
        Grant access only for media and users you are authorized to manage.
      </div>

      {libraries.length === 0 ? (
        <div
          style={{
            fontSize: 12,
            color: 'var(--ink-4)',
            background: 'var(--bg-2)',
            borderRadius: 'var(--r-1)',
            padding: '10px 12px',
          }}
        >
          No libraries found. Sync this home's catalog first.
        </div>
      ) : (
        libraries.map((lib) => {
          // Gather all users for this library (granted + ungranted)
          const grantedUsers = lib.grants.map((g) => ({ userId: g.userId, userName: g.userName }))
          const ungrantedUsers = lib.ungrantedUsers
          const allUsers = [...grantedUsers, ...ungrantedUsers]

          return (
            <div
              key={lib.id}
              style={{
                background: 'var(--bg-2)',
                borderRadius: 'var(--r-1)',
                padding: '10px 12px',
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-1)', marginBottom: 8 }}>
                {lib.name} <span style={{ fontSize: 11, color: 'var(--ink-4)', fontWeight: 400 }}>({lib.kind})</span>
              </div>
              {allUsers.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--ink-4)' }}>No users to manage.</div>
              ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                  <thead>
                    <tr style={{ color: 'var(--ink-4)', textAlign: 'left' }}>
                      <th style={{ paddingBottom: 4, fontWeight: 500 }}>User</th>
                      <th style={{ paddingBottom: 4, fontWeight: 500, textAlign: 'center', width: 80 }}>Can view</th>
                      <th style={{ paddingBottom: 4, fontWeight: 500, textAlign: 'center', width: 80 }}>Can play</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allUsers.map((u) => {
                      const key = `${lib.id}:${u.userId}`
                      const cur = grantState.get(key) ?? { canView: false, canPlay: false }
                      return (
                        <tr key={u.userId} style={{ borderTop: '1px solid var(--border)' }}>
                          <td style={{ padding: '5px 0', color: 'var(--ink-2)' }}>{u.userName}</td>
                          <td style={{ textAlign: 'center' }}>
                            <input
                              type="checkbox"
                              checked={cur.canView}
                              onChange={() => handleToggle(lib.id, u.userId, 'canView')}
                            />
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <input
                              type="checkbox"
                              checked={cur.canPlay}
                              onChange={() => handleToggle(lib.id, u.userId, 'canPlay')}
                            />
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
            </div>
          )
        })
      )}

      {saveError && <div style={{ fontSize: 12, color: 'var(--bad)' }}>{saveError}</div>}
      {saveSuccess && <div style={{ fontSize: 12, color: 'var(--ok)' }}>Access settings saved.</div>}

      {libraries.length > 0 && (
        <button
          className="btn btn-primary btn-sm"
          style={{ alignSelf: 'flex-start' }}
          onClick={handleSave}
          disabled={saving}
        >
          {saving ? 'Saving…' : 'Save access settings'}
        </button>
      )}
    </div>
  )
}

// ─── Trusted home row ─────────────────────────────────────────────────────────

interface NodeRowProps {
  node: NodeRecord
  onDeleted: (id: string) => void
  onUpdated: (node: NodeRecord) => void
  defaultOpenAccess?: boolean
}

function TrustedHomeRow({ node, onDeleted, onUpdated, defaultOpenAccess = false }: NodeRowProps) {
  const [testing, setTesting] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [forceSyncing, setForceSyncing] = useState(false)
  const [checking, setChecking] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)
  const [revoking, setRevoking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [syncResult, setSyncResult] = useState<SyncResponse | null>(null)
  const [disconnectSummary, setDisconnectSummary] = useState<string | null>(null)
  const [revokeResult, setRevokeResult] = useState<string | null>(null)
  const [diagnostic, setDiagnostic] = useState<DirectPlaybackDiagnostic | null>(null)
  const [showAccess, setShowAccess] = useState(defaultOpenAccess)
  const accessRef = useRef<HTMLDivElement>(null)

  async function handleTest() {
    setTesting(true)
    setError(null)
    setSyncResult(null)
    setDiagnostic(null)
    const res = await testNode(node.id)
    setTesting(false)
    if (res.ok) {
      if (!res.data.online) {
        setError(res.data.error ?? 'Connection failed')
      }
    } else {
      setError(res.error ?? 'Test failed')
    }
  }

  async function handleCheck() {
    setChecking(true)
    setError(null)
    setSyncResult(null)
    setDiagnostic(null)
    const res = await checkNodePlayback(node.id)
    setChecking(false)
    if (res.ok) {
      setDiagnostic(res.data)
    } else {
      setError(res.error ?? 'Check failed')
    }
  }

  async function handleSync() {
    setSyncing(true)
    setError(null)
    setSyncResult(null)
    setDiagnostic(null)
    const res = await syncNode(node.id)
    setSyncing(false)
    if (res.ok) {
      setSyncResult(res.data)
    } else {
      setError(res.error ?? 'Sync failed')
    }
  }

  async function handleForceSync() {
    setForceSyncing(true)
    setError(null)
    setSyncResult(null)
    setDiagnostic(null)
    const res = await forceFullSync(node.id)
    setForceSyncing(false)
    if (res.ok) {
      setSyncResult(res.data)
    } else {
      setError(res.error ?? 'Full re-sync failed')
    }
  }

  async function handleDisconnect() {
    const confirmed = confirm(
      `Disconnect Trusted Home "${node.name}"?\n\n` +
      `This removes its synced catalog and any access grants for its libraries. ` +
      `It does not affect media on the other home.`
    )
    if (!confirmed) return
    setDisconnecting(true)
    setError(null)
    const res = await deleteNode(node.id)
    setDisconnecting(false)
    if (res.ok) {
      const { librariesRemoved, mediaItemsRemoved, grantsRemoved } = res.data
      const parts: string[] = []
      if (librariesRemoved > 0) parts.push(`${librariesRemoved} ${librariesRemoved === 1 ? 'library' : 'libraries'}`)
      if (mediaItemsRemoved > 0) parts.push(`${mediaItemsRemoved} ${mediaItemsRemoved === 1 ? 'item' : 'items'}`)
      if (grantsRemoved > 0) parts.push(`${grantsRemoved} access ${grantsRemoved === 1 ? 'grant' : 'grants'}`)
      const pending = res.data.remoteRevocation === 'pending'
      setDisconnectSummary(
        (parts.length > 0 ? `Removed ${parts.join(', ')}.` : 'Disconnected.') +
        (pending ? ' The other Home could not be reached, so its connection credential is NOT revoked yet. Helix will keep retrying; see "Disconnects awaiting confirmation".' : '')
      )
      // Brief delay so summary is visible before row disappears (longer when action is still pending)
      setTimeout(() => onDeleted(node.id), pending ? 6000 : 1800)
    } else {
      setError(res.error ?? 'Disconnect failed')
    }
  }

  async function handleRevokeAccess() {
    const confirmed = confirm(
      `Revoke all user access to libraries from "${node.name}"?\n\n` +
      `The home will remain connected. Users can be re-granted access at any time.`
    )
    if (!confirmed) return
    setRevoking(true)
    setError(null)
    setRevokeResult(null)
    const res = await revokeNodeAccess(node.id)
    setRevoking(false)
    if (res.ok) {
      const n = res.data.grantsRemoved
      setRevokeResult(
        n === 0
          ? 'No access grants were found to remove.'
          : `Removed ${n} access ${n === 1 ? 'grant' : 'grants'}.`
      )
    } else {
      setError(res.error ?? 'Revoke failed')
    }
  }

  useEffect(() => {
    if (defaultOpenAccess && accessRef.current) {
      accessRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [defaultOpenAccess])

  void onUpdated

  const busy = testing || syncing || forceSyncing || checking || disconnecting || revoking

  return (
    <div
      className="surface"
      style={{
        padding: '16px 20px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontWeight: 500, fontSize: 14, color: 'var(--ink-1)' }}>
              {node.name}
            </span>
            <StatusChip status={node.status} />
          </div>
          <div style={{ fontSize: 12, color: 'var(--ink-4)', marginTop: 2 }}>
            {node.base_url ?? '—'}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <button
            className="btn btn-ghost btn-sm"
            onClick={handleTest}
            disabled={busy}
          >
            {testing ? 'Testing…' : 'Test'}
          </button>
          <button
            className="btn btn-ghost btn-sm"
            onClick={handleCheck}
            disabled={busy}
            title="Check direct-playback readiness"
          >
            {checking ? 'Checking…' : 'Check connection'}
          </button>
          <button
            className="btn btn-ghost btn-sm"
            onClick={handleSync}
            disabled={busy}
          >
            {syncing ? 'Syncing…' : 'Sync'}
          </button>
          <button
            className="btn btn-ghost btn-sm"
            onClick={handleForceSync}
            disabled={busy}
            title="Force a full catalog re-sync (reconciles stale or deleted remote items)"
          >
            {forceSyncing ? 'Re-syncing…' : 'Full re-sync'}
          </button>
          <button
            className="btn btn-ghost btn-sm"
            onClick={handleRevokeAccess}
            disabled={busy}
            style={{ color: 'var(--ink-3)' }}
            title="Remove all user access grants for this home's libraries without disconnecting"
          >
            {revoking ? 'Revoking…' : 'Revoke all access'}
          </button>
          <button
            className="btn btn-ghost btn-sm"
            onClick={handleDisconnect}
            disabled={busy}
            style={{ color: 'var(--bad)' }}
            title="Disconnect this Trusted Home and remove its synced catalog"
          >
            {disconnecting ? 'Disconnecting…' : 'Disconnect Trusted Home'}
          </button>
        </div>
      </div>

      {/* ── Remote Playback section ──────────────────────────────────── */}
      <div
        style={{
          borderTop: '1px solid var(--border)',
          paddingTop: 8,
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
        }}
      >
        <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--ink-4)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 2 }}>
          Remote Playback
        </div>
        <div style={{ display: 'flex', gap: 24, fontSize: 12, color: 'var(--ink-4)' }}>
          <span>Last seen: <RelativeTime ts={node.last_seen_at} /></span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            Direct Play: <DirectPlaybackStatus capabilities={node.capabilities ?? null} />
          </span>
        </div>
        {diagnostic && <DiagnosticsPanel diagnostic={diagnostic} />}
        {diagnostic?.remotePlayback && (
          <RemotePlaybackPanel
            remotePlayback={diagnostic.remotePlayback}
            lastPlaybackIssue={node.lastPlaybackIssue}
          />
        )}
        {!diagnostic && node.lastPlaybackIssue && (
          <div
            style={{
              marginTop: 2,
              padding: '5px 9px',
              background: 'oklch(0.70 0.13 25 / 0.07)',
              border: '1px solid oklch(0.70 0.13 25 / 0.20)',
              borderRadius: 'var(--r-1)',
              fontSize: 11,
              color: 'var(--bad)',
            }}
          >
            Last playback issue: {node.lastPlaybackIssue.safeMessage}
          </div>
        )}
      </div>

      {/* ── Progress Sync section ─────────────────────────────────────── */}
      <div
        style={{
          borderTop: '1px solid var(--border)',
          paddingTop: 8,
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
        }}
      >
        <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--ink-4)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 2 }}>
          Progress Sync
        </div>
        <ProgressSyncStatus node={node} onUpdated={onUpdated} />
        <p style={{ fontSize: 11, color: 'var(--ink-4)', margin: 0, lineHeight: 1.5 }}>
          Both Homes must opt in before progress sync works.
        </p>
      </div>

      {/* ── Connection Health section ─────────────────────────────────── */}
      <div
        style={{
          borderTop: '1px solid var(--border)',
          paddingTop: 8,
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
        }}
      >
        <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--ink-4)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 2 }}>
          Connection Health
        </div>
        <div style={{ display: 'flex', gap: 24, fontSize: 12, color: 'var(--ink-4)' }}>
          <span>Last sync: <RelativeTime ts={node.last_sync_at} /></span>
        </div>
      </div>

      {node.last_error && (
        <div style={{ fontSize: 12, color: 'var(--bad)' }}>{node.last_error}</div>
      )}
      {error && (
        <div style={{ fontSize: 12, color: 'var(--bad)' }}>{error}</div>
      )}
      {syncResult && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ fontSize: 12, color: 'var(--accent)' }}>
            {syncResult.incremental ? 'Incremental sync' : 'Full sync'} —{' '}
            {syncResult.itemsSynced} {syncResult.itemsSynced === 1 ? 'item' : 'items'} updated
            {(syncResult.versionsSynced > 0 || syncResult.filesSynced > 0) && (
              <>
                {syncResult.versionsSynced > 0 && `, ${syncResult.versionsSynced} ${syncResult.versionsSynced === 1 ? 'version' : 'versions'}`}
                {syncResult.filesSynced > 0 && `, ${syncResult.filesSynced} ${syncResult.filesSynced === 1 ? 'file' : 'files'}`}
              </>
            )}
            {(syncResult.tombstonesApplied ?? 0) > 0 && (
              `, ${syncResult.tombstonesApplied} removed`
            )}
            .
          </div>
          {syncResult.fallbackUsed && syncResult.fallbackReason === 'tombstone_retention_exceeded' && (
            <div
              style={{
                fontSize: 12,
                color: '#e6a817',
                background: 'oklch(0.78 0.14 65 / 0.07)',
                border: '1px solid oklch(0.78 0.14 65 / 0.25)',
                borderRadius: 'var(--r-1)',
                padding: '5px 9px',
                lineHeight: 1.5,
              }}
            >
              Full sync used — deletion history window exceeded.
            </div>
          )}
          {syncResult.fallbackUsed && syncResult.fallbackReason !== 'tombstone_retention_exceeded' && (
            <div
              style={{
                fontSize: 12,
                color: '#e6a817',
                background: 'oklch(0.78 0.14 65 / 0.07)',
                border: '1px solid oklch(0.78 0.14 65 / 0.25)',
                borderRadius: 'var(--r-1)',
                padding: '5px 9px',
                lineHeight: 1.5,
              }}
            >
              This Trusted Home does not support incremental sync; a full sync was used instead.
            </div>
          )}
        </div>
      )}
      {disconnectSummary && (
        <div style={{ fontSize: 12, color: 'var(--ok)' }}>{disconnectSummary}</div>
      )}
      {revokeResult && (
        <div style={{ fontSize: 12, color: 'var(--ok)' }}>{revokeResult}</div>
      )}

      {/* Manage Access collapsible */}
      <div
        ref={accessRef}
        style={{
          borderTop: '1px solid var(--border)',
          paddingTop: 10,
          marginTop: 2,
        }}
      >
        <button
          className="btn btn-ghost btn-sm"
          style={{ fontSize: 12, color: 'var(--ink-3)' }}
          onClick={() => setShowAccess((v) => !v)}
        >
          {showAccess ? '▲ Hide access settings' : '▼ Manage Access'}
        </button>

        {showAccess && (
          <div style={{ marginTop: 10 }}>
            <ManageAccessPanel nodeId={node.id} />
          </div>
        )}
      </div>
    </div>
  )
}

// ─── Main page ────────────────────────────────────────────────────────────────

const BANNER_DISMISSED_KEY = 'helix.trustedHomesBannerDismissed'

export function Nodes() {
  const { user } = useAuth()
  const [nodes, setNodes] = useState<NodeRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [showManualAddForm, setShowManualAddForm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [serverConfig, setServerConfig] = useState<ServerConfig | null>(null)
  const [healthData, setHealthData] = useState<HealthResponse | null>(null)
  const [inviteRefreshKey, setInviteRefreshKey] = useState(0)
  const [accessOpenNodeId, setAccessOpenNodeId] = useState<string | null>(null)
  const [bannerDismissed, setBannerDismissed] = useState(() => {
    try {
      return sessionStorage.getItem(BANNER_DISMISSED_KEY) === 'true'
    } catch {
      return false
    }
  })
  const [showDiagnostics, setShowDiagnostics] = useState(false)
  const [diagnostics, setDiagnostics] = useState<SyncDiagnosticsResponseExtended | null>(null)
  const [diagnosticsError, setDiagnosticsError] = useState(false)

  useEffect(() => {
    loadNodes()
    getServerConfig().then((res) => {
      if (res.ok) setServerConfig(res.data)
    })
    getHealth().then((res) => {
      if (res.ok) setHealthData(res.data)
    })
  }, [])

  useEffect(() => {
    if (!showDiagnostics) return
    setDiagnosticsError(false)
    getSyncDiagnostics().then((res) => {
      if (res.ok) {
        setDiagnostics(res.data)
      } else {
        setDiagnosticsError(true)
      }
    })
  }, [showDiagnostics])

  async function loadNodes() {
    setLoading(true)
    const res = await listNodes()
    setLoading(false)
    if (res.ok) {
      setNodes(res.data)
    } else {
      setError(res.error ?? 'Failed to load trusted homes.')
    }
  }

  function handleCreated(node: NodeRecord) {
    setNodes((prev) => [...prev, node])
    setShowManualAddForm(false)
  }

  function handleDeleted(id: string) {
    setNodes((prev) => prev.filter((n) => n.id !== id))
  }

  function handleUpdated(updated: NodeRecord) {
    setNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)))
  }

  function handleDismissBanner() {
    setBannerDismissed(true)
    try {
      sessionStorage.setItem(BANNER_DISMISSED_KEY, 'true')
    } catch {
      // sessionStorage unavailable
    }
  }

  function handleConnected() {
    // Reload node list after invite-based connection
    loadNodes()
  }

  function handleSetupAccess(nodeId: string) {
    setAccessOpenNodeId(nodeId)
    // Scroll after a brief delay to allow re-render
    setTimeout(() => {
      const el = document.getElementById(`node-row-${nodeId}`)
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 100)
  }

  if (user?.role !== 'admin') {
    return (
      <div style={{ padding: 32, color: 'var(--ink-3)', fontSize: 14 }}>
        Admin access required.
      </div>
    )
  }

  const remoteNodes = nodes.filter((n) => n.kind === 'remote')

  return (
    <div
      style={{
        padding: '24px 32px',
        maxWidth: 800,
        display: 'flex',
        flexDirection: 'column',
        gap: 24,
      }}
    >
      <div>
        <h1 style={{ fontSize: 22, fontWeight: 600, margin: '0 0 4px', color: 'var(--ink-1)' }}>
          Trusted Homes
        </h1>
        <p style={{ fontSize: 13, color: 'var(--ink-3)', margin: 0 }}>
          Connect other Helix homes to access their private libraries alongside your own.
        </p>
        {healthData && (
          <p style={{ fontSize: 12, color: 'var(--ink-4)', margin: '6px 0 0' }}>
            {healthData.autoSync.enabled
              ? `Background sync: every ${Math.round(healthData.autoSync.intervalMs / 3600000)} hours`
              : 'Background sync: disabled'}
            {healthData.tombstoneRetentionDays != null && (
              <>{' '}&mdash; Deletion history retained for {healthData.tombstoneRetentionDays} days.</>
            )}
            {healthData.trustedHomeSync?.hasFailures && (
              <span style={{ color: 'var(--bad)', marginLeft: 6 }}>
                &mdash;{' '}
                {healthData.trustedHomeSync.failing === 1
                  ? '1 Trusted Home sync failing.'
                  : `${healthData.trustedHomeSync.failing} Trusted Homes syncing with errors.`}
              </span>
            )}
            {' '}
            <button
              onClick={() => setShowDiagnostics((v) => !v)}
              style={{
                background: 'none',
                border: 'none',
                padding: 0,
                cursor: 'pointer',
                color: 'var(--accent)',
                fontSize: 12,
                textDecoration: 'underline',
              }}
            >
              {showDiagnostics ? 'Hide diagnostics' : 'Show diagnostics'}
            </button>
          </p>
        )}

        {showDiagnostics && (
          <div
            style={{
              marginTop: 4,
              padding: '12px 14px',
              background: 'var(--bg-2)',
              border: '1px solid var(--border)',
              borderRadius: 'var(--r-1)',
            }}
          >
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 10 }}>
              Sync diagnostics
            </div>
            {diagnosticsError ? (
              <div style={{ fontSize: 12, color: 'var(--ink-4)' }}>Diagnostics unavailable.</div>
            ) : diagnostics ? (
              <>
                <SyncDiagnosticsPanel diagnostics={diagnostics} />
                <SecretsHealthWarning health={diagnostics.secretsHealth?.playbackRefreshToken} />
                <SecretsHealthWarning
                  health={diagnostics.secretsHealth?.viewerIdentitySecret}
                  messages={VIEWER_IDENTITY_HEALTH_MESSAGES}
                />
                {diagnostics.playbackDiagnostics && (
                  <PlaybackHealthPanel playbackDiagnostics={diagnostics.playbackDiagnostics} />
                )}
              </>
            ) : (
              <div style={{ fontSize: 12, color: 'var(--ink-4)' }}>Loading…</div>
            )}
          </div>
        )}
      </div>

      {/* Admin banner: shown when remote nodes exist and local BASE_URL is unset/loopback */}
      <AdminBanner
        hasRemoteNodes={remoteNodes.length > 0}
        serverConfig={serverConfig}
        dismissed={bannerDismissed}
        onDismiss={handleDismissBanner}
      />

      {/* This Home: create invites and manage access token */}
      <ThisHomeSection
        serverConfig={serverConfig}
        inviteRefreshKey={inviteRefreshKey}
        onInviteCreated={() => setInviteRefreshKey((k) => k + 1)}
      />

      {/* Connect using invite from another home */}
      <ConnectWithInviteSection onConnected={handleConnected} onSetupAccess={handleSetupAccess} />

      {/* Connected trusted homes list */}
      <div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 12,
          }}
        >
          <h2 style={{ fontSize: 15, fontWeight: 600, margin: 0, color: 'var(--ink-1)' }}>
            Connected Trusted Homes
          </h2>
          {!showManualAddForm && (
            <button
              className="btn btn-ghost btn-sm"
              style={{ fontSize: 12 }}
              onClick={() => setShowManualAddForm(true)}
            >
              + Manual setup
            </button>
          )}
        </div>

        {showManualAddForm && (
          <div style={{ marginBottom: 16 }}>
            <AddNodeForm
              onCreated={handleCreated}
              onCancel={() => setShowManualAddForm(false)}
            />
          </div>
        )}

        {loading ? (
          <div style={{ fontSize: 13, color: 'var(--ink-4)' }}>Loading…</div>
        ) : error ? (
          <div style={{ fontSize: 13, color: 'var(--bad)' }}>{error}</div>
        ) : remoteNodes.length === 0 ? (
          <div
            className="surface"
            style={{ padding: '20px', fontSize: 13, color: 'var(--ink-4)', textAlign: 'center' }}
          >
            No trusted homes connected yet. Use "Connect using invite" above to add one.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <PendingRevocations />
            {remoteNodes.map((node) => node.relationshipDirection === 'inbound' ? (
              <div key={node.id} id={`node-row-${node.id}`}>
                <ConnectedHomeRow node={node} onChanged={handleUpdated} />
              </div>
            ) : (
              <div key={node.id} id={`node-row-${node.id}`}>
                <TrustedHomeRow
                  node={node}
                  onDeleted={handleDeleted}
                  onUpdated={handleUpdated}
                  defaultOpenAccess={accessOpenNodeId === node.id}
                />
                <CredentialControls node={node} />
              </div>
            ))}
          </div>
        )}

        {/* Trusted Home Activity audit panel (admin only) */}
        <TrustedHomeActivity nodes={remoteNodes} />

        {/* Direct playback explainer */}
        <div
          className="surface"
          style={{
            marginTop: 12,
            padding: '12px 16px',
            background: 'var(--bg-3)',
            fontSize: 12,
            color: 'var(--ink-3)',
            lineHeight: 1.6,
          }}
        >
          <strong style={{ color: 'var(--ink-2)' }}>Direct playback</strong> streams media from the
          source home directly to your browser — Helix does not relay or transcode.{' '}
          Set <code>BASE_URL=http://&lt;host&gt;:&lt;port&gt;</code> on each home to a URL your
          browser can reach. For LAN use: <code>http://media-box.local:3001</code>. For remote
          access you need a reverse proxy or VPN — Helix does not provide relay or NAT traversal.
        </div>
      </div>
    </div>
  )
}
