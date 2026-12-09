export const isString = (obj) => typeof obj === 'string';

// http://lea.verou.me/2016/12/resolve-promises-externally-with-this-one-weird-trick/
export const defer = () => {
  let res;
  let rej;

  const promise = new Promise((resolve, reject) => {
    res = resolve;
    rej = reject;
  });

  promise.resolve = res;
  promise.reject = rej;

  return promise;
};

export const makeString = (object) => {
  if (object == null) return '';
  return String(object);
};

// The shape of a language code that i18next accepts from outside (lng, changeLanguage, detectors) unless it is
// configured; other codes are refused. Not a BCP 47 check: 'en_US', 'zh_Hant_TW', 'sr@latin' and 'de_DE.UTF-8' pass; markup, slashes, spaces,
// '..', prototype keys and codes over 128 characters do not. Exported for plugins (detectors, backends, middleware).
export const isSafeLanguageCode = (code) =>
  isString(code) &&
  /^[A-Za-z0-9_@.-]{1,128}$/.test(code) &&
  !code.includes('..') &&
  !['__proto__', 'constructor', 'prototype'].includes(code);

// A plugin declares its calling convention with `callbackApi` (instance or static property):
// true for callbacks, false for promises (or sync values), undefined to have it guessed from Function.length
export const callbackApiOf = (plugin) => plugin?.callbackApi ?? plugin?.constructor?.callbackApi;

export const copy = (a, s, t) => {
  a.forEach((m) => {
    if (s[m]) t[m] = s[m];
  });
};

// We extract out the RegExp definition to improve performance with React Native Android, which has poor RegExp
// initialization performance
const lastOfPathSeparatorRegExp = /###/g;

const cleanKey = (key) =>
  key && key.includes('###') ? key.replace(lastOfPathSeparatorRegExp, '.') : key;

// only objects (and functions) hold keys: a string, number or boolean below a key ends the path,
// so setPath keeps the rest flat instead of throwing on the primitive
const canNotTraverseDeeper = (object) =>
  !object || (typeof object !== 'object' && typeof object !== 'function');

const getLastOfPath = (object, path, Empty) => {
  const stack = !isString(path) ? path : path.split('.');
  let stackIndex = 0;
  // iterate through the stack, but leave the last item
  while (stackIndex < stack.length - 1) {
    if (canNotTraverseDeeper(object)) return {};

    const key = cleanKey(stack[stackIndex]);
    if (!object[key] && Empty) object[key] = new Empty();
    // prevent prototype pollution
    if (Object.prototype.hasOwnProperty.call(object, key)) {
      object = object[key];
    } else {
      object = {};
    }
    ++stackIndex;
  }

  if (canNotTraverseDeeper(object)) return {};
  return {
    obj: object,
    k: cleanKey(stack[stackIndex]),
  };
};

export const setPath = (object, path, newValue) => {
  const { obj, k } = getLastOfPath(object, path, Object);
  // an array's length takes no value (`Invalid array length`): such a key stays flat too
  if ((obj !== undefined && !(Array.isArray(obj) && k === 'length')) || path.length === 1) {
    obj[k] = newValue;
    return;
  }

  let e = path[path.length - 1];
  let p = path.slice(0, path.length - 1);
  let last = getLastOfPath(object, p, Object);
  while (last.obj === undefined && p.length) {
    e = `${p[p.length - 1]}.${e}`;
    p = p.slice(0, p.length - 1);
    last = getLastOfPath(object, p, Object);
    if (last?.obj && typeof last.obj[`${last.k}.${e}`] !== 'undefined') {
      last.obj = undefined;
    }
  }
  last.obj[`${last.k}.${e}`] = newValue;
};

