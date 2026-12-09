import { beforeAll, describe, expect, it } from 'vitest';
import i18next from '../../src/i18next.js';

const instance = i18next.createInstance();

const ruNumber = (value) => new Intl.NumberFormat('ru').format(value);
const enNumber = (value) => new Intl.NumberFormat('en').format(value);
const enCurrency = (value) =>
  new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' }).format(value);

describe('number text through the built-in number formatter', () => {
  beforeAll(() => {
    instance.init({
      initAsync: false,
      lng: 'en',
      fallbackLng: false,
      resources: {
        en: {
          translation: {
            number: '{{value, number}}',
            currency: '{{value, currency(USD)}}',
            plain: '{{value}}',
            item_one: 'one',
            item_other: 'other',
          },
        },
        ru: {
          translation: {
            number: '{{value, number}}',
            currency: '{{value, currency(USD)}}',
            plain: '{{value}}',
            item_zero: 'zero',
            item_one: 'one',
            item_few: 'few',
            item_many: 'many',
            item_other: 'other',
          },
        },
      },
    });
  });

  it('formats numeric text with the separators of the current language', () => {
    expect(instance.t('number', { value: '1,234.50', lng: 'en' })).toBe(enNumber(1234.5));
    expect(instance.t('number', { value: '1.234,50', lng: 'en' })).toBe(enNumber(1234.5));
    expect(instance.t('number', { value: '1 234,50', lng: 'en' })).toBe(enNumber(1234.5));

    expect(instance.t('number', { value: '1,234.50', lng: 'ru' })).toBe(ruNumber(1234.5));
    expect(instance.t('number', { value: '1.234,50', lng: 'ru' })).toBe(ruNumber(1234.5));
    expect(instance.t('number', { value: '1 234,50', lng: 'ru' })).toBe(ruNumber(1234.5));
  });

  it('displays the same value the same when it is passed as a number or as text', () => {
    expect(instance.t('number', { value: 1234.5, lng: 'en' })).toBe(
      instance.t('number', { value: '1,234.50', lng: 'en' }),
    );
    expect(instance.t('number', { value: 1234.5, lng: 'ru' })).toBe(
      instance.t('number', { value: '1,234.50', lng: 'ru' }),
    );
    expect(instance.t('currency', { value: '1,234.50', lng: 'en' })).toBe(enCurrency(1234.5));
  });

  it('keeps an empty or non-numeric value as it is', () => {
    expect(instance.t('number', { value: '', lng: 'en' })).toBe('');
    expect(instance.t('number', { value: ' ', lng: 'en' })).toBe(' ');
    expect(instance.t('number', { value: 'abc', lng: 'en' })).toBe('abc');
    expect(instance.t('number', { value: 'NaN', lng: 'ru' })).toBe('NaN');
    expect(instance.t('currency', { value: 'abc', lng: 'en' })).toBe('abc');
  });

  it('keeps a 19 digit integer exact', () => {
    const serial = '1234567890123456789';
    expect(instance.t('plain', { value: serial, lng: 'en' })).toBe(serial);
    expect(instance.t('number', { value: serial, lng: 'en' })).toBe(enNumber(1234567890123456789n));
    expect(instance.t('number', { value: serial, lng: 'ru' })).toBe(ruNumber(1234567890123456789n));
    expect(instance.t('number', { value: '1,234,567,890,123,456,789', lng: 'en' })).toBe(
      enNumber(1234567890123456789n),
    );
  });

  it('selects plural forms for a numeric count passed as text', () => {
    expect(instance.t('item', { count: '1', lng: 'ru' })).toBe('one');
    expect(instance.t('item', { count: '2', lng: 'ru' })).toBe('few');
    expect(instance.t('item', { count: '5', lng: 'ru' })).toBe('many');
    expect(instance.t('item', { count: '21', lng: 'ru' })).toBe('one');
    expect(instance.t('item', { count: '0', lng: 'ru' })).toBe('zero');
    expect(instance.t('item', { count: '2', lng: 'ru' })).toBe(
      instance.t('item', { count: 2, lng: 'ru' }),
    );
    expect(instance.t('item', { count: 'abc', lng: 'ru' })).toBe('item');
  });
});
