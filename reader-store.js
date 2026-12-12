// R3.1: reuse the v2 state contract from the fixed original reader-store.js.
// Unknowns: native IndexedDB and real multi-device GitHub sync; never target the old repository.
// Follow-up: integrate the full Reader UI and explicitly authorize a new Data repository.
// Risk: preserve v1 records and tombstones, reject invalid state, never persist credentials.
// Validation: strict schema, cache transactions, deterministic merge and simulated Contents API.
export const REPOSITORY = 'Grinch27/rss-data';
export const STATE_PATH = 'reader/state.json';
const API_URL = `https://api.github.com/repos/${REPOSITORY}/contents/${STATE_PATH}`;

export function emptyState() {
  return { schema_version: 2, settings: {}, feeds: {}, articles: {} };
}

const SECTIONS = ['settings', 'feeds', 'articles'];
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function plainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}

function safeKey(key) {
  if (typeof key !== 'string' || UNSAFE_KEYS.has(key)) throw new Error('阅读状态包含不安全的字段');
}

function validateJson(value, ancestors = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if ((!Array.isArray(value) && !plainObject(value)) || ancestors.has(value)) {
    throw new Error('阅读状态包含无效的 JSON 数据');
  }
  ancestors.add(value);
  for (const key of Object.keys(value)) {
    safeKey(key);
    validateJson(value[key], ancestors);
  }
  ancestors.delete(value);
}

function validateRecord(record, section, field, version) {
  if (!plainObject(record) || !['value', 'at', 'by'].every(key => Object.hasOwn(record, key))
      || !Number.isSafeInteger(record.at) || record.at < 0 || typeof record.by !== 'string'
      || Object.keys(record).some(key => !['value', 'at', 'by'].includes(key))) {
    throw new Error('阅读状态字段缺少有效的值或修改时间');
  }
  if (section === 'articles') {
    const legacy = ['read', 'starred'];
    if (version === 2 && legacy.includes(field)) throw new Error('v2 阅读状态不能包含 v1 字段，请先完成一次性迁移');
    const booleans = version === 1 ? legacy : ['unread', 'marked', 'published'];
    if (booleans.includes(field) && record.value !== null && typeof record.value !== 'boolean') {
      throw new Error('阅读状态的已读或收藏字段必须是布尔值');
    }
  }
  validateJson(record.value);
}

function validateVersion(state, version) {
  if (!plainObject(state) || !Object.hasOwn(state, 'schema_version') || state.schema_version !== version) {
    if (state?.schema_version === 1 && version === 2) {
      throw new Error('检测到 v1 阅读状态，请先执行一次性 v1→v2 迁移并保存备份');
    }
    throw new Error(`阅读状态格式不兼容，需要 v${version}`);
  }
  if (Object.keys(state).some(key => !['schema_version', ...SECTIONS].includes(key))) {
    throw new Error('阅读状态包含未知的顶层字段');
  }
  for (const section of SECTIONS) {
    if (!Object.hasOwn(state, section) || !plainObject(state[section])) throw new Error('阅读状态缺少有效的数据集合');
    for (const [key, value] of Object.entries(state[section])) {
      safeKey(key);
      if (section === 'settings') validateRecord(value, section, key, version);
      else {
        if (!plainObject(value)) throw new Error('阅读状态记录格式无效');
        for (const [field, record] of Object.entries(value)) {
          safeKey(field);
          validateRecord(record, section, field, version);
        }
      }
    }
  }
  return state;
}

export function validateState(state) { return validateVersion(state, 2); }