export const pushPath = (object, path, newValue, concat) => {
  const { obj, k } = getLastOfPath(object, path, Object);

  // own keys only: a language code from a request can name an inherited property (`hasOwnProperty`)
  if (!Object.prototype.hasOwnProperty.call(obj, k) || !obj[k]) obj[k] = [];
  if (concat) obj[k] = obj[k].concat(newValue);
  if (!concat) obj[k].push(newValue);
};

export const getPath = (object, path) => {
  const { obj, k } = getLastOfPath(object, path);

  if (!obj) return undefined;
  if (!Object.prototype.hasOwnProperty.call(obj, k)) return undefined;
  return obj[k];
};

export const getPathWithDefaults = (data, defaultData, key) => {
  const value = getPath(data, key);
  if (value !== undefined) {
    return value;
  }
  // Fallback to default values
  return getPath(defaultData, key);
};

const isLeaf = (value) => value === null || typeof value !== 'object' || value instanceof String;

export const deepExtend = (target, source, overwrite) => {
  for (const prop in source) {
    if (prop !== '__proto__' && prop !== 'constructor') {
      if (Object.prototype.hasOwnProperty.call(target, prop)) {
        // If we reached a leaf (string, number, boolean or null) in target or source then replace with source or skip depending on the 'overwrite' switch
        if (isLeaf(target[prop]) || isLeaf(source[prop])) {
          if (overwrite) target[prop] = source[prop];
        } else {
          deepExtend(target[prop], source[prop], overwrite);
        }
      } else {
        target[prop] = source[prop];
      }
    }
  }
  return target;
};

export const regexEscape = (str) =>
  /* eslint no-useless-escape: 0 */
  str.replace(/[\-\[\]\/\{\}\(\)\*\+\?\.\\\^\$\|]/g, '\\$&');

