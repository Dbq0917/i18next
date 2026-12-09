import { describe, it, expect } from 'vitest';
import i18next from '../../src/i18next.js';

const goodResources = {
  en: { translation: { welcome: 'Hello {{name}}', save: 'Save' } },
  de: { translation: { welcome: 'Hallo {{name}}', save: 'Speichern' } },
};

const brokenResources = {
  en: { translation: { welcome: 'Hello {{name}}', save: 'Save', onlyEn: 'x' } },
  de: { translation: { welcome: 'Hallo {{nam}}', save: 'Speichern' } },
};

describe('i18next resource validation', () => {
  it('does nothing when validation is not configured', async () => {
    const instance = i18next.createInstance();
    await instance.init({ lng: 'en', resources: goodResources });
    expect(instance.services.resourceValidator).toBeUndefined();
    expect(instance.lastValidationReport).toBeUndefined();
    // validation still available on demand without pre-enabling it
    const report = instance.validateResources();
    expect(report.ok).toBe(true);
  });

  it('emits a validation event and warns instead of throwing in log mode', async () => {
    const instance = i18next.createInstance();
    const reports = [];
    instance.on('validation', (report) => reports.push(report));
    await instance.init({
      lng: 'en',
      resources: brokenResources,
      validation: { onError: 'log' },
    });
    expect(reports).toHaveLength(1);
    expect(reports[0].ok).toBe(false);
    expect(instance.lastValidationReport.summary.total).toEqual(2);
    // translations keep working: validation observes, it does not alter the store
    expect(instance.t('welcome', { name: 'Ann' })).to.equal('Hello Ann');
  });

  it('rejects init in throw mode and attaches the report', async () => {
    const instance = i18next.createInstance();
    await expect(
      instance.init({
        lng: 'en',
        resources: brokenResources,
        validation: { onError: 'throw' },
      }),
    ).rejects.toThrow(/resource validation failed/);
    expect(instance.lastValidationReport.ok).toEqual(false);
  });

  it('resolves in throw mode when the resources are clean', async () => {
    const instance = i18next.createInstance();
    await instance.init({
      lng: 'en',
      resources: goodResources,
      validation: { onError: 'throw' },
    });
    expect(instance.lastValidationReport.ok).toBe(true);
  });

  it('passes init callback an error in throw mode', async () => {
    const instance = i18next.createInstance();
    const [err] = await new Promise((resolve) => {
      instance.init(
        {
          lng: 'en',
          resources: brokenResources,
          validation: { onError: 'throw' },
          initAsync: false,
        },
        (...args) => resolve(args),
      );
    });
    expect(err).toBeInstanceOf(Error);
  });

  it('re-validates after backend-loaded bundles arrive', async () => {
    const instance = i18next.createInstance();
    const reports = [];
    const backend = {
      type: 'backend',
      init() {},
      read(lng, ns, callback) {
        callback(null, { welcome: 'Hallo {{nam}}' });
      },
    };
    instance.on('validation', (report) => reports.push(report));
    await instance.use(backend).init({
      lng: 'en',
      fallbackLng: 'en',
      supportedLngs: ['en', 'de'],
      partialBundledLanguages: true,
      ns: ['translation'],
      resources: {
        en: { translation: { welcome: 'Hello {{name}}' } },
      },
      validation: {},
    });
    const before = reports.length;
    await instance.loadLanguages(['de']);
    expect(reports.length).toBeGreaterThan(0);
    expect(reports.length).toBeGreaterThan(before);
    expect(reports.at(-1).ok).toEqual(false);
    expect(
      reports
        .at(-1)
        .issues.some((issue) => issue.language === 'de' && issue.type === 'placeholderMismatch'),
    ).toEqual(true);
  });

  it('accepts legacy resource files unchanged and merges them with new ones', async () => {
    const legacy = {
      en: { translation: { oldKey: 'legacy {{who}}' } },
      de: { translation: { oldKey: 'legacy-de {{who}}' } },
    };
    const instance = i18next.createInstance();
    await instance.init({
      lng: 'en',
      resources: legacy,
      validation: {},
    });
    instance.addResourceBundle('en', 'translation', { newKey: 'new {{what}}' }, true, true);
    instance.addResourceBundle('de', 'translation', { newKey: 'new-de {{what}}' }, true, true);
    const report = instance.validateResources();
    expect(report.ok).toBe(true);
    expect(instance.t('oldKey', { who: 'x' })).to.equal('legacy x');
    expect(instance.t('newKey', { what: 'y' })).to.equal('new y');
  });

  it('registers the loaded listener only once across repeated init calls', async () => {
    const instance = i18next.createInstance();
    await instance.init({
      lng: 'en',
      resources: goodResources,
      validation: {},
    });
    await instance.init({
      lng: 'en',
      resources: goodResources,
      validation: {},
    });
    const reports = [];
    instance.on('validation', (report) => reports.push(report));
    instance.emit('loaded', { en: { translation: true } });
    expect(reports).toHaveLength(1);
  });

  it('does not run validation on cloned instances', async () => {
    const parent = i18next.createInstance();
    await parent.init({
      lng: 'en',
      resources: goodResources,
      validation: { onError: 'throw' },
    });
    const clone = parent.cloneInstance({ lng: 'de' });
    // clones share the parent's services reference, but never trigger validation themselves
    expect(clone.options.isClone).toEqual(true);
    expect(clone.lastValidationReport).toBeUndefined();
    expect(clone.runResourceValidation()).toBeNull();
  });
});
