// R3.1 candidate: XML identity compatibility, UTF-8 RSS/Atom, no projection.
// Unknowns: unusual Python URL/date/HTML normalization, historical TT-RSS keys.
// Follow-up: reuse exact DOMPurify; text-only fallback if unavailable.
// Risks: cached old content, mixed versions, untrusted article HTML.
const direct = (node, name) => [...(node?.children || [])].filter(e => e.localName === name);
const first = (node, name) => direct(node, name)[0];
const text = (node, name) => first(node, name)?.textContent.trim() || '';
const alt = node => direct(node, 'link').find(e => (e.getAttribute('rel') ?? 'alternate') === 'alternate');
const escapeHtml = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function plainText(value) {
  const template = document.createElement('template');
  template.innerHTML = value || '';
  return template.content.textContent.replace(/[\s\u001c-\u001f\u0085]+/g, ' ').trim();
}

// Preserve raw path/query Unicode for old Python identity semantics. Host/IDNA
// applies the observed legacy sharp-s mapping before native IDNA; other legacy IDNA differences remain.
export function identityUrl(value, base = '') {
  value = value?.trim();
  if (!value) return '';
  try {
    const split = s => /^(?:(https?):)?(?:\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/is.exec(s);
    const raw = split(value), b = split(base);
    if (!raw || (!raw[1] && /^[a-z][a-z0-9+.-]*:/i.test(value))) return '';
    const absolute = !!raw[2];
    const scheme = (raw[1] || b?.[1] || '').toLowerCase();
    const authority = raw[2] || b?.[2];
    if (!authority || !['http', 'https'].includes(scheme) || (raw[1] && !absolute)) return '';
    // Map the observed IDNA2003 sharp-s case only on the hostname.
    // Userinfo, path, query and fragment must retain their original bytes.
    const at = authority.lastIndexOf('@');
    const hostPort = authority.slice(at + 1);
    const compatibleAuthority = authority.slice(0, at + 1) + hostPort.replace(/ß/g, 'ss');
    const u = new URL(`${scheme}://${compatibleAuthority}`);
    if (!u.hostname) return '';
    const userinfo = authority.includes('@') ? authority.slice(0, authority.lastIndexOf('@') + 1) : '';
    let path = raw[3], query = raw[4];
    if (!absolute) {
      if (!path) { path = b[3]; if (query === undefined) query = b[4]; }
      else {
        const combined = path.startsWith('/') ? path : (b[3] || '/').replace(/[^/]*$/, '') + path;
        const parts = combined.split('/'), out = [];
        for (let i = 0; i < parts.length; i++) {
          const part = parts[i];
          if (part === '..') { if (out.length > 1) out.pop(); }
          else if (part !== '.') out.push(part);
          if (i === parts.length - 1 && ['.', '..'].includes(part)) out.push('');
        }
        path = out.join('/') || '/';
      }
    }
    return `${scheme}://${userinfo}${u.host}${path || '/'}${query ? '?' + query : ''}${raw[5] ? '#' + raw[5] : ''}`;
  } catch { return ''; }
}
export function safeUrl(value, base) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try { const u = new URL(value, base || undefined); return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password ? u.href : ''; }
  catch { return ''; }
}
export function isoDate(value) {
  if (!value) return '';
  let v = value.trim();
  // Python accepts basic ISO calendar dates/times. Normalize to the existing
  // extended-format validation path; do not apply Date.parse's rollover.
  const basic = /^(\d{4})(\d{2})(\d{2})(?:([T ])(\d{2})(\d{2})(?:(\d{2})([.,]\d+)?)?(Z|[+-]\d{2}(?::?\d{2})?)?)?$/.exec(v);
  if (basic) {
    const [, y, m, d, separator, h, minute, second, fraction, zone] = basic;
    v = `${y}-${m}-${d}`;
    if (separator) {
      const offset = zone && /^[+-]\d{2}$/.test(zone) ? zone + ':00' : zone || '';
      v += `T${h}:${minute}${second === undefined ? '' : ':' + second + (fraction || '').replace(',', '.')}${offset}`;
    }
  }
  const calendar = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(v);
  if (calendar) {
    const [,ys,ms,ds,hs,mins,ss] = calendar;
    const y=Number(ys), m=Number(ms), d=Number(ds);
    const leap=y%4===0&&(y%100!==0||y%400===0);
    const days=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31];
    if(y<1||m<1||m>12||d<1||d>days[m-1]||Number(hs||0)>23||Number(mins||0)>59||Number(ss||0)>59) return '';
  }
  // Standard ISO timestamps and ordinary RFC mail dates, not all Python formats.
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?$/.test(v)) v = v.replace(' ', 'T').replace(',', '.') + 'Z';
  else if (/^(?:[A-Za-z]{3},?\s+)?\d{1,2}\s+[A-Za-z]{3}\s+\d{2,4}\s+\d{2}:\d{2}(?::\d{2})?$/.test(v)) v += ' GMT';
  const time = Date.parse(v);
  return Number.isFinite(time) ? new Date(time).toISOString() : '';
}
function atomContent(node) {
  if (!node) return '';
  const type = node.getAttribute('type') || 'text';
  if (type === 'xhtml') return node.children[0]?.innerHTML || '';
  return type === 'html' ? node.textContent : escapeHtml(node.textContent);
}
export function parseFeed(xml, feed) {
  if (/<!\s*(DOCTYPE|ENTITY)/i.test(xml)) throw Error('XML declaration rejected');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) throw Error('Invalid XML');
  const root = doc.documentElement, atom = root.localName === 'feed';
  const channel = atom ? root : first(root, 'channel');
  if (!channel || !['rss','RDF','feed'].includes(root.localName)) throw Error('Unsupported format');
  if (feed.path && ((feed.path.includes('/atom/') && !atom) || (feed.path.includes('/rss/') && atom))) throw Error('Wrong format');
  const rawSite = atom ? alt(root)?.getAttribute('href') || '' : text(channel, 'link');
  const site = identityUrl(rawSite);
  const displayBase = safeUrl(rawSite);
  const feedTitle = text(channel, 'title') || '未命名订阅';
  const entries = atom ? direct(root, 'entry') : direct(root.localName === 'RDF' ? root : channel, 'item');
  return [...new Map(entries.map(entry => {
    const rawUrl = atom ? alt(entry)?.getAttribute('href') || '' : text(entry, 'link');
    const url = identityUrl(rawUrl, site);
    const title = plainText(text(entry, 'title')) || '未命名文章';
    const published = isoDate(atom ? text(entry, 'published') || text(entry, 'updated') : text(entry, 'pubDate') || text(entry, 'date'));
    const id = text(entry, atom ? 'id' : 'guid') || url || `${title}|${published}`;
    const key = JSON.stringify([feed.id, id]);
    const content = atom ? atomContent(first(entry, 'content') || first(entry, 'summary')) : text(entry, 'encoded') || text(entry, 'description');
    const summary = [...plainText(content)];
    return [key, {key, id, feedId:feed.id, feedTitle, title, url:safeUrl(rawUrl, displayBase), published, content,
      excerpt:summary.slice(0,220).join(''), content_length:summary.length,
      author:atom ? text(first(entry,'author'),'name') : text(entry,'creator') || text(entry,'author')}];
  })).values()];
}
export function validateIndex(index) {
  if (index?.schema_version !== 1 || typeof index.snapshot_id !== 'string' || !Array.isArray(index.feeds)) throw Error('Invalid index');
  const seen = new Set();
  for (const f of index.feeds) {
    if (!/^[a-f0-9]{64}$/.test(f.id) || seen.has(f.id) || typeof f.title !== 'string' || typeof f.site_url !== 'string' ||
        (f.path !== null && ![`feeds/rss/${f.id}.xml`,`feeds/atom/${f.id}.xml`].includes(f.path))) throw Error('Invalid feed descriptor');
    seen.add(f.id);
  }
  return index;
}
async function networkOrCache(key, get, validate, cache) {
  let value;
  try { value = await get(); validate(value); }
  catch (error) { const old = await cache(key); if (old === undefined) throw error; validate(old); return {value:old, freshness:'cache'}; }
  try { await cache(key, value); } catch { return {value, freshness:'live', cacheWarning:true}; }
  return {value, freshness:'live'};
}
export async function loadIndex(cache, fetcher=fetch) {
  const result = await networkOrCache('index:v1', async () => {
    const response = await fetcher(new URL('index.json', import.meta.url), {cache:'no-cache'});
    if (!response.ok) throw Error(`HTTP ${response.status}`); return response.json();
  }, validateIndex, cache);
  return {...result.value, freshness:result.freshness, cacheWarning:result.cacheWarning};
}
export async function loadFeed(feed, cache, fetcher=fetch) {
  if (feed.path === null) return {items:[], freshness:'pending'};
  validateIndex({schema_version:1,snapshot_id:'local',feeds:[feed]});
  let items;
  const result = await networkOrCache(`xml:v1:${feed.id}`, async () => {
    const response = await fetcher(new URL(feed.path, import.meta.url), {cache:'no-cache'});
    if (!response.ok) throw Error(`HTTP ${response.status}`); return response.text();
  }, xml => { items = parseFeed(xml, feed); }, cache);
  return {items, freshness:result.freshness, cacheWarning:result.cacheWarning};
}
export function articleFragment(item) {
  if (!globalThis.DOMPurify) {
    // Fail closed: this prototype can exercise text reading, never inject raw HTML.
    const p = document.createElement('p'); p.textContent = plainText(item.content); return p;
  }
  const fragment = DOMPurify.sanitize(item.content, {RETURN_DOM_FRAGMENT:true,
    FORBID_TAGS:['style','form','input','button','iframe','object','embed','link','meta','base','svg','math'],
    FORBID_ATTR:['style','srcset','id','name']});
  for (const a of fragment.querySelectorAll('a')) {
    const href = safeUrl(a.getAttribute('href'),item.url); if (href) { a.href=href; a.rel='noopener noreferrer'; a.target='_blank'; } else a.removeAttribute('href');
  }
  for (const img of fragment.querySelectorAll('img')) { const src=safeUrl(img.getAttribute('src'),item.url); if (!src) img.remove(); else {img.src=src;img.loading='lazy';img.referrerPolicy='no-referrer';} }
  return fragment;
}