const _entityMap = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export const escape = (data) => {
  if (isString(data)) {
    return data.replace(/[&<>"']/g, (s) => _entityMap[s]);
  }

  return data;
};

/**
 * This is a reusable regular expression cache class. Given a certain maximum number of regular expressions we're
 * allowed to store in the cache, it provides a way to avoid recreating regular expression objects over and over.
 * When it needs to evict something, it evicts the oldest one.
 */
class RegExpCache {
  constructor(capacity) {
    this.capacity = capacity;
    this.regExpMap = new Map();
    // Since our capacity tends to be fairly small, `.shift()` will be fairly quick despite being O(n). We just use a
    // normal array to keep it simple.
    this.regExpQueue = [];
  }

  getRegExp(pattern) {
    const regExpFromCache = this.regExpMap.get(pattern);
    if (regExpFromCache !== undefined) {
      return regExpFromCache;
    }
    const regExpNew = new RegExp(pattern);
    if (this.regExpQueue.length === this.capacity) {
      this.regExpMap.delete(this.regExpQueue.shift());
    }
    this.regExpMap.set(pattern, regExpNew);
    this.regExpQueue.push(pattern);
    return regExpNew;
  }
}

const chars = [' ', ',', '?', '!', ';'];
// We cache RegExps to improve performance with React Native Android, which has poor RegExp initialization performance.
// Capacity of 20 should be plenty, as nsSeparator/keySeparator don't tend to vary much across calls.
const looksLikeObjectPathRegExpCache = new RegExpCache(20);

export const looksLikeObjectPath = (key, nsSeparator, keySeparator) => {
  nsSeparator = nsSeparator || '';
  keySeparator = keySeparator || '';
  const possibleChars = chars.filter((c) => !nsSeparator.includes(c) && !keySeparator.includes(c));
  if (possibleChars.length === 0) return true;
  const r = looksLikeObjectPathRegExpCache.getRegExp(
    `(${possibleChars.map((c) => (c === '?' ? '\\?' : c)).join('|')})`,
  );
  let matched = !r.test(key);
  if (!matched) {
    const ki = key.indexOf(keySeparator);
    if (ki > 0 && !r.test(key.substring(0, ki))) {
      matched = true;
    }
  }
  return matched;
};

/**
 * Given
 *
 * 1. a top level object obj, and
 * 2. a path to a deeply nested string or object within it
 *
 * Find and return that deeply nested string or object. The caveat is that the keys of objects within the nesting chain
 * may contain period characters. Therefore, we need to DFS and explore all possible keys at each step until we find the
 * deeply nested string or object.
 */
export const deepFind = (obj, path, keySeparator = '.') => {
  if (!obj) return undefined;
  if (obj[path]) {
    if (!Object.prototype.hasOwnProperty.call(obj, path)) return undefined;
    return obj[path];
  }
  // keySeparator: false means flat keys only, there is nothing to split (not even at the text 'false')
  if (!keySeparator) {
    return Object.prototype.hasOwnProperty.call(obj, path) ? obj[path] : undefined;
  }
  const tokens = path.split(keySeparator);
  let current = obj;
  for (let i = 0; i < tokens.length;) {
    if (!current || typeof current !== 'object') {
      return undefined;
    }
    let next;
    let nextPath = '';
    for (let j = i; j < tokens.length; ++j) {
      if (j !== i) {
        nextPath += keySeparator;
      }
      nextPath += tokens[j];
      next = current[nextPath];
      // like the top-level lookup above, don't resolve to built-in methods such as
      // `constructor` or `toString`, which would be printed as function source,
      // and don't walk into the prototype via `__proto__`
      if (
        (typeof next === 'function' || nextPath === '__proto__') &&
        !Object.prototype.hasOwnProperty.call(current, nextPath)
      ) {
        next = undefined;
      }
      if (next !== undefined) {
        if (['string', 'number', 'boolean'].includes(typeof next) && j < tokens.length - 1) {
          continue;
        }
        i += j - i + 1;
        break;
      }
    }
    current = next;
  }
  return current;
};

export const getCleanedCode = (code) => code?.replace(/_/g, '-');

const numberSeparatorCache = new Map();
const numberSeparatorCacheLimit = 1000;

const nonLatinDigits = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
  '０': '0',
  '１': '1',
  '２': '2',
  '３': '3',
  '４': '4',
  '５': '5',
  '６': '6',
  '７': '7',
  '８': '8',
  '９': '9',
};

const normalizedDigit = (char) => (char >= '0' && char <= '9' ? char : nonLatinDigits[char]);

const isNumberGroupingCharacter = (char, group) =>
  char === group ||
  char === ' ' ||
  char === '\u00a0' ||
  char === '\u2007' ||
  char === '\u2009' ||
  char === '\u202f' ||
  char === '\u205f' ||
  char === "'" ||
  char === '’';

const getNumberSeparators = (lng) => {
  const cleanedCode = getCleanedCode(lng);
  let separators = numberSeparatorCache.get(cleanedCode);
  if (separators) return separators;

  let decimal = '.';
  let group = ',';
  try {
    const parts = new Intl.NumberFormat(cleanedCode, { useGrouping: true }).formatToParts(
      1234567.89,
    );
    for (let i = 0; i < parts.length; i++) {
      if (parts[i].type === 'decimal') decimal = parts[i].value;
      if (parts[i].type === 'group') group = parts[i].value;
    }
  } catch {
    // an unsupported locale is handled by the formatter itself
  }

  separators = { decimal, group };
  if (numberSeparatorCache.size >= numberSeparatorCacheLimit) {
    numberSeparatorCache.delete(numberSeparatorCache.keys().next().value);
  }
  numberSeparatorCache.set(cleanedCode, separators);
  return separators;
};

const normalizeNumberWithLocaleSeparators = (value, decimal, group) => {
  let normalized = '';
  let foundDecimal = false;

  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    const digit = normalizedDigit(char);
    if (digit !== undefined) {
      normalized += digit;
    } else if (char === decimal) {
      if (foundDecimal) return undefined;
      foundDecimal = true;
      normalized += '.';
    } else if (!isNumberGroupingCharacter(char, group)) {
      return undefined;
    }
  }

  return normalized && normalized !== '.' ? normalized : undefined;
};

