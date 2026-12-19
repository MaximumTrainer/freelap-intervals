/** The object stores the Pages app keeps, all in one IndexedDB database. */
export type StoreName = 'sessions' | 'ledger' | 'links'

export interface BrowserDatabaseOptions {
  readonly name?: string
  /** The browser's `indexedDB`, or a stand-in for it under test. */
  readonly factory?: IDBFactory
}

const DEFAULT_NAME = 'freelap-intervals'
const VERSION = 1

/**
 * Everything the hosted app remembers lives here, in the athlete's own browser: the sessions they
 * imported, what was synced where, and the accounts they linked. One database, so that forgetting
 * the athlete is one deletion that cannot leave a store behind.
 */
export class BrowserDatabase {
  private constructor(
    private readonly database: IDBDatabase,
    private readonly factory: IDBFactory,
  ) {}

  static async open(options: BrowserDatabaseOptions = {}): Promise<BrowserDatabase> {
    const factory = options.factory ?? globalThis.indexedDB
    const request = factory.open(options.name ?? DEFAULT_NAME, VERSION)
    request.onupgradeneeded = () => createStores(request.result)

    return new BrowserDatabase(await settled(request), factory)
  }

  async get<T>(store: StoreName, key: string): Promise<T | null> {
    const value = await settled(this.store(store, 'readonly').get(key)) as T | undefined

    return value ?? null
  }

  async all<T>(store: StoreName): Promise<T[]> {
    return await settled(this.store(store, 'readonly').getAll()) as T[]
  }

  /** Stores a value under its own key (sessions, ledger) or, for links, under the key given. */
  async put(store: StoreName, value: unknown, key?: string): Promise<void> {
    await settled(this.store(store, 'readwrite').put(value, key))
  }

  async remove(store: StoreName, key: string): Promise<void> {
    await settled(this.store(store, 'readwrite').delete(key))
  }

  close(): void {
    this.database.close()
  }

  /** Deletes the whole database: every session, every ledger entry, every token and key. */
  async deleteEverything(): Promise<void> {
    const name = this.database.name
    this.database.close()
    await settled(this.factory.deleteDatabase(name))
  }

  private store(name: StoreName, mode: IDBTransactionMode): IDBObjectStore {
    return this.database.transaction(name, mode).objectStore(name)
  }
}

function createStores(database: IDBDatabase): void {
  database.createObjectStore('sessions', { keyPath: 'sourceId' })
  database.createObjectStore('ledger', { keyPath: 'sourceId' })
  database.createObjectStore('links')
}

function settled<T>(request: IDBRequest<T> | IDBOpenDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result as T)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB refused the request'))
  })
}
