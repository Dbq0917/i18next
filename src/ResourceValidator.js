import baseLogger from './logger.js';
import { isString, regexEscape } from './utils.js';

const defaultIgnoreBranches = (key) => /(^|[\s([{<])(https?:|www\.|mailto:|tel:)/i.test(key);

// Build the matcher for interpolation placeholders once per validator, mirroring Interpolator:
// the same prefix/suffix (default `{{` / `}}`) and a non-greedy body, so `{{name}}` yields `name`.
const buildPlaceholderRegExp = (prefix, suffix) =>
  new RegExp(`${regexEscape(prefix)}(.+?)${regexEscape(suffix)}`, 'g');

// A variable name as the runtime sees it: i18next trims whitespace and takes the part before the
// format separator (default `,`) as the actual data key.
const variableNameOf = (body, formatSeparator) => {
  const formatted = body.split(formatSeparator)[0].trim();
  // an unescaped `{{- name}}` still interpolates the same variable; strip the unescape prefix
  return formatted.replace(/^-\s*/, '');
};

// Only plain objects (and arrays of strings) hold translatable text. Numbers/booleans/null are
// resource values i18next can return but carry no placeholders to compare.
const traverseBundle = (bundle, parentKey, visit) => {
  if (!bundle || typeof bundle !== 'object') return;
  Object.keys(bundle).forEach((key) => {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return;
    const value = bundle[key];
    const fullKey = parentKey ? `${parentKey}.${key}` : key;
    if (isString(value)) {
      visit(fullKey, value);
    } else if (Array.isArray(value)) {
      value.forEach((entry, index) => {
        if (isString(entry)) visit(`${fullKey}[${index}]`, entry);
      });
    } else if (value && typeof value === 'object') {
      traverseBundle(value, fullKey, visit);
    }
  });
};

class ResourceValidator {
  constructor(options = {}, logger = baseLogger) {
    this.logger = logger.create('resourceValidator');
    this.init(options);
  }

  init(options = {}) {
    this.options = options;
    const interpolation = options.interpolation || {};
    this.prefix = interpolation.prefix || '{{';
    this.suffix = interpolation.suffix || '}}';
    this.formatSeparator = interpolation.formatSeparator || ',';
    this.placeholderRegExp = buildPlaceholderRegExp(this.prefix, this.suffix);
    this.placeholderProbe = this.prefix; // a substring probe keeps the no-placeholder path allocation-free
  }

  // The ordered, de-duplicated variable names a single translation string expects.
  extractPlaceholders(str) {
    if (!isString(str) || !str.includes(this.placeholderProbe)) return [];
    const regExp = new RegExp(this.placeholderRegExp);
    const names = [];
    const seen = new Set();
    let match;
    while ((match = regExp.exec(str)) !== null) {
      const name = variableNameOf(match[1], this.formatSeparator);
      if (name && !seen.has(name)) {
        seen.add(name);
        names.push(name);
      }
    }
    return names;
  }

  // Flatten one (lng, ns) bundle into Map<fullKey, string>, reusing the same walk the report uses.
  flattenBundle(bundle) {
    const entries = new Map();
    traverseBundle(bundle, '', (key, value) => {
      if (!entries.has(key)) entries.set(key, value);
    });
    return entries;
  }

  // Run every configured check over the whole store. `data` is a ResourceStore-shaped object:
  // { [lng]: { [ns]: bundle } }. Returns a plain report; nothing is thrown, so callers decide
  // whether a finding blocks the release or only gets logged.
  validate(data, options = {}) {
    const config = { ...this.options, ...options };
    const checks = config.checks || ['placeholders', 'missingKeys', 'extraKeys'];
    const ignoreBranches =
      typeof config.ignoreBranches === 'function' ? config.ignoreBranches : defaultIgnoreBranches;

    const languages = Object.keys(data || {});
    const namespaces = new Set();
    const bundlesByLngNs = new Map();

    languages.forEach((lng) => {
      const lngData = data[lng];
      if (!lngData || typeof lngData !== 'object') return;
      Object.keys(lngData).forEach((ns) => {
        const bundle = lngData[ns];
        if (!bundle || typeof bundle !== 'object') return;
        namespaces.add(ns);
        const flat = this.flattenBundle(bundle);
        bundlesByLngNs.set(`${lng}.${ns}`, { lng, ns, flat });
      });
    });

    const referenceLanguage =
      config.referenceLanguage !== undefined
        ? config.referenceLanguage
        : languages.find((lng) => lng !== 'cimode') || languages[0];

    const issues = [];
    const push = (type, lng, ns, key, message, extra) => {
      issues.push({ type, language: lng, namespace: ns, key, message, ...(extra || {}) });
    };

    namespaces.forEach((ns) => {
      // Every language is a member of every namespace: when a whole bundle is absent the language
      // still has to show up as missing every key, instead of silently dropping out of the check.
      const emptyFlat = new Map();
      const flatOf = (lng) => bundlesByLngNs.get(`${lng}.${ns}`)?.flat || emptyFlat;
      const memberLanguages = languages.filter(
        (lng) => lng !== 'cimode' || bundlesByLngNs.has(`${lng}.${ns}`),
      );
      if (!memberLanguages.some((lng) => bundlesByLngNs.has(`${lng}.${ns}`))) return;

      const referenceLng = memberLanguages.includes(referenceLanguage)
        ? referenceLanguage
        : memberLanguages.find((lng) => bundlesByLngNs.has(`${lng}.${ns}`));

      // The key universe of a namespace is the union of every language: a key present only in a
      // translation (and missing in the reference) is still a missing-key finding against it.
      const allKeys = new Set();
      memberLanguages.forEach((lng) => flatOf(lng).forEach((_, key) => allKeys.add(key)));

      allKeys.forEach((key) => {
        if (ignoreBranches(key)) return;

        const referenceFlat = flatOf(referenceLng);
        const referenceValue = referenceFlat.get(key);
        // The reference placeholder list is computed once per key and reused for every language,
        // instead of rebuilding Sets inside the language loop (that allocation dominated runtime).
        const expected =
          checks.includes('placeholders') && referenceValue !== undefined
            ? this.extractPlaceholders(referenceValue)
            : null;

        if (checks.includes('missingKeys')) {
          memberLanguages.forEach((lng) => {
            if (!flatOf(lng).has(key)) {
              push(
                'missingKey',
                lng,
                ns,
                key,
                `missing translation for key '${key}' in language '${lng}'` +
                  ` (present in ${referenceLng})`,
                { referenceLanguage: referenceLng },
              );
            }
          });
        }

        if (checks.includes('extraKeys') && referenceValue === undefined) {
          // The key exists in translations but not in the reference language: it will surface as a
          // raw key in the reference UI, which is the same class of defect as a missing translation.
          memberLanguages.forEach((lng) => {
            if (lng === referenceLng) return;
            if (!flatOf(lng).has(key)) return;
            push(
              'extraKey',
              lng,
              ns,
              key,
              `key '${key}' exists in '${lng}' but not in reference language '${referenceLng}'`,
              { referenceLanguage: referenceLng },
            );
          });
        }

        if (checks.includes('placeholders')) {
          memberLanguages.forEach((lng) => {
            if (expected === null || lng === referenceLng) return;
            const value = flatOf(lng).get(key);
            if (value === undefined) return;
            const actual = this.extractPlaceholders(value);
            // Linear membership on tiny arrays (a string rarely holds more than a handful of
            // placeholders); both lists are already de-duplicated, so this avoids two Sets per key.
            const missing = expected.filter((name) => !actual.includes(name));
            const extra = actual.filter((name) => !expected.includes(name));
            if (missing.length || extra.length) {
              push(
                'placeholderMismatch',
                lng,
                ns,
                key,
                `placeholder mismatch for key '${key}' in language '${lng}': ` +
                  (missing.length
                    ? `missing ${missing.map((name) => `${this.prefix}${name}${this.suffix}`).join(', ')}`
                    : '') +
                  (missing.length && extra.length ? '; ' : '') +
                  (extra.length
                    ? `unexpected ${extra.map((name) => `${this.prefix}${name}${this.suffix}`).join(', ')}`
                    : ''),
                {
                  referenceLanguage: referenceLng,
                  expected: expected.slice(),
                  actual,
                  missing,
                  extra,
                },
              );
            }
          });
        }
      });
    });

    const missingByLanguage = {};
    const issuesByType = {};
    issues.forEach((issue) => {
      issuesByType[issue.type] = (issuesByType[issue.type] || 0) + 1;
      if (issue.type === 'missingKey') {
        missingByLanguage[issue.language] = (missingByLanguage[issue.language] || 0) + 1;
      }
    });

    return {
      ok: issues.length === 0,
      languages,
      namespaces: Array.from(namespaces),
      referenceLanguage,
      checkedKeys: this.countCheckedKeys(bundlesByLngNs),
      issues,
      summary: {
        total: issues.length,
        byType: issuesByType,
        missingByLanguage,
      },
    };
  }

  countCheckedKeys(bundlesByLngNs) {
    const keys = new Set();
    bundlesByLngNs.forEach(({ ns, flat }) => {
      flat.forEach((_, key) => keys.add(`${ns}:${key}`));
    });
    return keys.size;
  }
}

export default ResourceValidator;