const normalizeNumberWithAnySeparators = (value, group) => {
  const lastDot = value.lastIndexOf('.');
  const lastComma = value.lastIndexOf(',');
  let decimal;
  if (lastDot !== -1 && lastComma !== -1) decimal = lastDot > lastComma ? '.' : ',';
  else if (lastDot !== -1) decimal = '.';
  else if (lastComma !== -1) decimal = ',';
  else return undefined;
  if (value.split(decimal).length !== 2) return undefined;

  let normalized = '';
  let foundDecimal = false;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    const digit = normalizedDigit(char);
    if (digit !== undefined) {
      normalized += digit;
    } else if (char === decimal) {
      if (foundDecimal) return undefined;
      foundDecimal = true;
      normalized += '.';
    } else if (char === '.' || char === ',' || isNumberGroupingCharacter(char, group)) {
      continue;
    } else {
      return undefined;
    }
  }

  return normalized && normalized !== '.' ? normalized : undefined;
};

const groupingSeparatorLooksLikeDecimal = (value, decimal, group) => {
  if (decimal === group) return false;
  const otherSeparator = decimal === '.' ? ',' : decimal === ',' ? '.' : undefined;
  if (!otherSeparator || otherSeparator !== group || value.includes(decimal)) return false;
  if (value.split(otherSeparator).length !== 2) return false;
  const fraction = value.slice(value.lastIndexOf(otherSeparator) + 1);
  return fraction.length > 0 && fraction.length !== 3;
};

const integerFromString = (value) => {
  const number = Number(value);
  if (Number.isSafeInteger(number)) return number;
  try {
    return BigInt(value);
  } catch {
    return undefined;
  }
};

const numberFromNormalized = (value, negative) => {
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(value)) return undefined;
  const signed = negative ? `-${value}` : value;

  if (signed.includes('.')) {
    const [integer, fraction] = signed.split('.');
    if (/^0*$/.test(fraction)) {
      return integerFromString(integer || '0');
    }
    const number = Number(signed);
    return Number.isNaN(number) ? undefined : number;
  }

  return integerFromString(signed);
};

/**
 * Reads a number written as text with the separators of the current language.
 * Returns a number, a BigInt for an integer beyond Number.MAX_SAFE_INTEGER, or
 * undefined when the text is empty or not a number (the caller keeps it as it is).
 */
export const parseNumericString = (value, lng) => {
  if (!isString(value)) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;

  let unsigned = trimmed;
  let negative = false;
  if (unsigned[0] === '+' || unsigned[0] === '-' || unsigned[0] === '−') {
    negative = unsigned[0] === '-' || unsigned[0] === '−';
    unsigned = unsigned.slice(1);
  }
  if (!unsigned) return undefined;

  const { decimal, group } = getNumberSeparators(lng);
  const hasDotAndComma = unsigned.includes('.') && unsigned.includes(',');
  let normalized;
  if (hasDotAndComma) {
    normalized = normalizeNumberWithAnySeparators(unsigned, group);
  } else if (groupingSeparatorLooksLikeDecimal(unsigned, decimal, group)) {
    normalized = normalizeNumberWithAnySeparators(unsigned, group);
  } else {
    normalized = normalizeNumberWithLocaleSeparators(unsigned, decimal, group);
    if (normalized === undefined) {
      normalized = normalizeNumberWithAnySeparators(unsigned, group);
    }
  }
  if (normalized !== undefined) {
    const parsed = numberFromNormalized(normalized, negative);
    if (parsed !== undefined) return parsed;
  }

  // Keep the accepted forms of a plain JS number (e.g. `1e3`, `0x10`), not a
  // locale-formatted text where a separator was not understood above.
  const number = Number(trimmed);
  return Number.isNaN(number) ? undefined : number;
};
