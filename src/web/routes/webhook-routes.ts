import { timingSafeEqual } from 'node:crypto'

import { enqueueVerify } from '~/jobs/sync-jobs'

import { json, noContent } from '../http'
import type { Router } from '../router'
import type { RequestContext } from '../web-app'

/** intervals.icu's webhook body: the app's secret, then every event it is reporting at once. */
interface IntervalsIcuWebhook {
  readonly secret?: unknown
  readonly events?: unknown
}

interface ActivityEvent {
  readonly athlete_id?: string | number
  readonly type?: string
  readonly activity?: { readonly id?: string }
}

/**
 * ACTIVITY_ANALYZED arrives once intervals.icu has re-read an activity, which is when a change to
 * our intervals shows; ACTIVITY_UPLOADED is acted on too, as it comes first for a new file.
 */
const CHANGE_EVENTS = new Set(['ACTIVITY_ANALYZED', 'ACTIVITY_UPLOADED'])

/** The single response for every authenticated request, matched or not — no enumeration oracle. */
const ACCEPTED = json({ accepted: true }, 202)

/**
 * intervals.icu tells us when activities changed. It authenticates by the app's secret in the
 * body; the URL carries the same secret too, so a caller who guesses the path gets a 404 before the
 * body is read. Rate limiting and dedup protect the queue from misuse.
 */
export function webhookRoutes(router: Router<RequestContext>): void {
  router.post('/webhooks/intervals-icu/:secret', async (context) => {
    const rejection = rejectIfBadSecret(context)
    if (rejection) {
      await auditRejection(context, 'bad secret')

      return rejection
    }

    const ip = context.url.hostname
    const rateLimitKey = `ip:${ip}`
    if (!context.deps.webhookRateLimiter.allow(rateLimitKey)) {
      await auditRejection(context, 'rate limited')
      const retryAfter = context.deps.webhookRateLimiter.retryAfterS(rateLimitKey)

      return json(
        { error: 'rate limited' },
        429,
        { 'retry-after': String(retryAfter) },
      )
    }

    const envelope = context.body.json<IntervalsIcuWebhook>()
    if (!isTheSecret(envelope.secret, context.deps.webhookSecret)) {
      await auditRejection(context, 'bad secret')

      return noContent(404)
    }

    for (const event of activityEvents(envelope)) {
      const limited = await queueVerification(context, event)
      if (limited) return limited
    }

    return ACCEPTED
  })
}

function activityEvents(envelope: IntervalsIcuWebhook): ActivityEvent[] {
  if (!Array.isArray(envelope.events)) return []

  return (envelope.events as unknown[]).filter((event): event is ActivityEvent =>
    typeof event === 'object' && event !== null && CHANGE_EVENTS.has(String((event as ActivityEvent).type)),
  )
}

/** Queues a re-verification for a synced activity. Answers only when the athlete is rate limited. */
async function queueVerification(
  context: RequestContext,
  event: ActivityEvent,
): Promise<ReturnType<typeof json> | null> {
  const activityId = event.activity?.id
  if (!activityId || event.athlete_id === undefined) return null

  const athleteId = String(event.athlete_id)
  const athleteKey = `athlete:${athleteId}`
  if (!context.deps.webhookRateLimiter.allow(athleteKey)) {
    await auditRejection(context, 'rate limited')
    const retryAfter = context.deps.webhookRateLimiter.retryAfterS(athleteKey)

    return json({ error: 'rate limited' }, 429, { 'retry-after': String(retryAfter) })
  }

  if (context.deps.webhookDedup.isDuplicate(`${athleteId}:${activityId}`)) return null

  const location = await context.deps.directory.findByActivity(athleteId, activityId)
  if (!location) return null

  await enqueueVerify(context.deps.queue, {
    userId: location.userId,
    sourceId: location.sourceId,
    requestId: context.requestId,
  })

  return null
}

function rejectIfBadSecret(context: RequestContext): ReturnType<typeof noContent> | null {
  return isTheSecret(context.params.secret, context.deps.webhookSecret) ? null : noContent(404)
}

/** Compared in constant time, so the answer leaks nothing about how much of a guess was right. */
function isTheSecret(submitted: unknown, expected: string): boolean {
  const a = Buffer.from(typeof submitted === 'string' ? submitted : '')
  const b = Buffer.from(expected)

  return a.length === b.length && timingSafeEqual(a, b)
}

async function auditRejection(context: RequestContext, reason: string): Promise<void> {
  await context.deps.audit.record(null, {
    action: 'webhook rejected',
    target: '/webhooks/intervals-icu',
    outcome: 'error',
    statusCode: reason === 'rate limited' ? 429 : 404,
    detail: { reason },
  })
}
