import { describe, it, expect, beforeEach } from 'vitest';
import ResourceValidator from '../../src/ResourceValidator.js';

const buildResources = () => ({
  en: {
    translation: {
      welcome: 'Hello {{name}}, you have {{count}} messages',
      save: 'Save',
      onlyInEnglish: 'english only',
      nested: { deep: 'Deep {{value}}' },
      list: ['one {{x}}', 'two'],
      url: 'Visit https://example.com/{{slug}} today',
    },
  },
  de: {
    translation: {
      // typo: {{nam}} instead of {{name}} -> missing + unexpected at once
      welcome: 'Hallo {{nam}}, du hast {{count}} Nachrichten',
      save: 'Speichern',
      nested: { deep: 'Tief {{value}} und {{extra}}' },
      list: ['eins {{x}}', 'zwei'],
      url: 'Besuche https://example.com/{{slug}} heute',
    },
  },
  ja: {
    translation: {
      welcome: 'こんにちは {{name}}、{{count}}件のメッセージ',
      save: '保存',
      onlyInEnglish: '英語のみ',
      nested: { deep: '深い {{value}}' },
      list: ['1つ {{x}}', '2つ'],
      url: 'https://example.com/{{slug}} をご覧ください',
    },
  },
});

describe('ResourceValidator', () => {
  let validator;

  beforeEach(() => {
    validator = new ResourceValidator({});
  });

  describe('extractPlaceholders', () => {
    it('extracts ordered unique variable names', () => {
      expect(validator.extractPlaceholders('{{a}} {{b}} {{a}}')).toEqual(['a', 'b']);
    });

    it('returns an empty array when there is no placeholder', () => {
      expect(validator.extractPlaceholders('plain text')).toEqual([]);
      expect(validator.extractPlaceholders('')).toEqual([]);
      expect(validator.extractPlaceholders(null)).toEqual([]);
    });

    it('strips whitespace, formatters and the unescape prefix', () => {
      expect(validator.extractPlaceholders('{{ name }}')).toEqual(['name']);
      expect(validator.extractPlaceholders('{{date, datetime}}')).toEqual(['date']);
      expect(validator.extractPlaceholders('{{- raw }}')).toEqual(['raw']);
    });

    it('honours custom interpolation prefix and suffix', () => {
      const custom = new ResourceValidator({
        interpolation: { prefix: '__', suffix: '__' },
      });
      expect(custom.extractPlaceholders('__name__ / {{name}}')).toEqual(['name']);
    });
  });

  describe('validate', () => {
    it('reports a placeholder typo with the key, language and both sides', () => {
      const report = validator.validate(buildResources());
      const mismatch = report.issues.find(
        (issue) => issue.type === 'placeholderMismatch' && issue.key === 'welcome',
      );
      expect(mismatch.language).to.equal('de');
      expect(mismatch.missing).toEqual(['name']);
      expect(mismatch.extra).toEqual(['nam']);
      expect(mismatch.message).toContain('{{name}}');
      expect(mismatch.message).toContain('{{nam}}');
    });

    it('reports an extra placeholder added by a translation', () => {
      const report = validator.validate(buildResources());
      const mismatch = report.issues.find(
        (issue) => issue.type === 'placeholderMismatch' && issue.key === 'nested.deep',
      );
      expect(mismatch.language).to.equal('de');
      expect(mismatch.missing).toEqual([]);
      expect(mismatch.extra).toEqual(['extra']);
    });

    it('flags every language missing a key and summarises per language', () => {
      const report = validator.validate(buildResources());
      const missing = report.issues.filter((issue) => issue.type === 'missingKey');
      expect(missing).toHaveLength(1);
      expect(missing[0].key).to.equal('onlyInEnglish');
      expect(missing[0].language).to.equal('de');
      expect(report.summary.missingByLanguage).toEqual({ de: 1 });
    });

    it('walks nested objects and string arrays using full dotted keys', () => {
      const report = validator.validate(buildResources());
      expect(report.checkedKeys).toEqual(7);
      expect(report.issues.some((issue) => issue.key === 'nested.deep')).toBe(true);
      expect(validator.extractPlaceholders(buildResources().en.translation.list[0])).toEqual(['x']);
    });

    it('skips URL-only keys by default but still checks them when configured', () => {
      const withDefault = validator.validate(buildResources());
      expect(withDefault.issues.some((issue) => issue.key === 'url')).toBe(false);

      const urlResources = {
        en: { translation: { url: 'Visit https://example.com/{{slug}} today' } },
        de: { translation: { url: 'Besuche https://example.com/{{slug}} heute' } },
      };
      const noIgnore = new ResourceValidator({ ignoreBranches: () => false });
      expect(noIgnore.validate(urlResources).ok).toBe(true);

      urlResources.de.translation.url = 'Besuche {{wrong}}';
      const brokenReport = noIgnore.validate(urlResources);
      expect(
        brokenReport.issues.some(
          (issue) => issue.key === 'url' && issue.type === 'placeholderMismatch',
        ),
      ).toBe(true);
    });

    it('returns ok and no issues for a complete, placeholder-consistent store', () => {
      const resources = buildResources();
      delete resources.en.translation.onlyInEnglish;
      delete resources.ja.translation.onlyInEnglish;
      resources.de.translation.welcome = 'Hallo {{name}}, du hast {{count}} Nachrichten';
      resources.de.translation.nested = { deep: 'Tief {{value}}' };
      const report = validator.validate(resources);
      expect(report.ok).toBe(true);
      expect(report.issues).toEqual([]);
      expect(report.referenceLanguage).to.equal('en');
    });

    it('supports a custom reference language', () => {
      const report = validator.validate(buildResources(), { referenceLanguage: 'ja' });
      const mismatch = report.issues.find((issue) => issue.type === 'placeholderMismatch');
      expect(mismatch.referenceLanguage).to.equal('ja');
    });

    it('can disable individual checks', () => {
      const report = validator.validate(buildResources(), {
        checks: ['placeholders'],
      });
      expect(report.issues.some((issue) => issue.type === 'missingKey')).toBe(false);
      expect(report.issues.some((issue) => issue.type === 'placeholderMismatch')).toBe(true);
    });

    it('handles multiple namespaces independently', () => {
      const resources = {
        en: {
          translation: { a: 'A {{x}}' },
          common: { ok: 'OK' },
        },
        de: {
          translation: { a: 'A {{y}}' },
        },
      };
      const report = validator.validate(resources);
      expect(report.namespaces).toEqual(['translation', 'common']);
      expect(
        report.issues.some((issue) => issue.namespace === 'common' && issue.type === 'missingKey'),
      ).toBe(true);
      expect(
        report.issues.some(
          (issue) => issue.namespace === 'translation' && issue.type === 'placeholderMismatch',
        ),
      ).toBe(true);
    });

    it('reports a key existing only in translations as an extraKey', () => {
      const resources = {
        en: { translation: { keep: 'keep' } },
        de: { translation: { keep: 'behalten', ghost: 'Geist' } },
      };
      const report = validator.validate(resources);
      const extra = report.issues.find((issue) => issue.type === 'extraKey');
      expect(extra.key).to.equal('ghost');
      expect(extra.language).to.equal('de');
    });

    it('handles empty input without throwing', () => {
      expect(validator.validate({}).ok).toBe(true);
      expect(validator.validate(null).ok).toBe(true);
    });
  });
});