const cloneJson = value => JSON.parse(JSON.stringify(value));
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (plainObject(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

export function migrateV1State(state) {
  validateVersion(state, 1);
  const migrated = cloneJson(state);
  migrated.schema_version = 2;
  for (const article of Object.values(migrated.articles)) {
    if (Object.hasOwn(article, 'unread') || Object.hasOwn(article, 'marked')) {
      throw new Error('v1 阅读状态混有 v2 字段，无法确定迁移含义');
    }
    if (Object.hasOwn(article, 'read')) {
      article.unread = { ...article.read, value: article.read.value === null ? null : !article.read.value };
      delete article.read;
    }
    if (Object.hasOwn(article, 'starred')) {
      article.marked = article.starred;
      delete article.starred;
    }
  }
  return validateState(migrated);
}

export function mergeState(first, second) {
  validateState(first);
  validateState(second);
  const merged = emptyState();
  for (const section of SECTIONS) {
    const left = first[section];
    const right = second[section];
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      if (section === 'settings') {
        merged[section][key] = cloneJson(newest(left[key], right[key]));
      } else {
        merged[section][key] = {};
        for (const field of new Set([...Object.keys(left[key] || {}), ...Object.keys(right[key] || {})])) {
          merged[section][key][field] = cloneJson(newest(left[key]?.[field], right[key]?.[field]));
        }
      }
    }
  }
  return merged;
}

function newest(left, right) {
  if (!left) return right;
  if (!right) return left;
  if (left.at !== right.at) return left.at > right.at ? left : right;
  if (left.by !== right.by) return left.by > right.by ? left : right;
  return canonical(left.value) >= canonical(right.value) ? left : right;
}

export function valueOf(record, fallback) {
  return record && Object.hasOwn(record, 'value') ? record.value : fallback;
}

export function setValue(state, section, key, field, value, clientId) {
  if (state?.schema_version !== 2 || !SECTIONS.includes(section) || !plainObject(state[section])) {
    throw new Error('更改阅读状态前必须完成 v2 迁移');
  }
  safeKey(key);
  if (section !== 'settings') safeKey(field);
  const record = { value, at: Date.now(), by: clientId };
  validateRecord(record, section, section === 'settings' ? key : field, 2);
  if (section === 'settings') state.settings[key] = cloneJson(record);
  else {
    if (!Object.hasOwn(state[section], key)) state[section][key] = {};
    if (!plainObject(state[section][key])) throw new Error('阅读状态记录格式无效');
    state[section][key][field] = cloneJson(record);
  }
  return state;
}

let databasePromise;
function database() {
  if (databasePromise) return databasePromise;
  const opening = new Promise((resolve, reject) => {
    const request = indexedDB.open('rss-reader', 1);
    let blocked = false;
    request.onupgradeneeded = () => request.result.createObjectStore('cache');
    request.onsuccess = () => {
      if (blocked) { request.result.close(); return; }
      const db = request.result;
      db.onversionchange = () => { db.close(); databasePromise = undefined; };
      db.onclose = () => { databasePromise = undefined; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => { blocked = true; reject(new Error('本地缓存数据库被其他页面占用')); };
  });
  databasePromise = opening.catch(error => { databasePromise = undefined; throw error; });
  return databasePromise;
}

export async function cached(key, value) {
  const db = await database();
  const writing = arguments.length > 1;
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('cache', writing ? 'readwrite' : 'readonly');
    const request = writing ? transaction.objectStore('cache').put(value, key) : transaction.objectStore('cache').get(key);
    transaction.oncomplete = () => resolve(writing ? value : request.result);
    const failed = () => reject(transaction.error || request.error || new Error('本地缓存事务已中止'));
    transaction.onerror = failed;
    transaction.onabort = failed;
  });
}

export async function migrateCachedPersonal(cache = cached) {
  const previous = await cache('personal');
  if (previous === undefined || previous === null) return null;
  if (!plainObject(previous) || !plainObject(previous.state)) throw new Error('本地阅读状态格式无效，原记录未修改');
  validateJson(previous);
  if (previous.state.schema_version === 2) {
    validateState(previous.state);
    return previous;
  }
  const state = migrateV1State(previous.state);
  const backup = await cache('personal-v1-backup');
  if (backup !== undefined && backup !== null) validateJson(backup);
  if (backup !== undefined && backup !== null && canonical(backup) !== canonical(previous)) {
    throw new Error('本地 v1 备份已存在且内容不同，已停止迁移以保留两份记录');
  }
  await cache('personal-v1-backup', previous);
  const migrated = { ...previous, state, dirty: true, migrated_from: 1 };
  await cache('personal', migrated);
  return migrated;
}

function encodeContent(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value, null, 2) + '\n');
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += 32768) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 32768)));
  }
  return btoa(chunks.join(''));
}

