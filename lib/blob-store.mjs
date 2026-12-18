import { createReadCache } from './read-cache.mjs';

// Cloudflare runtime bindings are injected by worker/index.mjs on every request.
// D1 is the preferred persistent store. KV remains supported as an optional
// compatibility path, while the checked-in JSON files provide a read-only
// bootstrap during the migration.
const readCache = createReadCache({maxBytes:8*1024*1024});
const cacheable = /^misscan\/(?:hc|history-meta|official-mg4|gerot|producao-real|calendarizacao|live|evolution-cache)\.json$|^misscan\/report-snapshots\/\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.json$|^misscan\/history\/\d{4}-\d{2}\.json$|^misscan\/history-shards\/\d{4}-\d{2}-\d{2}\.json$|^misscan\/history-days\/\d{4}-\d{2}-\d{2}\.json$/;
let version = 0;
let runtimeEnv = {};
let runtimeOrigin = 'https://local.invalid';
let writeTablesReady = null;
let seedPromise = null;

// D1 limits each TEXT/BLOB value (and each row) to 2 MB. Historical monthly
// snapshots can grow beyond that, so large JSON documents are stored as a
// small manifest plus UTF-8-safe chunks. Keeping chunks below 1.25 MB leaves
// room for SQLite/D1 row overhead and still stays well under the Free-plan
// query limit for the expected monthly files.
const D1_CHUNK_MARKER = 'misscan-d1-chunks-v1';
const D1_CHUNK_MAX_BYTES = 1_250_000;

export function configureRuntimeEnv(env = {}, request = null) {
  runtimeEnv = env || {};
  if (request?.url) runtimeOrigin = new URL(request.url).origin;
}

export function envValue(name) {
  return String(runtimeEnv?.[name] || '').trim();
}

export function runtimeBinding(name) {
  return runtimeEnv?.[name] || null;
}

export function currentReadVersion() { return version; }
export function invalidateReadCache() { readCache.clear(); version++; }
export function withReadContext(_options, run) { return run(); }

function clone(value) {
  return value == null ? value : structuredClone(value);
}

function database() {
  return runtimeEnv?.MISSCAN_DB || null;
}

// As tabelas já são criadas no primeiro sync. Leituras não devem executar DDL:
// em um Worker frio, os dois CREATE TABLE IF NOT EXISTS adicionavam vários
// segundos a toda abertura do painel. Escritas continuam garantindo o schema.
async function ensureWriteTables() {
  const db = runtimeEnv?.MISSCAN_DB;
  if (!db) return null;
  if (!writeTablesReady) {
    writeTablesReady = (async () => {
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS misscan_store (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `).run();
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS misscan_store_chunks (
          key TEXT NOT NULL,
          generation TEXT NOT NULL,
          chunk_index INTEGER NOT NULL,
          value TEXT NOT NULL,
          PRIMARY KEY (key, generation, chunk_index)
        )
      `).run();
      return db;
    })().catch(error => {
      writeTablesReady = null;
      throw error;
    });
  }
  await writeTablesReady;
  return db;
}

function splitUtf8(text, maxBytes = D1_CHUNK_MAX_BYTES) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.byteLength <= maxBytes) return [text];

  const decoder = new TextDecoder();
  const chunks = [];
  let start = 0;

  while (start < bytes.byteLength) {
    let end = Math.min(start + maxBytes, bytes.byteLength);

    // Do not split inside a multi-byte UTF-8 character. A continuation byte
    // always starts with binary 10xxxxxx.
    while (end < bytes.byteLength && end > start && (bytes[end] & 0xc0) === 0x80) {
      end--;
    }

    if (end === start) {
      throw new Error('Não foi possível dividir o JSON em blocos UTF-8 válidos.');
    }

    chunks.push(decoder.decode(bytes.subarray(start, end)));
    start = end;
  }

  return chunks;
}

function chunkManifest(value) {
  if (!String(value).slice(0,512).includes(D1_CHUNK_MARKER)) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed?.marker === D1_CHUNK_MARKER &&
      typeof parsed.generation === 'string' &&
      Number.isInteger(parsed.chunks) && parsed.chunks > 0
      ? parsed
      : null;
  } catch {
    return null;
  }
}

async function readD1Value(db, pathname, storedValue) {
  const manifest = chunkManifest(storedValue);
  if (!manifest) return storedValue;

  const result = await db.prepare(`
    SELECT chunk_index, value
    FROM misscan_store_chunks
    WHERE key = ?1 AND generation = ?2
    ORDER BY chunk_index ASC
  `).bind(pathname, manifest.generation).all();

  const rows = Array.isArray(result?.results) ? result.results : [];
  if (rows.length !== manifest.chunks) {
    throw new Error(
      `Histórico incompleto no D1 para ${pathname}: ` +
      `${rows.length}/${manifest.chunks} blocos encontrados.`
    );
  }

  return rows.map(row => String(row.value || '')).join('');
}

