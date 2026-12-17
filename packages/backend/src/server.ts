import Fastify from 'fastify'
import { playbackEngineRoutes } from './routes/playbackEngine'
import { preferenceRoutes } from './routes/preferences'
import { libraryExperienceRoutes } from './routes/library'
import { personalRoutes } from './routes/personal'
import { ensureSearchIndex } from './services/library/searchIndex'
import { stopAllConversions } from './services/playback/transcodeSessions'
import cors from '@fastify/cors'
import cookie from '@fastify/cookie'
import { config } from './config'
import { redactUrl, REDACT_PATHS } from './lib/logger'
import { healthRoutes } from './routes/health'
import { configRoutes } from './routes/config'
import { libraryRoutes } from './routes/libraries'
import { mediaRoutes } from './routes/media'
import { artworkRoutes } from './routes/artwork'
import { nodeRoutes } from './routes/nodes'
import { federationRoutes } from './routes/federation'
import { watchStateRoutes } from './routes/watchstate'
import { streamRoutes } from './routes/stream'
import { playbackRoutes } from './routes/playback'
import { metadataCollectionRoutes, metadataItemRoutes } from './routes/metadata'
import { tvRoutes, seasonRoutes, episodeRoutes } from './routes/tv'
import { authRoutes } from './routes/auth'
import { nativeAuthRoutes } from './routes/nativeAuth'
import { downloadRoutes } from './routes/downloads'
import { castRoutes } from './routes/cast'
import { userRoutes } from './routes/users'
import { integrationRoutes } from './routes/integrations'
import { webhookRoutes } from './routes/webhooks'
import { enrichmentQueueRoutes } from './routes/enrichmentQueue'
import { trustedHomeInviteRoutes, acceptInviteRoutes } from './routes/trustedHomeInvites'
import { adminRoutes } from './routes/admin'
import { intelligenceRoutes } from './routes/intelligence'
import { constellationRoutes } from './routes/constellation'
import { culturalRoutes } from './routes/cultural'
import { curatorRoutes } from './routes/curator'
import { askRoutes } from './routes/ask'
import { adminHealthRoutes } from './routes/adminHealth'
import { adminActionRoutes } from './routes/adminActions'
import { createAdminScheduler } from './services/admin/scheduler'
import { getIntelRuntime } from './services/intel/runtime'
import { enrichmentQueue } from './services/enrichmentQueue'
import { createTrustedHomeSyncScheduler } from './services/federation/trustedHomeSyncScheduler'
import { createTombstonePruner } from './services/federation/tombstonePruner'
import { createAuditPruner } from './services/federation/trustedHomeAuditPruner'
import { createProgressPruner } from './services/federation/trustedHomeProgressPruner'
import { createProgressOutboxWorker } from './services/federation/progressOutboxWorker'
import { createRemoteRevocationWorker } from './services/federation/credentialLifecycle'
import { syncRemoteNode } from './services/federation/catalogSync'
import { err } from './lib/response'
import type { DrizzleDB } from './db/client'
import { metadataRegistry } from './services/metadata/registry'
import { createTmdbProvider } from './services/metadata/providers/tmdb'

function setupMetadataProviders() {
  // Only register once — guard against double-call in tests
  if (!metadataRegistry.getProvider('tmdb')) {
    const tmdb = createTmdbProvider(config.tmdbReadAccessToken, config.tmdbApiKey)
    metadataRegistry.register(tmdb)
  }
}

export interface ServerLogOptions {
  /** Capture request logs (tests/qualification). Default: process stdout. */
  stream?: NodeJS.WritableStream
  level?: string
}