function decodeContent(content) {
  let state;
  try {
    const bytes = Uint8Array.from(atob(content.replace(/\s/g, '')), character => character.charCodeAt(0));
    state = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch { throw new Error('GitHub 阅读状态不是有效的 UTF-8 JSON，已停止同步'); }
  validateState(state);
  return mergeState(emptyState(), state);
}

async function responseJson(response) {
  try { return await response.json(); }
  catch { throw new Error('GitHub 返回了无效的 JSON，已停止同步'); }
}

export class RepositoryState {
  constructor(token, fetcher) {
    // R3.2: a caller must supply an explicit transport. No default network.
    if (typeof fetcher !== 'function') throw new Error('Explicit transport required');
    this.token = token;
    this.fetcher = fetcher;
  }

  async request(method, payload) {
    return this.fetcher(`${API_URL}${method === 'GET' ? '?ref=main' : ''}`, {
      method, cache: 'no-store',
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${this.token}`,
        ...(payload ? { 'Content-Type': 'application/json' } : {}) },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    });
  }

  async read() {
    const response = await this.request('GET');
    if (response.status === 404) {
      // An inaccessible private repo also returns 404: verify it before creating a file.
      const repository = await this.fetcher(`https://api.github.com/repos/${REPOSITORY}`, {
        cache: 'no-store', headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${this.token}` },
      });
      if (!repository.ok) throw new Error('无法读取目标仓库，请检查令牌授权的仓库和内容权限');
      return { state: emptyState(), sha: undefined };
    }
    if (!response.ok) throw this.error(response.status);
    const data = await responseJson(response);
    if (!data || typeof data.sha !== 'string' || !data.sha || (data.type && data.type !== 'file')) {
      throw new Error('GitHub 未返回有效的状态文件版本，已停止同步');
    }
    if (data.content) return { state: decodeContent(data.content), sha: data.sha };
    // Read the exact blob associated with the optimistic-write SHA, not a moving main.
    const raw = await this.fetcher(`https://api.github.com/repos/${REPOSITORY}/git/blobs/${encodeURIComponent(data.sha)}`, {
      cache: 'no-store', headers: { Accept: 'application/vnd.github.raw+json', Authorization: `Bearer ${this.token}` },
    });
    if (!raw.ok) throw this.error(raw.status);
    const state = await responseJson(raw);
    validateState(state);
    return { state: mergeState(emptyState(), state), sha: data.sha };
  }

  async save(localState) {
    validateState(localState);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const remote = await this.read();
      const state = mergeState(remote.state, localState);
      if (JSON.stringify(state) === JSON.stringify(remote.state) && remote.sha) return state;
      const response = await this.request('PUT', {
        message: 'data: sync reading state and preferences', branch: 'main',
        content: encodeContent(state), ...(remote.sha ? { sha: remote.sha } : {}),
      });
      if (response.ok) return state;
      if (![409, 422].includes(response.status)) throw this.error(response.status);
    }
    throw new Error('仓库正在被其他设备更新，请稍后再次同步');
  }

  error(status) {
    if (status === 401) return new Error('GitHub 令牌无效或已过期');
    if (status === 403) return new Error('无法访问：请确认目标仓库的 Contents 读写权限及 API 用量');
    return new Error(`GitHub 同步失败（HTTP ${status}）`);
  }
}