async function assetJson(pathname) {
  const assets = runtimeEnv?.ASSETS;
  if (!assets) return null;
  const url = new URL(`/${String(pathname).replace(/^\/+/, '')}`, runtimeOrigin);
  const response = await assets.fetch(new Request(url, { headers: { accept: 'application/json' } }));
  if (!response.ok) return null;
  return response.json();
}

function seedStats(rows = []) {
  const dates = rows.map(rowDateKey).filter(Boolean).sort();
  return {
    rows: rows.length,
    activeDays: new Set(dates).size,
    start: dates[0] || '',
    end: dates.at(-1) || ''
  };
}

async function loadSeed() {
  if (!seedPromise) {
    seedPromise = (async () => {
      const [hc, misscan, production] = await Promise.all([
        assetJson('hc.json'),
        assetJson('misscan.json'),
        assetJson('historico_prod.json')
      ]);
      const hcRows = Array.isArray(hc) ? hc : [];
      const misscanRows = Array.isArray(misscan) ? misscan : [];
      const productionRows = Array.isArray(production) ? production : [];
      const byMonth = new Map();
      for (const row of misscanRows) {
        const month = monthKeyFromDateKey(rowDateKey(row));
        if (!month) continue;
        if (!byMonth.has(month)) byMonth.set(month, []);
        byMonth.get(month).push(row);
      }
      const monthStats = {};
      for (const [month, rows] of byMonth) monthStats[month] = seedStats(rows);
      const allStats = seedStats(misscanRows);
      const now = new Date().toISOString();
      return {
        hcRows,
        misscanRows,
        productionRows,
        byMonth,
        meta: {
          version: 'cloudflare-bootstrap-1',
          architecture: 'CLOUDFLARE_D1_WITH_STATIC_BOOTSTRAP',
          source: 'checked-in migration snapshot',
          receivedAt: now,
          updatedAt: now,
          historyStart: allStats.start,
          historyEnd: allStats.end,
          historyRows: allStats.rows,
          historyActiveDays: allStats.activeDays,
          historyCalendarDays: allStats.start && allStats.end
            ? Math.floor((Date.parse(`${allStats.end}T12:00:00Z`) - Date.parse(`${allStats.start}T12:00:00Z`)) / 86400000) + 1
            : 0,
          months: [...byMonth.keys()].sort(),
          monthStats,
          hcRecords: hcRows.length,
          bootstrap: true
        }
      };
    })().catch(error => {
      seedPromise = null;
      throw error;
    });
  }
  return seedPromise;
}

async function seedFallback(pathname) {
  const seed = await loadSeed();
  if (pathname === 'misscan/hc.json') {
    return { rows: seed.hcRows, source: 'hc.json', bootstrap: true };
  }
  if (pathname === 'misscan/history-meta.json') return seed.meta;
  if (pathname === 'misscan/live.json') {
    return { hc: seed.hcRows, misscan: seed.misscanRows, meta: seed.meta };
  }
  if (pathname === 'misscan/producao-real.json') {
    return { rows: seed.productionRows, meta: { source: 'historico_prod.json', bootstrap: true } };
  }
  const match = /^misscan\/history\/(\d{4}-\d{2})\.json$/.exec(pathname);
  if (match && seed.byMonth.has(match[1])) {
    const rows = seed.byMonth.get(match[1]);
    return { month: match[1], rows, stats: seedStats(rows), bootstrap: true };
  }
  return null;
}

async function loadJson(pathname) {
  const db = database();
  if (db) {
    const row = await db.prepare('SELECT value FROM misscan_store WHERE key = ?1')
      .bind(pathname).first();
    if (row?.value) {
      const text = await readD1Value(db, pathname, String(row.value));
      return { missing: false, data: JSON.parse(text) };
    }
  }

  const kv = runtimeEnv?.MISSCAN_DATA;
  if (kv) {
    const value = await kv.get(pathname, 'json');
    if (value != null) return { missing: false, data: value };
  }

  const seed = await seedFallback(pathname);
  return seed == null ? { missing: true } : { missing: false, data: seed };
}

export async function readJson(pathname, fallback = null) {
  // Evita serializar e decodificar novamente semanas inteiras no cache.
  const largeHistory=/^misscan\/(?:history-shards|history)\//.test(pathname);
  const value = !largeHistory && cacheable.test(pathname)
    ? await readCache.read(pathname, () => loadJson(pathname))
    : await loadJson(pathname);
  return value.missing ? clone(fallback) : value.data;
}

