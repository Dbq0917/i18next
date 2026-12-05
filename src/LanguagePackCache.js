import { isString } from './utils.js';

const cacheFormat = 'i18next-language-pack-v1';
const defaultExpirationTime = 7 * 24 * 60 * 60 * 1000;

// localStorage is sync, so the cache can answer during queueLoad() and the first
// requested languages are in the store before a backend read starts.
const getStorage = (options) => {
  if (options.store) return options.store;
  if (options.storage) return options.storage;

  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // localStorage can be unavailable in private mode or blocked by a sandbox
  }

  return undefined;
};

// A small synchronous checksum catches edits to a cached bundle without adding
// an async crypto dependency to a browser startup path.
const checksum = (data) => {
  const serialized = JSON.stringify(data);
  let hash = 0x811c9dc5;
  for (let index = 0; index < serialized.length; index++) {
    hash ^= serialized.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
};

const isBundle = (data) => data && typeof data === 'object' && !Array.isArray(data);

const parse = (raw) => {
  if (!isString(raw)) return undefined;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' ? value : undefined;
  } catch {
    return undefined;
  }
};

const ownerId = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export const languagePackCacheDefaults = {
  prefix: 'i18next_language_pack_',
  expirationTime: defaultExpirationTime,
  lockTimeout: 5000,
  pollInterval: 50,
  forceRefresh: false,
};

class LanguagePackCache {
  constructor(options = {}) {
    this.options = { ...languagePackCacheDefaults, ...options };
    this.store = getStorage(this.options);
    this.enabled = !!this.store && this.options.enabled !== false;
    this.id = ownerId();
  }

  getVersion(lng, ns) {
    const { getVersion, versions, version, defaultVersion } = this.options;
    if (typeof getVersion === 'function') {
      const value = getVersion(lng, ns);
      if (value !== undefined) return value;
    }
    if (versions && typeof versions === 'object') {
      if (Object.prototype.hasOwnProperty.call(versions, lng)) {
        const byNamespace = versions[lng];
        if (byNamespace && typeof byNamespace === 'object') {
          if (Object.prototype.hasOwnProperty.call(byNamespace, ns)) return byNamespace[ns];
        } else {
          return byNamespace;
        }
      }
    }
    return version ?? defaultVersion;
  }

  key(lng, ns) {
    return `${this.options.prefix}${encodeURIComponent(lng)}|${encodeURIComponent(ns)}`;
  }

  lockKey(lng, ns) {
    return `${this.key(lng, ns)}|lock`;
  }

  getRaw(key) {
    if (!this.enabled) return undefined;
    try {
      return this.store.getItem(key);
    } catch {
      return undefined;
    }
  }

  setRaw(key, value) {
    if (!this.enabled) return false;
    try {
      this.store.setItem(key, value);
      return true;
    } catch {
      // quota errors and disabled storage are equivalent to a cache miss
      return false;
    }
  }

  removeRaw(key) {
    if (!this.enabled) return;
    try {
      this.store.removeItem(key);
    } catch {
      // ignore storage failures
    }
  }

  read(lng, ns, { forceRefresh = false } = {}) {
    if (!this.enabled || forceRefresh || this.options.forceRefresh) return undefined;

    const key = this.key(lng, ns);
    const raw = this.getRaw(key);
    if (raw === undefined) return undefined;

    const entry = parse(raw);
    let invalid =
      !entry ||
      entry.format !== cacheFormat ||
      typeof entry.createdAt !== 'number' ||
      !isBundle(entry.data) ||
      typeof entry.checksum !== 'string' ||
      entry.checksum !== checksum(entry.data) ||
      entry.version !== this.getVersion(lng, ns);

    const expirationTime = this.options.expirationTime;
    if (!invalid && expirationTime > 0 && entry.createdAt + expirationTime <= Date.now()) {
      invalid = true;
    }

    if (!invalid && typeof this.options.validate === 'function') {
      invalid = this.options.validate(entry.data, entry) === false;
    }

    if (invalid) {
      this.removeRaw(key);
      return undefined;
    }

    return entry.data;
  }

