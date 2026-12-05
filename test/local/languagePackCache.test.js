import { describe, it, expect, vi } from 'vitest';
import i18next from '../../src/i18next.js';
import LanguagePackCache from '../../src/LanguagePackCache.js';

const createStorage = () => {
  const data = new Map();
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
    key: (index) => Array.from(data.keys())[index] ?? null,
    get length() {
      return data.size;
    },
  };
};

const createBackend = (data, delay = 0) => ({
  type: 'backend',
  callbackApi: true,
  reads: [],
  read(lng, ns, callback) {
    this.reads.push(`${lng}|${ns}`);
    setTimeout(() => callback(null, data), delay);
  },
});

const init = async (backend, store, options = {}) => {
  const instance = i18next.createInstance().use(backend);
  await instance.init({
    lng: 'en',
    fallbackLng: false,
    languagePackCache: { store },
    ...options,
  });
  return instance;
};

describe('language pack cache', () => {
  it('enables the cache automatically when localStorage is available', async () => {
    const store = createStorage();
    vi.stubGlobal('localStorage', store);
    try {
      const firstBackend = createBackend({ hello: 'world' });
      const first = i18next.createInstance().use(firstBackend);
      await first.init({ lng: 'en', fallbackLng: false });
      expect(first.t('hello')).toBe('world');

      const secondBackend = createBackend({ hello: 'network' });
      const second = i18next.createInstance().use(secondBackend);
      await second.init({ lng: 'en', fallbackLng: false });
      expect(second.t('hello')).toBe('world');
      expect(secondBackend.reads).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('hydrates a new instance from local storage without another backend read', async () => {
    const store = createStorage();
    const firstBackend = createBackend({ hello: 'world' });
    const first = await init(firstBackend, store);
    expect(first.t('hello')).toBe('world');
    expect(firstBackend.reads).toEqual(['en|translation']);

    const secondBackend = createBackend({ hello: 'network' });
    const second = await init(secondBackend, store);
    expect(second.t('hello')).toBe('world');
    expect(secondBackend.reads).toEqual([]);
  });

  it('loads preloaded languages from cache on startup', async () => {
    const store = createStorage();
    const firstBackend = createBackend({ hello: 'world' });
    await init(firstBackend, store, { preload: ['de', 'fr'] });
    expect(firstBackend.reads.sort()).toEqual([
      'de|translation',
      'en|translation',
      'fr|translation',
    ]);

    const secondBackend = createBackend({ hello: 'network' });
    const second = await init(secondBackend, store, { preload: ['de', 'fr'] });
    expect(secondBackend.reads).toEqual([]);
    expect(second.getResourceBundle('de', 'translation')).toEqual({ hello: 'world' });
    expect(second.getResourceBundle('fr', 'translation')).toEqual({ hello: 'world' });
  });

  it('serializes concurrent loads in different tabs', async () => {
    const store = createStorage();
    const backend = createBackend({ hello: 'world' }, 100);

    const [first, second] = await Promise.all([init(backend, store), init(backend, store)]);

    expect(backend.reads).toEqual(['en|translation']);
    expect(first.t('hello')).toBe('world');
    expect(second.t('hello')).toBe('world');
  });

  it('rejects a hand-edited cache entry and fetches a clean bundle', async () => {
    const store = createStorage();
    await init(createBackend({ hello: 'world' }), store);

    const cache = new LanguagePackCache({ store });
    const key = cache.key('en', 'translation');
    const entry = JSON.parse(store.getItem(key));
    entry.data.hello = '';
    store.setItem(key, JSON.stringify(entry));

    const backend = createBackend({ hello: 'from backend' });
    const instance = await init(backend, store);
    expect(instance.t('hello')).toBe('from backend');
    expect(backend.reads).toEqual(['en|translation']);
    expect(JSON.parse(store.getItem(key)).data).toEqual({ hello: 'from backend' });
  });

  it('does not use a cache entry from an older language pack version', async () => {
    const store = createStorage();
    await init(createBackend({ hello: 'old words' }), store, {
      languagePackCache: { store, version: 1 },
    });

    const backend = createBackend({ hello: 'new words' });
    const instance = await init(backend, store, {
      languagePackCache: { store, version: 2 },
    });
    expect(instance.t('hello')).toBe('new words');
    expect(backend.reads).toEqual(['en|translation']);
  });

  it('reloadResources() bypasses local storage and writes the fresh bundle back', async () => {
    const store = createStorage();
    await init(createBackend({ hello: 'old words' }), store);

    const backend = createBackend({ hello: 'new words' });
    const instance = await init(backend, store);
    expect(instance.t('hello')).toBe('old words');
    expect(backend.reads).toEqual([]);

    await instance.reloadResources(['en']);
    expect(backend.reads).toEqual(['en|translation']);
    expect(instance.t('hello')).toBe('new words');

    const freshBackend = createBackend({ hello: 'network' });
    const fresh = await init(freshBackend, store);
    expect(fresh.t('hello')).toBe('new words');
    expect(freshBackend.reads).toEqual([]);
  });

  it('forceRefresh ignores the cached bundle and stores the replacement', async () => {
    const store = createStorage();
    await init(createBackend({ hello: 'old words' }), store);

    const backend = createBackend({ hello: 'new words' });
    const instance = await init(backend, store, {
      languagePackCache: { store, forceRefresh: true },
    });
    expect(instance.t('hello')).toBe('new words');
    expect(backend.reads).toEqual(['en|translation']);

    const freshBackend = createBackend({ hello: 'network' });
    const fresh = await init(freshBackend, store);
    expect(fresh.t('hello')).toBe('new words');
    expect(freshBackend.reads).toEqual([]);
  });
});