// Revisão leve para o polling do navegador. Evita baixar e serializar HC,
// GEROT e metadados completos apenas para descobrir se algo mudou.
export async function readJsonRevision(pathname) {
  const db = database();
  if (db) {
    const row = await db.prepare(
      'SELECT updated_at FROM misscan_store WHERE key = ?1'
    ).bind(pathname).first();
    return String(row?.updated_at || '');
  }
  return '';
}

export async function writeJson(pathname, data) {
  invalidateReadCache();
  const text = JSON.stringify(data);
  const now = new Date().toISOString();
  const db = await ensureWriteTables();
  if (db) {
    const chunks = splitUtf8(text);

    if (chunks.length === 1) {
      await db.prepare(`
        INSERT INTO misscan_store (key, value, updated_at)
        VALUES (?1, ?2, ?3)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `).bind(pathname, text, now).run();
      await db.prepare('DELETE FROM misscan_store_chunks WHERE key = ?1')
        .bind(pathname).run();
    } else {
      const generation = `${Date.now()}-${crypto.randomUUID()}`;

      // Write the new generation before switching the manifest. If an insert
      // fails, readers continue using the previous complete generation.
      for (let index = 0; index < chunks.length; index++) {
        await db.prepare(`
          INSERT INTO misscan_store_chunks
            (key, generation, chunk_index, value)
          VALUES (?1, ?2, ?3, ?4)
        `).bind(pathname, generation, index, chunks[index]).run();
      }

      const manifest = JSON.stringify({
        marker: D1_CHUNK_MARKER,
        generation,
        chunks: chunks.length,
        bytes: new TextEncoder().encode(text).byteLength
      });

      await db.prepare(`
        INSERT INTO misscan_store (key, value, updated_at)
        VALUES (?1, ?2, ?3)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `).bind(pathname, manifest, now).run();

      await db.prepare(`
        DELETE FROM misscan_store_chunks
        WHERE key = ?1 AND generation <> ?2
      `).bind(pathname, generation).run();
    }

    invalidateReadCache();
    return {
      ok: true,
      key: pathname,
      storage: 'd1',
      chunks: chunks.length,
      updatedAt: now
    };
  }
  const kv = runtimeEnv?.MISSCAN_DATA;
  if (kv) {
    await kv.put(pathname, text);
    invalidateReadCache();
    return { ok: true, key: pathname, storage: 'kv', updatedAt: now };
  }
  const error = new Error('Armazenamento persistente não configurado. Vincule um banco D1 como MISSCAN_DB.');
  error.status = 503;
  throw error;
}

export async function deleteJson(pathnames) {
  const keys = (Array.isArray(pathnames) ? pathnames : [pathnames]).filter(Boolean);
  if (!keys.length) return;
  const db = await ensureWriteTables();
  if (db) {
    for (const key of keys) {
      await db.batch([
        db.prepare('DELETE FROM misscan_store WHERE key = ?1').bind(key),
        db.prepare('DELETE FROM misscan_store_chunks WHERE key = ?1').bind(key)
      ]);
    }
  } else if (runtimeEnv?.MISSCAN_DATA) {
    await Promise.all(keys.map(key => runtimeEnv.MISSCAN_DATA.delete(key)));
  }
  invalidateReadCache();
}

export function sharedToken(request) {
  return String(request.headers.get('x-sync-token') || '').trim();
}

export function assertSyncToken(request) {
  const expected = envValue('EMAIL_WEBHOOK_TOKEN');
  const received = sharedToken(request);
  if (!expected) {
    const error = new Error('EMAIL_WEBHOOK_TOKEN não configurado no Cloudflare.');
    error.status = 500;
    throw error;
  }
  if (!received || received !== expected) {
    const error = new Error('Não autorizado.');
    error.status = 401;
    throw error;
  }
}

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store, max-age=0'
    }
  });
}

export function normalizeName(value = '') {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\[Ops\d+\]/gi, ' ')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isShopeeEmail(value = '') {
  return /^[^\s@]+@shopee\.com$/i.test(String(value || '').trim());
}

export function rowDateKey(row) {
  const raw = String(row?.lmreceived_date || '').trim();
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const br = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  const d = new Date(raw);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

export function isoWeekStartKey(dateKey) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || ''))) return '';
  const date = new Date(`${dateKey}T12:00:00Z`);
  if (!Number.isFinite(date.getTime())) return '';
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() - day + 1);
  return date.toISOString().slice(0, 10);
}

export function monthKeyFromDateKey(dateKey) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || ''))
    ? String(dateKey).slice(0, 7)
    : '';
}

export function monthsBetween(from, to) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return [];
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  const out = [];
  let y = fy, m = fm;
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m === 13) { m = 1; y++; }
    if (out.length > 120) break;
  }
  return out;
}