  save(lng, ns, data) {
    if (!this.enabled || !isBundle(data)) return false;

    const entry = {
      format: cacheFormat,
      createdAt: Date.now(),
      version: this.getVersion(lng, ns),
      checksum: checksum(data),
      data,
    };

    try {
      return this.setRaw(this.key(lng, ns), JSON.stringify(entry));
    } catch {
      return false;
    }
  }

  clear(lng, ns) {
    if (!lng) {
      if (!this.enabled) return;
      try {
        for (let index = this.store.length - 1; index >= 0; index--) {
          const key = this.store.key(index);
          if (key && key.startsWith(this.options.prefix)) this.store.removeItem(key);
        }
      } catch {
        // ignore storage failures
      }
      return;
    }
    if (!ns) {
      if (!this.enabled) return;
      try {
        for (let index = this.store.length - 1; index >= 0; index--) {
          const key = this.store.key(index);
          if (key && key.startsWith(`${this.options.prefix}${encodeURIComponent(lng)}|`)) {
            this.store.removeItem(key);
          }
        }
      } catch {
        // ignore storage failures
      }
      return;
    }
    this.removeRaw(this.key(lng, ns));
  }

  readLock(lng, ns) {
    const entry = parse(this.getRaw(this.lockKey(lng, ns)));
    if (!entry || typeof entry.at !== 'number' || !isString(entry.id)) return undefined;
    return entry;
  }

  acquireLock(lng, ns) {
    if (!this.enabled) return false;

    const now = Date.now();
    const current = this.readLock(lng, ns);
    if (current && now - current.at < this.options.lockTimeout) return false;

    const lockKey = this.lockKey(lng, ns);
    if (!this.setRaw(lockKey, JSON.stringify({ id: this.id, at: now }))) return false;

    const written = this.readLock(lng, ns);
    return !!written && written.id === this.id;
  }

  releaseLock(lng, ns) {
    const lock = this.readLock(lng, ns);
    if (lock?.id === this.id) this.removeRaw(this.lockKey(lng, ns));
  }

  refreshLock(lng, ns) {
    const lock = this.readLock(lng, ns);
    if (!this.enabled || lock?.id !== this.id) return false;
    return this.setRaw(this.lockKey(lng, ns), JSON.stringify({ id: this.id, at: Date.now() }));
  }

  // A second tab waits for the tab holding the lock to write the bundle. If the
  // holder fails or disappears, the stale lock is released by the caller and the
  // waiting tab takes over the read instead of waiting forever.
  waitFor(lng, ns) {
    if (!this.enabled) return Promise.resolve(undefined);

    return new Promise((resolve) => {
      const started = Date.now();
      const check = () => {
        const cached = this.read(lng, ns);
        if (cached !== undefined) {
          resolve(cached);
          return;
        }

        const lock = this.readLock(lng, ns);
        const stale = lock && Date.now() - lock.at >= this.options.lockTimeout;
        if (!lock || stale) {
          if (stale) this.removeRaw(this.lockKey(lng, ns));
          resolve(undefined);
          return;
        }

        if (Date.now() - started >= this.options.lockTimeout) {
          resolve(undefined);
          return;
        }

        setTimeout(check, this.options.pollInterval);
      };

      check();
    });
  }
}

export const createLanguagePackCache = (options = {}) => {
  const configured =
    options.languagePackCache !== undefined ? options.languagePackCache : options.cache;
  if (configured === false) return undefined;

  const cacheOptions = configured && typeof configured === 'object' ? configured : {};
  if (cacheOptions.enabled === false) return undefined;

  const cache = new LanguagePackCache(cacheOptions);
  return cache.enabled ? cache : undefined;
};

export default LanguagePackCache;
