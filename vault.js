// Локальное шифрование полигона. Ключ передаёт вызывающий код.
// Этот модуль не использует сетевые запросы или постоянное хранилище.
const VERSION = 1;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const MAX_JSON = 32 * 1024 * 1024;
const utf8 = new TextEncoder();
const invalidKey = 'Нужен семейный ключ из 43 символов. Проверьте, что он скопирован целиком.';
const invalidData = 'Не удалось открыть запись. Проверьте семейный ключ и целостность данных.';

// Размер блока кратен трём, чтобы заполнение появлялось только в самом конце.
// Ограничиваем память и число аргументов String.fromCharCode для крупных архивов.
function encode(bytes) {
  const result = [];
  for (let i = 0; i < bytes.length; i += 12288) {
    const part = String.fromCharCode(...bytes.subarray(i, i + 12288));
    result.push(btoa(part).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
  }
  return result.join('');
}

function decode(text, minBytes, maxBytes) {
  if (typeof text !== 'string' || text.length < Math.ceil(minBytes * 4 / 3) ||
      text.length > Math.ceil(maxBytes * 4 / 3) || text.length % 4 === 1 ||
      /[^A-Za-z0-9_-]/.test(text)) throw new Error(invalidData);
  const bytes = new Uint8Array(Math.floor(text.length * 3 / 4));
  for (let i = 0, offset = 0; i < text.length; i += 16384) {
    const chunk = text.slice(i, i + 16384).replace(/-/g, '+').replace(/_/g, '/');
    const padded = chunk + '='.repeat((4 - chunk.length % 4) % 4);
    const part = atob(padded);
    if (btoa(part) !== padded) throw new Error(invalidData);
    for (let j = 0; j < part.length; j++) bytes[offset++] = part.charCodeAt(j);
  }
  return bytes;
}

function keyBytes(text) {
  try {
    if (typeof text !== 'string') throw new Error(invalidKey);
    return decode(text.trim(), KEY_BYTES, KEY_BYTES);
  } catch {
    throw new Error(invalidKey);
  }
}

function cryptoApi() {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Шифрование недоступно. Откройте приложение по HTTPS или на localhost.');
  }
  return globalThis.crypto;
}

export function makeKey() {
  const raw = cryptoApi().getRandomValues(new Uint8Array(KEY_BYTES));
  try {
    return encode(raw);
  } finally {
    raw.fill(0);
  }
}

export async function openKey(text) {
  const { subtle } = cryptoApi();
  const raw = keyBytes(text);
  try {
    return await subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  } catch {
    throw new Error(invalidKey);
  } finally {
    raw.fill(0);
  }
}

// Короткая метка для распознавания журнала, не способ аутентификации.
export async function fingerprint(keyText) {
  const { subtle } = cryptoApi();
  const raw = keyBytes(keyText);
  try {
    const digest = new Uint8Array(await subtle.digest('SHA-256', raw));
    return Array.from(digest.subarray(0, 6), b => b.toString(16).padStart(2, '0')).join('');
  } finally {
    raw.fill(0);
  }
}

function params(key, purpose, iv) {
  if (key?.algorithm?.name !== 'AES-GCM' || key.algorithm.length !== 256 ||
      typeof purpose !== 'string' || !purpose.trim() || purpose.length > 1024 ||
      utf8.encode(purpose).length > 1024) throw new Error(invalidData);
  // Назначение и версия входят в аутентифицируемые данные.
  const additionalData = utf8.encode(JSON.stringify(['family-vault', VERSION, purpose]));
  return { name: 'AES-GCM', iv, additionalData, tagLength: TAG_BYTES * 8 };
}

export async function seal(key, object, purpose) {
  const api = cryptoApi();
  const iv = api.getRandomValues(new Uint8Array(IV_BYTES));
  let bytes;
  try {
    const json = JSON.stringify(object);
    if (json === undefined || json.length > MAX_JSON) throw new Error(invalidData);
    bytes = utf8.encode(json);
    if (bytes.length > MAX_JSON) throw new Error(invalidData);
    const ciphertext = await api.subtle.encrypt(params(key, purpose, iv), key, bytes);
    return { v: VERSION, iv: encode(iv), ct: encode(new Uint8Array(ciphertext)) };
  } catch {
    throw new Error('Не удалось зашифровать данные. Проверьте ключ, назначение и размер записи (до 32 МиБ).');
  } finally {
    bytes?.fill(0);
  }
}

export async function unseal(key, envelope, purpose) {
  const { subtle } = cryptoApi();
  let bytes;
  try {
    if (envelope?.v !== VERSION || Object.keys(envelope).length !== 3 ||
        !['v', 'iv', 'ct'].every(k => Object.hasOwn(envelope, k))) throw new Error(invalidData);
    const iv = decode(envelope.iv, IV_BYTES, IV_BYTES);
    const ciphertext = decode(envelope.ct, TAG_BYTES + 1, MAX_JSON + TAG_BYTES);
    bytes = new Uint8Array(await subtle.decrypt(params(key, purpose, iv), key, ciphertext));
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    // Внешнее сообщение не раскрывает, что именно не совпало.
    throw new Error(invalidData);
  } finally {
    bytes?.fill(0);
  }
}