export function daysBetween(from, to, limit = 730) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return [];
  const current = new Date(`${from}T12:00:00Z`);
  const end = new Date(`${to}T12:00:00Z`);
  if (!Number.isFinite(current.getTime()) || !Number.isFinite(end.getTime()) || current > end) return [];
  const out = [];
  while (current <= end && out.length < limit) {
    out.push(current.toISOString().slice(0, 10));
    current.setUTCDate(current.getUTCDate() + 1);
  }
  return out;
}

async function mapHistoryLimit(items, limit, worker) {
  const list = Array.isArray(items) ? items : [];
  const results = new Array(list.length);
  let cursor = 0;
  async function run() {
    while (cursor < list.length) {
      const index = cursor++;
      results[index] = await worker(list[index], index);
    }
  }
  const workers = Array.from(
    { length: Math.min(Math.max(1, Number(limit) || 1), list.length) },
    () => run()
  );
  await Promise.all(workers);
  return results;
}

export async function readHistoryRange(from, to, meta = {}) {
  const start = String(from || '');
  const end = String(to || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
    return [];
  }

  const rows = [];

  if (meta?.storageGranularity === 'day-v1' || meta?.storageGranularity === 'hybrid-day-week-v1') {
    const dayStats = meta?.dayStats && typeof meta.dayStats === 'object'
      ? meta.dayStats
      : {};
    const availableDays = new Set(
      Array.isArray(meta?.days) ? meta.days : Object.keys(dayStats)
    );
    const requestedDays = daysBetween(start, end);
    const missingDays = [];
    const storedDays = [];

    for (const day of requestedDays) {
      if (!availableDays.has(day)) {
        missingDays.push(day);
        continue;
      }
      storedDays.push(day);
    }

    // D1 responde muito melhor quando os arquivos diários são lidos em pequenos
    // lotes paralelos. O limite evita sobrecarregar o Worker e preserva a ordem.
    const dailyRows = await mapHistoryLimit(storedDays, 6, async day => {
      const file = await readJson(`misscan/history-days/${day}.json`, { rows: [] });
      return (file?.rows || []).filter(row => rowDateKey(row) === day);
    });
    for (const dayRows of dailyRows) {
      rows.push(...dayRows);
    }

    // Durante a migração, dias ainda não reconstruídos continuam legíveis nos
    // blocos semanais antigos. Assim nenhum histórico é apagado antes do
    // backfill diário terminar.
    if (meta?.storageGranularity === 'hybrid-day-week-v1' && missingDays.length) {
      const legacyStats = meta?.legacyShardStats || {};
      const legacyShards = Array.isArray(meta?.legacyShards)
        ? meta.legacyShards
        : Object.keys(legacyStats);
      const missing = new Set(missingDays);

      for (const shard of [...new Set(legacyShards)].sort()) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(shard)) continue;
        const stats = legacyStats[shard] || {};
        const shardStart = String(stats.start || shard);
        const shardEnd = String(stats.end || '9999-12-31');
        if (shardEnd < start || shardStart > end) continue;
        const file = await readJson(`misscan/history-shards/${shard}.json`, { rows: [] });
        for (const row of (file?.rows || [])) {
          const date = rowDateKey(row);
          if (missing.has(date)) rows.push(row);
        }
      }
    }

    return rows;
  }

  if (meta?.storageGranularity === 'iso-week-v1') {
    const shardStats = meta?.shardStats && typeof meta.shardStats === 'object'
      ? meta.shardStats
      : {};
    const shards = Array.isArray(meta?.shards)
      ? meta.shards
      : Object.keys(shardStats);

    for (const shard of [...new Set(shards)].sort()) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(shard)) continue;
      const stats = shardStats[shard] || {};
      const shardStart = String(stats.start || shard);
      const shardEnd = String(stats.end || '9999-12-31');
      if (shardEnd < start || shardStart > end) continue;

      const file = await readJson(
        `misscan/history-shards/${shard}.json`,
        { rows: [] }
      );
      for (const row of (file?.rows || [])) {
        const date = rowDateKey(row);
        if (date && date >= start && date <= end) rows.push(row);
      }
    }

    return rows;
  }

  // Compatibilidade de leitura com o histórico mensal anterior à V7.1.
  const indexed = new Set(Array.isArray(meta?.months) ? meta.months : []);
  for (const month of monthsBetween(start, end)) {
    if (indexed.size && !indexed.has(month)) continue;
    const file = await readJson(`misscan/history/${month}.json`, { rows: [] });
    for (const row of (file?.rows || [])) {
      const date = rowDateKey(row);
      if (date && date >= start && date <= end) rows.push(row);
    }
  }
  return rows;
}
