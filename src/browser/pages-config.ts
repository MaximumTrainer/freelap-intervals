/**
 * What the hosted app is built with. Every value here ends up in a public file anyone can read,
 * so nothing secret may ever be added: a MyFreelap client id is an identifier for a public client
 * (PKCE, no secret), and the rest are addresses.
 */
export interface PagesConfig {
  readonly intervalsIcu: {
    readonly baseUrl: string
    readonly authorizeUrl: string
    readonly tokenUrl: string
    /** An intervals.icu app flagged public; null until it is registered (#34), leaving no way to link. */
    readonly clientId: string | null
  }
  readonly myfreelap: {
    readonly apiBaseUrl: string
    /** MyFreelap's own web app: the only page this one takes workouts from by passthrough. */
    readonly appOrigin: string
    readonly tokenUrl: string
    /** Null until Freelap issues a client (#46): the page then offers the saved-file import alone. */
    readonly authorizeUrl: string | null
    readonly clientId: string | null
  }
}

export const DEFAULT_PAGES_CONFIG: PagesConfig = {
  intervalsIcu: {
    baseUrl: 'https://intervals.icu',
    authorizeUrl: 'https://intervals.icu/oauth/authorize',
    tokenUrl: 'https://intervals.icu/api/oauth/token',
    clientId: null,
  },
  myfreelap: {
    apiBaseUrl: 'https://api.prod.freelap.com',
    appOrigin: 'https://app.freelap.com',
    tokenUrl: 'https://api.prod.freelap.com/oauth2/token',
    authorizeUrl: null,
    clientId: null,
  },
}