export function buildServer(db: DrizzleDB, localNodeId: string, baseUrl?: string | null, dataDir?: string, logOptions?: ServerLogOptions) {
  setupMetadataProviders()

  const resolvedDataDir = dataDir ?? './data'

  // Request logs never carry credentials: header values are not serialised, secret-bearing query
  // parameters (signed stream/artwork tokens, invitation material) are redacted from URLs, and
  // pino redaction covers any accidentally logged credential field.
  const baseLogger = {
    serializers: {
      req(req: { method?: string; url?: string; hostname?: string; remoteAddress?: string; ip?: string }) {
        return { method: req.method, url: redactUrl(req.url), hostname: req.hostname, remoteAddress: req.remoteAddress ?? req.ip }
      },
    },
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
  }
  const app = Fastify({
    logger: logOptions?.stream
      ? { ...baseLogger, level: logOptions.level ?? 'info', stream: logOptions.stream }
      : config.nodeEnv === 'development'
        ? {
            ...baseLogger,
            level: 'info',
            transport: {
              target: 'pino-pretty',
              options: {
                colorize: true,
                translateTime: 'HH:MM:ss',
                ignore: 'pid,hostname',
              },
            },
          }
        : { ...baseLogger, level: logOptions?.level ?? 'warn' },
  })

  // CORS — allow all in dev
  app.register(cors, {
    origin: true,
    credentials: true,
  })

  // Cookie support
  app.register(cookie)

  // Routes
  app.register(healthRoutes, { prefix: '/api/v1', db } as Parameters<typeof healthRoutes>[1] & { prefix: string })
  app.register(configRoutes, { prefix: '/api/v1' })

  // Auth routes
  app.register(authRoutes, {
    prefix: '/api/v1/auth',
    db,
  } as Parameters<typeof authRoutes>[1] & { prefix: string })

  // Native client auth + device management (bearer device sessions)
  app.register(nativeAuthRoutes, {
    prefix: '/api/v1/auth',
    db,
  } as Parameters<typeof nativeAuthRoutes>[1] & { prefix: string })

  // Offline download leases (native devices only)
  app.register(downloadRoutes, {
    prefix: '/api/v1/downloads',
    db,
    localNodeId,
    dataDir: resolvedDataDir,
  } as Parameters<typeof downloadRoutes>[1] & { prefix: string })

  // Local-first casting between a member's own devices
  app.register(castRoutes, {
    prefix: '/api/v1/cast',
    db,
    localNodeId,
    baseUrl,
  } as Parameters<typeof castRoutes>[1] & { prefix: string })

  // User management routes (admin only)
  app.register(userRoutes, {
    prefix: '/api/v1/users',
    db,
  } as Parameters<typeof userRoutes>[1] & { prefix: string })
  app.register(libraryRoutes, {
    prefix: '/api/v1/libraries',
    db,
    localNodeId,
  } as Parameters<typeof libraryRoutes>[1] & { prefix: string })
  app.register(constellationRoutes, {
    prefix: '/api/v1',
    db,
    localNodeId,
    dataDir: resolvedDataDir,
  } as Parameters<typeof constellationRoutes>[1] & { prefix: string })
  // Wave XI-B: cultural works (read-only, member scope); answers like an unknown id while the Cultural Bridge is off.
  app.register(culturalRoutes, {
    prefix: '/api/v1',
    db,
    localNodeId,
    dataDir: resolvedDataDir,
    baseUrl,
  } as Parameters<typeof culturalRoutes>[1] & { prefix: string })
  app.register(curatorRoutes, {
    prefix: '/api/v1',
    db,
    localNodeId,
    dataDir: resolvedDataDir,
  } as Parameters<typeof curatorRoutes>[1] & { prefix: string })
  app.register(askRoutes, {
    prefix: '/api/v1',
    db,
    localNodeId,
  } as Parameters<typeof askRoutes>[1] & { prefix: string })
  app.register(mediaRoutes, {
    prefix: '/api/v1/media',
    db,
    localNodeId,
    baseUrl: baseUrl ?? null,
    dataDir: resolvedDataDir,
  } as Parameters<typeof mediaRoutes>[1] & { prefix: string })
  app.register(artworkRoutes, {
    prefix: '/api/v1/media',
    db,
  } as Parameters<typeof artworkRoutes>[1] & { prefix: string })
  app.register(nodeRoutes, {
    prefix: '/api/v1/nodes',
    db,
    localNodeId,
    dataDir: resolvedDataDir,
  } as Parameters<typeof nodeRoutes>[1] & { prefix: string })
  app.register(federationRoutes, {
    prefix: '/api/v1/federation',
    db,
    localNodeId,
    dataDir: resolvedDataDir,
    baseUrl: baseUrl ?? null,
  } as Parameters<typeof federationRoutes>[1] & { prefix: string })
  app.register(watchStateRoutes, {
    prefix: '/api/v1/watchstate',
    db,
    localNodeId,
    dataDir: resolvedDataDir,
  } as Parameters<typeof watchStateRoutes>[1] & { prefix: string })
  app.register(streamRoutes, {
    prefix: '/api/v1',
    db,
    localNodeId,
  } as Parameters<typeof streamRoutes>[1] & { prefix: string })
  app.register(playbackRoutes, {
    prefix: '/api/v1/playback-sessions',
    db,
    localNodeId,
  } as Parameters<typeof playbackRoutes>[1] & { prefix: string })
  // Playback engine: decision, conversion streams, subtitles, capability report
  app.register(playbackEngineRoutes, {
    prefix: '/api/v1',
    db,
    localNodeId,
    baseUrl: baseUrl ?? null,
    dataDir: resolvedDataDir,
  } as Parameters<typeof playbackEngineRoutes>[1] & { prefix: string })
  app.register(preferenceRoutes, {
    prefix: '/api/v1',
    db,
  } as Parameters<typeof preferenceRoutes>[1] & { prefix: string })
  // Living library: search/browse, genres, collections, credits, metadata edits
  app.register(libraryExperienceRoutes, {
    prefix: '/api/v1',
    db,
    localNodeId,
    baseUrl: baseUrl ?? null,
    dataDir: resolvedDataDir,
  } as Parameters<typeof libraryExperienceRoutes>[1] & { prefix: string })
  // Personal experience: Home feed, watchlist, history, recommendations
  app.register(personalRoutes, {
    prefix: '/api/v1',
    db,
    localNodeId,
    baseUrl: baseUrl ?? null,
  } as Parameters<typeof personalRoutes>[1] & { prefix: string })

  // Metadata — collection-level: /api/v1/metadata/...
  app.register(metadataCollectionRoutes, {
    prefix: '/api/v1/metadata',
    db,
  } as Parameters<typeof metadataCollectionRoutes>[1] & { prefix: string })

  // Metadata — per-item: /api/v1/media/:id/metadata/...
  app.register(metadataItemRoutes, {
    prefix: '/api/v1/media',
    db,
  } as Parameters<typeof metadataItemRoutes>[1] & { prefix: string })

  // Integration routes (Radarr, Sonarr, etc.)
  app.register(integrationRoutes, {
    prefix: '/api/v1/integrations',
    db,
    dataDir: resolvedDataDir,
  } as Parameters<typeof integrationRoutes>[1] & { prefix: string })

  // Webhook routes — no session auth, authenticated by token in path
  app.register(webhookRoutes, {
    prefix: '/api/v1/webhooks',
    db,
    dataDir: resolvedDataDir,
  } as Parameters<typeof webhookRoutes>[1] & { prefix: string })

  // Trusted Home invite routes (admin only)
  app.register(trustedHomeInviteRoutes, {
    prefix: '/api/v1/trusted-home-invites',
    db,
    localNodeId,
    dataDir: resolvedDataDir,
    baseUrl: baseUrl ?? null,
  } as Parameters<typeof trustedHomeInviteRoutes>[1] & { prefix: string })

  // Accept invite route (admin only)
  app.register(acceptInviteRoutes, {
    prefix: '/api/v1/trusted-homes',
    db,
    localNodeId,
    dataDir: resolvedDataDir,
    baseUrl: baseUrl ?? null,
  } as Parameters<typeof acceptInviteRoutes>[1] & { prefix: string })

  // Admin routes (admin-only, read-only diagnostics)
  app.register(intelligenceRoutes, { prefix: '/api/v1', db } as Parameters<typeof intelligenceRoutes>[1] & { prefix: string })
  app.register(adminRoutes, {
    prefix: '/api/v1',
    db,
  } as Parameters<typeof adminRoutes>[1] & { prefix: string })

  // Wave IX administration: findings, health, storage, backup, maintenance (administrator-only)
  app.register(adminHealthRoutes, { prefix: '/api/v1', db, localNodeId, dataDir: resolvedDataDir } as Parameters<typeof adminHealthRoutes>[1] & { prefix: string })

  app.register(adminActionRoutes, { prefix: '/api/v1', db, localNodeId, dataDir: resolvedDataDir } as Parameters<typeof adminActionRoutes>[1] & { prefix: string })

  // Enrichment queue routes + background runner
  app.register(enrichmentQueueRoutes, {
    prefix: '/api/v1/enrichment-queue',
    db,
  } as Parameters<typeof enrichmentQueueRoutes>[1] & { prefix: string })

  // Trusted Home background sync scheduler
  const trustedHomeSyncScheduler = createTrustedHomeSyncScheduler(
    db,
    resolvedDataDir,
    {
      enabled: config.trustedHomeSyncEnabled,
      intervalMs: config.trustedHomeSyncIntervalMs,
      staggerMs: config.trustedHomeSyncStaggerMs,
      onStartup: config.trustedHomeSyncOnStartup,
      tombstoneRetentionDays: config.tombstoneRetentionDays,
    },
    syncRemoteNode
  )

  // Tombstone pruner — runs once on startup then daily
  const tombstonePruner = createTombstonePruner(db, config.tombstoneRetentionDays)

  // Audit event pruner — runs once on startup then daily
  const auditPruner = createAuditPruner(db, config.auditRetentionDays)

  // Progress data pruner — terminal outbox rows + stale remote progress; startup then daily
  const progressPruner = createProgressPruner(db, {
    outboxRetentionDays: config.progressOutboxRetentionDays,
    remoteProgressRetentionDays: config.remoteProgressRetentionDays,
  })

  // Federated progress outbox worker — bounded retry for push jobs
  const progressOutboxWorker = createProgressOutboxWorker(db, {
    intervalMs: config.progressOutboxWorkerIntervalMs,
    maxAttempts: config.progressOutboxMaxAttempts,
    requestTimeoutMs: config.trustedHomeProxyRequestTimeoutMs > 0
      ? config.trustedHomeProxyRequestTimeoutMs
      : 30000,
    dataDir: resolvedDataDir,
  })

  // Deferred relationship revocations (a disconnect whose source was unreachable) — bounded retry
  const remoteRevocationWorker = createRemoteRevocationWorker(db, {
    intervalMs: Number(process.env.REMOTE_REVOCATION_WORKER_INTERVAL_MS ?? 60000),
    dataDir: resolvedDataDir,
  })

  // Wave IX: bounded read-only health checks, retention and the weekly digest. Inert in tests unless started explicitly.
  const adminScheduler = createAdminScheduler(db, resolvedDataDir, localNodeId)

  app.addHook('onReady', async () => {
    ensureSearchIndex(db)
    adminScheduler.start()
    getIntelRuntime(db).reconfigure() // inert unless an administrator enabled intelligence
    remoteRevocationWorker.start()
    enrichmentQueue.start(db)
    trustedHomeSyncScheduler.start()
    tombstonePruner.start()
    auditPruner.start()
    progressPruner.start()
    progressOutboxWorker.start()
  })

  app.addHook('onClose', async () => {
    await adminScheduler.stop()
    getIntelRuntime(db).stop()
    enrichmentQueue.stop()
    await trustedHomeSyncScheduler.stop()
    await tombstonePruner.stop()
    await auditPruner.stop()
    await progressPruner.stop()
    await progressOutboxWorker.stop()
    await remoteRevocationWorker.stop()
    stopAllConversions()
  })

  // TV hierarchy routes
  app.register(tvRoutes, {
    prefix: '/api/v1/shows',
    db,
    localNodeId,
    baseUrl: baseUrl ?? null,
  } as Parameters<typeof tvRoutes>[1] & { prefix: string })

  app.register(seasonRoutes, {
    prefix: '/api/v1/seasons',
    db,
    localNodeId,
    baseUrl: baseUrl ?? null,
  } as Parameters<typeof seasonRoutes>[1] & { prefix: string })

  app.register(episodeRoutes, {
    prefix: '/api/v1/episodes',
    db,
    localNodeId,
    baseUrl: baseUrl ?? null,
  } as Parameters<typeof episodeRoutes>[1] & { prefix: string })

  // Global error handler
  app.setErrorHandler((error, _req, reply) => {
    reply.status(error.statusCode ?? 500).send(err(error.message, error.validation))
  })

  return app
}
