import ResourceValidator from './src/ResourceValidator.js';
import i18next from './src/index.js';

const LANGUAGES = ['en', 'de', 'ja', 'fr', 'es', 'it', 'pt', 'ru', 'zh', 'ko', 'ar', 'nl'];
const KEYS_PER_NS = 8400; // 12 languages * 8400 ~= 100k string entries

const buildStore = () => {
  const data = {};
  LANGUAGES.forEach((lng, lngIndex) => {
    const bundle = {};
    for (let i = 0; i < KEYS_PER_NS; i += 1) {
      const section = i % 20;
      const key = `section${section}.entry${i}`;
      const path = key.split('.');
      let node = bundle;
      for (let p = 0; p < path.length - 1; p += 1) {
        node[path[p]] = node[path[p]] || {};
        node = node[path[p]];
      }
      // every 50th key carries placeholders; one language intentionally breaks a handful
      const broken = lngIndex === 1 && i % 997 === 0;
      node[path[path.length - 1]] =
        i % 50 === 0
          ? broken
            ? `${lng} {{nam}} ${i}`
            : `${lng} {{name}} ({{count}}) ${i}`
          : `${lng} translation ${i}`;
    }
    data[lng] = { translation: bundle };
  });
  return data;
};

const countStrings = (data) => {
  let total = 0;
  const walk = (node) => {
    Object.values(node).forEach((value) => {
      if (typeof value === 'string') total += 1;
      else if (value && typeof value === 'object') walk(value);
    });
  };
  Object.values(data).forEach((lng) => Object.values(lng).forEach(walk));
  return total;
};

const data = buildStore();
const totalStrings = countStrings(data);
const validator = new ResourceValidator({});

// warm up (JIT, regexp, map allocations)
validator.validate(data);

const runs = 20;
const times = [];
let report;
for (let r = 0; r < runs; r += 1) {
  const start = performance.now();
  report = validator.validate(data);
  times.push(performance.now() - start);
}
times.sort((a, b) => a - b);
const avg = times.reduce((sum, t) => sum + t, 0) / times.length;

console.log('--- validation benchmark ---');
console.log(`string entries: ${totalStrings}`);
console.log(`distinct keys: ${report.checkedKeys}`);
console.log(`languages: ${report.languages.length}`);
console.log(`issues found: ${report.summary.total} (expected > 0)`);
console.log(`median: ${times[Math.floor(runs / 2)].toFixed(2)} ms`);
console.log(`p95:    ${times[Math.floor(runs * 0.95)].toFixed(2)} ms`);
console.log(`avg:    ${avg.toFixed(2)} ms`);
console.log(`budget: 200 ms -> ${times[Math.floor(runs / 2)] <= 200 ? 'PASS' : 'FAIL'}`);

// language switch cost: validation must not sit on the t() hot path
const instance = i18next.createInstance();
await instance.init({
  lng: 'en',
  resources: data,
  // validation deliberately NOT enabled: default runtime path must be unaffected
});
const switches = 100000;
const start = performance.now();
for (let i = 0; i < switches; i += 1) {
  instance.getFixedT(LANGUAGES[i % LANGUAGES.length]);
}
const elapsed = performance.now() - start;
console.log('--- language switch (getFixedT) ---');
console.log(
  `${switches} switches in ${elapsed.toFixed(2)} ms (${(elapsed / switches).toFixed(4)} ms each)`,
);

// Load cost: baseline is a fresh ResourceStore build over the full 100k-entry payload (what an app
// pays to ingest the files); the validated run adds the single one-time traversal on top.
import ResourceStore from './src/ResourceStore.js';

const measureStoreBuild = () => {
  const t0 = performance.now();
  // deep clone via JSON to mirror parsing fresh resource files rather than reusing live references
  const fresh = JSON.parse(JSON.stringify(data));
  const store = new ResourceStore(fresh, { ns: ['translation'], defaultNS: 'translation' });
  return { ms: performance.now() - t0, store };
};
for (let i = 0; i < 5; i += 1) measureStoreBuild();
const builds = Array.from({ length: 10 }, () => measureStoreBuild().ms).sort((a, b) => a - b);
const buildMedian = builds[5];

const measureValidatedLoad = () => {
  const t0 = performance.now();
  const { store } = measureStoreBuild();
  validator.validate(store.data);
  return performance.now() - t0;
};
for (let i = 0; i < 5; i += 1) measureValidatedLoad();
const loads = Array.from({ length: 10 }, () => measureValidatedLoad()).sort((a, b) => a - b);
const loadMedian = loads[5];

console.log('--- one-time load cost (100k entries) ---');
console.log(`resource ingestion only:   ${buildMedian.toFixed(2)} ms`);
console.log(`ingestion + validation:    ${loadMedian.toFixed(2)} ms`);
console.log(
  `validation share of load:  ${(((loadMedian - buildMedian) / buildMedian) * 100).toFixed(1)}% ` +
    `(budget: validation adds at most ~40%)`,
);
