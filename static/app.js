/* Log Smasher — combine wardriving logs into one WiGLE-uploadable file.
 * 100% client-side. Logs and location data never leave the browser
 * (except the combined file you choose to upload to WiGLE). */
'use strict';

// ---- Canonical WigleWifi-1.6 column order (the output superset) ----
const OUT_COLS = ['MAC','SSID','AuthMode','FirstSeen','Channel','Frequency','RSSI',
  'CurrentLatitude','CurrentLongitude','AltitudeMeters','AccuracyMeters','RCOIs','MfgrId','Type'];

// Map every known header spelling (any WigleWifi version) -> canonical field.
const COL_ALIASES = {
  mac:'MAC', bssid:'MAC',
  ssid:'SSID',
  authmode:'AuthMode', capabilities:'AuthMode', auth:'AuthMode',
  firstseen:'FirstSeen', 'first seen':'FirstSeen', time:'FirstSeen', lasttime:'FirstSeen',
  channel:'Channel',
  frequency:'Frequency', freq:'Frequency',
  rssi:'RSSI', signal:'RSSI', bestlevel:'RSSI', level:'RSSI',
  currentlatitude:'CurrentLatitude', latitude:'CurrentLatitude', lat:'CurrentLatitude', bestlat:'CurrentLatitude', lastlat:'CurrentLatitude',
  currentlongitude:'CurrentLongitude', longitude:'CurrentLongitude', lon:'CurrentLongitude', long:'CurrentLongitude', bestlon:'CurrentLongitude', lastlon:'CurrentLongitude',
  altitudemeters:'AltitudeMeters', altitude:'AltitudeMeters', alt:'AltitudeMeters',
  accuracymeters:'AccuracyMeters', accuracy:'AccuracyMeters',
  rcois:'RCOIs',
  mfgrid:'MfgrId', mfgr:'MfgrId',
  type:'Type',
};

// ---------------------------------------------------------------- state
const state = {
  files: [],        // {name, status, format, count, error}
  records: [],      // canonical row objects
  preHeader: null,  // reused WigleWifi pre-header line (first valid one seen)
};

// ---------------------------------------------------------------- RFC4180 CSV parser
// Returns array of rows, each an array of string fields. Handles quotes,
// embedded commas/newlines, and "" escaping.
function parseCSV(text) {
  const rows = [];
  let row = [], field = '', i = 0, inQuotes = false;
  const n = text.length;
  // strip a UTF-8 BOM if present
  if (text.charCodeAt(0) === 0xFEFF) i = 1;
  while (i < n) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"') { inQuotes = true; i++; continue; }
    if (c === ',') { row.push(field); field = ''; i++; continue; }
    if (c === '\r') { i++; continue; }
    if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
    field += c; i++;
  }
  // last field/row (if file doesn't end in newline)
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// ---------------------------------------------------------------- channel <-> frequency
function freqFromChannel(ch, band) {
  ch = parseInt(ch, 10);
  if (!Number.isFinite(ch)) return '';
  // 2.4 GHz
  if (ch >= 1 && ch <= 13) return 2407 + ch * 5;
  if (ch === 14) return 2484;
  // 6 GHz (band hint) vs 5 GHz — without a band hint assume 5 GHz for 36+
  if (band === 6) return 5950 + ch * 5;
  if (ch >= 32 && ch <= 196) return 5000 + ch * 5;
  return '';
}
function channelFromFreq(f) {
  f = parseInt(f, 10);
  if (!Number.isFinite(f)) return '';
  if (f === 2484) return 14;
  if (f >= 2412 && f <= 2472) return (f - 2407) / 5;
  if (f >= 5160 && f <= 5885) return (f - 5000) / 5;       // 5 GHz
  if (f >= 5955 && f <= 7115) return (f - 5950) / 5;       // 6 GHz
  return '';
}

// ---------------------------------------------------------------- record helpers
function blankRecord() {
  const r = {};
  for (const c of OUT_COLS) r[c] = '';
  return r;
}

// Fill in Channel<->Frequency when one is missing (WiFi only).
function deriveChannelFreq(r) {
  const isWifi = (r.Type || 'WIFI').toUpperCase() === 'WIFI';
  if (!isWifi) return;
  if (r.Frequency === '' && r.Channel !== '') r.Frequency = String(freqFromChannel(r.Channel) || '');
  if (r.Channel === '' && r.Frequency !== '') r.Channel = String(channelFromFreq(r.Frequency) || '');
}

// ---------------------------------------------------------------- parse a WiGLE CSV file
function parseWigleCsv(text, fileName) {
  const rows = parseCSV(text);
  if (!rows.length) throw new Error('empty file');

  // Find the header row (starts with a MAC/BSSID column and has SSID).
  let headerIdx = -1;
  for (let k = 0; k < Math.min(rows.length, 8); k++) {
    const lower = rows[k].map(s => s.trim().toLowerCase());
    if ((lower[0] === 'mac' || lower[0] === 'bssid') && lower.includes('ssid')) { headerIdx = k; break; }
    // capture a WigleWifi pre-header line for reuse
    if (rows[k][0] && rows[k][0].startsWith('WigleWifi') && !state.preHeader) {
      state.preHeader = rows[k].map(f => /[",\n]/.test(f) ? '"' + f.replace(/"/g,'""') + '"' : f).join(',');
    }
  }
  if (headerIdx === -1) throw new Error('no MAC,SSID header row found — not a WiGLE CSV?');

  const header = rows[headerIdx].map(s => s.trim());
  const map = header.map(h => COL_ALIASES[h.toLowerCase()] || null);

  const out = [];
  for (let k = headerIdx + 1; k < rows.length; k++) {
    const raw = rows[k];
    if (raw.length === 1 && raw[0].trim() === '') continue;       // blank line
    if (raw[0] && raw[0].startsWith('WigleWifi')) continue;        // stray pre-header
    if (raw.length < 2) continue;
    const rec = blankRecord();
    let hasMac = false;
    for (let j = 0; j < raw.length && j < map.length; j++) {
      if (!map[j]) continue;
      const v = raw[j];
      rec[map[j]] = v;
      if (map[j] === 'MAC' && v.trim()) hasMac = true;
    }
    if (!hasMac) continue;
    if (!rec.Type) rec.Type = 'WIFI';
    deriveChannelFreq(rec);
    out.push(rec);
  }
  return out;
}

// ---------------------------------------------------------------- SQLite import (WiGLE app / forks)
const WIGLE_TYPE = { W:'WIFI', B:'BT', E:'BLE', G:'GSM', C:'CDMA', L:'LTE', D:'WCDMA', N:'NR' };

function epochToSql(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '';
  const d = new Date(n < 1e12 ? n * 1000 : n); // accept seconds or millis
  const p = x => String(x).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth()+1)}-${p(d.getUTCDate())} ` +
         `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

async function parseSqlite(arrayBuffer) {
  const SQL = await getSqlJs();
  const db = new SQL.Database(new Uint8Array(arrayBuffer));
  try {
    const tables = db.exec("SELECT name FROM sqlite_master WHERE type='table'")
      .flatMap(r => r.values.map(v => String(v[0]).toLowerCase()));
    if (!tables.includes('network')) {
      throw new Error('SQLite has no "network" table — for Kismet, export to wiglecsv first');
    }
    // WiGLE app / fork schema: one row per network
    const res = db.exec('SELECT * FROM network');
    if (!res.length) return [];
    const cols = res[0].columns.map(c => c.toLowerCase());
    const idx = name => cols.indexOf(name);
    const out = [];
    for (const v of res[0].values) {
      const get = name => { const i = idx(name); return i >= 0 ? v[i] : ''; };
      const rec = blankRecord();
      rec.MAC = String(get('bssid') || '');
      if (!rec.MAC.trim()) continue;
      rec.SSID = get('ssid') == null ? '' : String(get('ssid'));
      rec.AuthMode = String(get('capabilities') || '');
      rec.FirstSeen = epochToSql(get('lasttime'));
      rec.Frequency = get('frequency') === '' ? '' : String(get('frequency') || '');
      rec.RSSI = get('bestlevel') === '' ? '' : String(get('bestlevel') || '');
      rec.CurrentLatitude = get('bestlat') ? String(get('bestlat')) : (get('lastlat') ? String(get('lastlat')) : '');
      rec.CurrentLongitude = get('bestlon') ? String(get('bestlon')) : (get('lastlon') ? String(get('lastlon')) : '');
      rec.RCOIs = String(get('rcois') || '');
      rec.MfgrId = String(get('mfgrid') || '');
      const t = String(get('type') || 'W').toUpperCase();
      rec.Type = WIGLE_TYPE[t] || (t.length > 1 ? t : 'WIFI');
      deriveChannelFreq(rec);
      out.push(rec);
    }
    return out;
  } finally {
    db.close();
  }
}

let _sqlPromise = null;
function getSqlJs() {
  if (!_sqlPromise) {
    _sqlPromise = window.initSqlJs({ locateFile: () => 'vendor/sql-wasm.wasm' });
  }
  return _sqlPromise;
}

// ---------------------------------------------------------------- serialize output
function csvField(v) {
  v = v == null ? '' : String(v);
  return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
}

function buildOutput(records) {
  const pre = state.preHeader
    ? state.preHeader.replace(/^WigleWifi-[0-9.]+/, 'WigleWifi-1.6')
    : 'WigleWifi-1.6,appRelease=LogSmasher,model=,release=,device=,display=,board=,brand=';
  const lines = [pre, OUT_COLS.join(',')];
  for (const r of records) lines.push(OUT_COLS.map(c => csvField(r[c])).join(','));
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------- dedup / transform
function networkKey(r) { return (r.MAC || '').toUpperCase() + '|' + (r.Type || ''); }
function exactKey(r)   { return networkKey(r) + '|' + r.FirstSeen + '|' + r.CurrentLatitude + '|' + r.CurrentLongitude + '|' + r.SSID; }

function transformRecords(records, opts) {
  let recs = records;
  if (opts.dedupExact) {
    const seen = new Set(), out = [];
    for (const r of recs) { const k = exactKey(r); if (!seen.has(k)) { seen.add(k); out.push(r); } }
    recs = out;
  }
  if (opts.onePerNetwork) {
    const best = new Map();
    for (const r of recs) {
      const k = networkKey(r);
      const cur = best.get(k);
      const rssi = parseInt(r.RSSI, 10);
      const curRssi = cur ? parseInt(cur.RSSI, 10) : -Infinity;
      // keep the strongest signal; RSSI is negative dBm (closer to 0 = stronger)
      if (!cur || (Number.isFinite(rssi) && (!Number.isFinite(curRssi) || rssi > curRssi))) best.set(k, r);
    }
    recs = [...best.values()];
  }
  if (opts.sortByTime) {
    recs = recs.slice().sort((a, b) => (a.FirstSeen || '').localeCompare(b.FirstSeen || ''));
  }
  return recs;
}

// ---------------------------------------------------------------- file ingestion
function looksSqlite(name, buf) {
  if (/\.(sqlite|db|kismet|sqlite3)$/i.test(name)) return true;
  // SQLite magic: "SQLite format 3\0"
  const sig = new Uint8Array(buf.slice(0, 16));
  const magic = 'SQLite format 3\0';
  for (let i = 0; i < magic.length; i++) if (sig[i] !== magic.charCodeAt(i)) return false;
  return true;
}

async function ingestFile(file) {
  const entry = { name: file.name, status: 'parsing', format: '?', count: 0, error: '' };
  state.files.push(entry);
  renderFiles();
  try {
    if (/\.zip$/i.test(file.name)) {
      await ingestZip(file, entry);
      return;
    }
    const buf = await file.arrayBuffer();
    let recs;
    if (looksSqlite(file.name, buf)) {
      entry.format = 'sqlite';
      recs = await parseSqlite(buf);
    } else {
      entry.format = 'csv';
      recs = parseWigleCsv(new TextDecoder('utf-8').decode(buf), file.name);
    }
    state.records.push(...recs);
    entry.count = recs.length;
    entry.status = 'ok';
  } catch (e) {
    entry.status = 'error';
    entry.error = e.message || String(e);
  }
  renderFiles();
}

async function ingestZip(file, entry) {
  entry.format = 'zip';
  const buf = new Uint8Array(await file.arrayBuffer());
  const unzipped = fflate.unzipSync(buf);
  let total = 0, inner = 0;
  for (const [path, data] of Object.entries(unzipped)) {
    if (path.endsWith('/')) continue;
    if (/\.(csv|wiglecsv)$/i.test(path)) {
      try { const recs = parseWigleCsv(new TextDecoder('utf-8').decode(data), path); state.records.push(...recs); total += recs.length; inner++; }
      catch (_) { /* skip non-wigle csv inside zip */ }
    } else if (looksSqlite(path, data.buffer)) {
      try { const recs = await parseSqlite(data.buffer); state.records.push(...recs); total += recs.length; inner++; }
      catch (_) { /* skip */ }
    }
  }
  entry.count = total;
  entry.status = inner ? 'ok' : 'error';
  if (!inner) entry.error = 'no WiGLE logs found inside zip';
  else entry.format = `zip (${inner} logs)`;
}

async function handleFiles(fileList) {
  const arr = [...fileList].filter(f => f.size >= 0);
  // process sequentially-ish but allow csv parsing concurrency; keep it simple & ordered
  for (const f of arr) await ingestFile(f);
  onInputsChanged();
}

// ---------------------------------------------------------------- combine step
function currentOpts() {
  return {
    dedupExact: el('optDedup').checked,
    onePerNetwork: el('optOnePerNet').checked,
    sortByTime: el('optSort').checked,
  };
}

let _output = '';        // the combined CSV text (empty until Combine is run)
let _combined = false;   // has the user combined the current set of inputs?
let _lastStats = null;   // {rows, networks, read, filesOk, filesTotal}

// Called whenever the input set changes (files added, options toggled). We do NOT
// auto-combine — the user clicks Combine explicitly and gets clear feedback.
function onInputsChanged() {
  _combined = false; _output = '';
  const n = state.files.filter(f => f.status === 'ok').length;
  const cb = el('combineBtn');
  cb.disabled = n === 0;
  cb.textContent = n === 0 ? '💥 Combine logs'
    : `💥 Combine ${n} log${n === 1 ? '' : 's'} into one`;
  el('combineResult').hidden = true;
  el('stats').innerHTML = '';
  el('downloadBtn').disabled = true;
  syncUploadBtn();
  renderFiles();
}

// The explicit "Combine" action: merge, build output, and show a loud confirmation.
function combine() {
  if (!state.records.length) return;
  const recs = transformRecords(state.records, currentOpts());
  _output = buildOutput(recs);
  _combined = true;

  const macs = new Set();
  for (const r of recs) if (r.MAC) macs.add(r.MAC.toUpperCase());
  _lastStats = {
    rows: recs.length,
    networks: macs.size,
    read: state.records.length,
    filesOk: state.files.filter(f => f.status === 'ok').length,
    filesTotal: state.files.length,
  };

  renderStats(recs);
  const r = _lastStats;
  const box = el('combineResult');
  box.className = 'result good';
  box.innerHTML =
    `<span class="ricon">✅</span><div>` +
    `<span class="rbig">Smashed ${r.filesOk} log${r.filesOk === 1 ? '' : 's'} into one file.</span><br>` +
    `<b>${r.rows.toLocaleString()}</b> rows · <b>${r.networks.toLocaleString()}</b> unique networks · ` +
    `${r.read.toLocaleString()} rows read before merge.<br>` +
    `<small>Ready as <code>WigleWifi-1.6</code>. Download it below, or upload to WiGLE / WDGWars.</small>` +
    `</div>`;
  box.hidden = false;

  el('downloadBtn').disabled = false;
  syncUploadBtn();
  // nudge the user toward the next step
  el('step3').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// re-combine live if options change after an initial combine (keeps output in sync)
function onOptionsChanged() {
  if (_combined && state.records.length) combine();
}

function renderStats(recs) {
  const box = el('stats');
  if (!state.records.length) { box.innerHTML = ''; return; }
  const types = {};
  const macs = new Set();
  let minT = '', maxT = '';
  for (const r of recs) {
    types[r.Type || 'WIFI'] = (types[r.Type || 'WIFI'] || 0) + 1;
    if (r.MAC) macs.add(r.MAC.toUpperCase());
    const t = r.FirstSeen;
    if (t) { if (!minT || t < minT) minT = t; if (!maxT || t > maxT) maxT = t; }
  }
  const typeStr = Object.entries(types).sort((a,b)=>b[1]-a[1])
    .map(([k,v]) => `<span class="chip">${k}: ${v.toLocaleString()}</span>`).join('');
  box.innerHTML = `
    <div class="statgrid">
      <div class="stat"><b>${recs.length.toLocaleString()}</b><span>rows in combined file</span></div>
      <div class="stat"><b>${macs.size.toLocaleString()}</b><span>unique networks</span></div>
      <div class="stat"><b>${state.records.length.toLocaleString()}</b><span>rows read (pre-dedup)</span></div>
      <div class="stat"><b>${state.files.filter(f=>f.status==='ok').length}/${state.files.length}</b><span>files combined</span></div>
    </div>
    <div class="chips">${typeStr}</div>
    ${minT ? `<div class="span">🕑 ${minT} &rarr; ${maxT} (UTC)</div>` : ''}`;
}

function renderFiles() {
  const box = el('filelist');
  if (!state.files.length) { box.innerHTML = ''; return; }
  box.innerHTML = state.files.map(f => {
    const icon = f.status === 'ok' ? '✅' : f.status === 'error' ? '⚠️' : '⏳';
    const detail = f.status === 'error' ? `<span class="err">${esc(f.error)}</span>`
      : `<span class="muted">${f.format} · ${f.count.toLocaleString()} rows</span>`;
    return `<div class="filerow">${icon} <span class="fname">${esc(f.name)}</span> ${detail}</div>`;
  }).join('');
}

// ---------------------------------------------------------------- download
function outputName() {
  const d = new Date();
  const p = x => String(x).padStart(2, '0');
  return `WigleWifi_combined_${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.csv`;
}
function download() {
  const blob = new Blob([_output], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = outputName();
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------------------------------------------------------------- upload (WiGLE + WDGWars)
// Each key lives ONLY in the user's own browser; it goes straight from the browser to the
// platform (WiGLE direct; WDGWars via a same-origin proxy on the self-hosted copy). Nothing
// passes through this static site. Results render as per-platform cards so the user always
// sees exactly what happened.

function outputBlob() { return new Blob([_output], { type: 'text/csv' }); }

function syncUploadBtn() {
  const wig = el('tgtWigle').checked, wdg = el('tgtWdg').checked;
  const btn = el('uploadBtn');
  if (!_combined) { btn.disabled = true; btn.textContent = '📡 Combine first, then upload'; return; }
  if (!wig && !wdg) { btn.disabled = true; btn.textContent = '📡 Pick a platform above'; return; }
  btn.disabled = false;
  btn.textContent = wig && wdg ? '📡 Upload to both'
    : wig ? '📡 Upload to WiGLE' : '📡 Upload to WDGWars';
}

// --- render per-platform result cards -----------------------------------------
// results: { wigle?: card, wdg?: card }  where card = {state,title,msg?,detail?,link?,linkText?,fallback?}
function renderUpload(results) {
  const order = ['wigle', 'wdg'];
  el('uploadStatus').innerHTML = order.filter(k => results[k]).map(k => {
    const c = results[k];
    if (c.state === 'pending')
      return `<div class="rescard pending"><b class="rhead">${esc(c.title)}</b>⏳ Uploading…</div>`;
    const cls = c.state === 'ok' ? 'ok' : c.state === 'warn' ? 'warn' : 'bad';
    const icon = c.state === 'ok' ? '✅' : c.state === 'warn' ? 'ℹ️' : '❌';
    let body = `<div class="rescard ${cls}"><b class="rhead">${icon} ${esc(c.title)}</b>${c.msg ? esc(c.msg) : ''}`;
    if (c.detail) body += `<div class="small" style="margin-top:.3em">${c.detail}</div>`;
    if (c.fallback) body += `<div class="fallback-actions"><button type="button" class="btn dlFallback">⬇ Download combined CSV</button>` +
      (c.link ? `<a class="btn ghost" href="${c.link}" target="_blank" rel="noopener">${esc(c.linkText || 'Open site ↗')}</a>` : '') + `</div>`;
    else if (c.link) body += `<div class="small" style="margin-top:.4em"><a href="${c.link}" target="_blank" rel="noopener">${esc(c.linkText || 'View on the platform ↗')}</a></div>`;
    return body + `</div>`;
  }).join('');
  // wire any download-fallback buttons
  el('uploadStatus').querySelectorAll('.dlFallback').forEach(b => b.addEventListener('click', download));
}

async function doUpload() {
  if (!_output) return;
  const wig = el('tgtWigle').checked, wdg = el('tgtWdg').checked;
  if (!wig && !wdg) return;

  // validate keys up front so we don't start one upload then block on a missing key
  if (wig && !el('wigleToken').value.trim()) { renderUpload({ wigle: { state:'bad', title:'WiGLE', msg:'Enter your WiGLE "Encoded for use" token first.' } }); return; }
  if (wdg && !el('wdgKey').value.trim())     { renderUpload({ wdg:   { state:'bad', title:'WDGWars', msg:'Enter your WDGWars API key first.' } }); return; }

  const results = {};
  if (wig) results.wigle = { state:'pending', title:'WiGLE' };
  if (wdg) results.wdg   = { state:'pending', title:'WDGWars' };
  renderUpload(results);
  el('uploadBtn').disabled = true;
  el('uploadStatus').scrollIntoView({ behavior:'smooth', block:'nearest' });

  const jobs = [];
  if (wig) jobs.push(uploadWigle().then(c => { results.wigle = c; renderUpload(results); }));
  if (wdg) jobs.push(uploadWdg().then(c => { results.wdg = c; renderUpload(results); }));
  await Promise.all(jobs);
  syncUploadBtn();
}

// --- WiGLE: direct browser → api.wigle.net (its CORS allows this cross-origin) ---
async function uploadWigle() {
  const token = el('wigleToken').value.trim();
  persistKey(WIGLE_KEY, 'wigleToken', 'wigleRemember', 'wigleStatus');
  const fd = new FormData();
  fd.append('file', outputBlob(), outputName());
  fd.append('donate', el('wigleDonate').checked ? 'on' : 'off');
  try {
    const res = await fetch('https://api.wigle.net/api/v2/file/upload', {
      method:'POST', headers:{ 'Authorization':'Basic ' + token, 'Accept':'application/json' }, body:fd,
    });
    const text = await res.text();
    let data = null; try { data = JSON.parse(text); } catch (_) {}
    if (res.status === 401) return { state:'bad', title:'WiGLE', msg:'401 Unauthorized — check your WiGLE token.' };
    if (res.ok && data && data.success !== false) {
      const tid = (data.results && data.results[0] && (data.results[0].transid || data.results[0].filename)) || data.transids || '';
      return { state:'ok', title:'WiGLE', msg:'Uploaded successfully — WiGLE accepted the file.',
        detail: tid ? `Transaction: <code>${esc(String(tid))}</code> · it appears on your account after WiGLE processes it.` : 'It appears on your account after WiGLE processes it.',
        link:'https://wigle.net/uploads', linkText:'View your WiGLE uploads ↗' };
    }
    return { state:'bad', title:'WiGLE', msg:`Upload failed (HTTP ${res.status}): ${((data && (data.message||data.error)) || text.slice(0,180))}` };
  } catch (e) {
    // Thrown before the request leaves = the host blocks outbound calls via CSP
    // (e.g. Neocities connect-src 'self'). Give the reliable download→upload path.
    return { state:'warn', title:'WiGLE', fallback:true, link:'https://wigle.net/upload', linkText:'Open wigle.net/upload ↗',
      msg:"This host blocks the direct upload (a Content-Security-Policy). Your file is ready — download it and drop it on WiGLE's upload page." };
  }
}

// --- WDGWars: browser → same-origin proxy → wdgwars.pl (WDGWars sends no CORS, so a
//     browser can't call it directly). The proxy only exists on the self-hosted copy;
//     on static hosts (GitHub Pages) the path 404s and we fall back to download+manual. ---
async function uploadWdg() {
  const key = el('wdgKey').value.trim();
  persistKey(WDG_KEY, 'wdgKey', 'wdgRemember', 'wdgStatus');
  const fd = new FormData();
  fd.append('file', outputBlob(), outputName());
  const fallback = {
    state:'warn', title:'WDGWars', fallback:true,
    link:'https://www.wdgwars.pl/profile', linkText:'Open wdgwars.pl/profile ↗',
    msg:"WDGWars doesn't allow browser uploads (no CORS), so one-click isn't available on this host. Download the file and upload it on your WDGWars profile — same result. (One-click works on the self-hosted copy, which proxies WDGWars.)" };
  let res;
  try {
    res = await fetch('wdg-proxy/upload-csv', { method:'POST', headers:{ 'X-API-Key': key }, body:fd });
  } catch (e) {
    return fallback;
  }
  if (res.status === 404) return fallback;            // no proxy here (static host)
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch (_) {}
  if (!data) return fallback;                          // got HTML (e.g. a 404 page) → no real proxy
  if (res.status === 401) return { state:'bad', title:'WDGWars', msg:'401 — check your WDGWars API key.' };
  if (res.ok && data.ok !== false) {
    const nets = data.count || data.networks || data.added;
    return { state:'ok', title:'WDGWars', msg: data.message || 'Uploaded successfully — WDGWars accepted the file.',
      detail: nets != null ? `${Number(nets).toLocaleString()} networks submitted.` : '',
      link:'https://www.wdgwars.pl/profile', linkText:'View your WDGWars profile ↗' };
  }
  return { state:'bad', title:'WDGWars', msg:`Upload failed (HTTP ${res.status}): ${esc(String(data.error || data.message || text.slice(0,180)))}` };
}

// ---------------------------------------------------------------- reset
function resetAll() {
  state.files = []; state.records = []; state.preHeader = null;
  _output = ''; _combined = false; _lastStats = null;
  el('fileInput').value = ''; el('folderInput').value = '';
  renderFiles(); renderStats([]);
  el('combineResult').hidden = true;
  el('combineBtn').disabled = true; el('combineBtn').textContent = '💥 Combine logs';
  el('downloadBtn').disabled = true;
  el('uploadStatus').innerHTML = '';
  syncUploadBtn();
}

// ---------------------------------------------------------------- key persistence (this browser only)
// Keys live ONLY in the user's own browser localStorage — never transmitted to this site
// (there is no server). One tiny helper covers both platforms.
const WIGLE_KEY = 'ls_wigle_token';
const WDG_KEY   = 'ls_wdg_key';
function lsGet(k) { try { return localStorage.getItem(k); } catch (_) { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (_) {} }
function lsDel(k) { try { localStorage.removeItem(k); } catch (_) {} }

// Save or clear a key based on its "Remember" checkbox, then refresh its status line.
function persistKey(storeKey, inputId, rememberId, statusId) {
  const v = el(inputId).value.trim();
  if (el(rememberId).checked && v) lsSet(storeKey, v); else lsDel(storeKey);
  renderKeyStatus(storeKey, inputId, rememberId, statusId);
}
function renderKeyStatus(storeKey, inputId, rememberId, statusId) {
  const box = el(statusId);
  if (lsGet(storeKey)) {
    box.innerHTML = `🔒 <span class="ok">Saved in this browser only</span> — pre-filled next time, readable by no one but you. ` +
      `<button type="button" class="link forget">Forget</button>`;
    box.querySelector('.forget').addEventListener('click', () => {
      lsDel(storeKey); el(inputId).value = ''; el(rememberId).checked = false;
      renderKeyStatus(storeKey, inputId, rememberId, statusId);
    });
  } else {
    box.innerHTML = '<span class="muted">Not saved — one-time use, gone when you close this tab.</span>';
  }
}
function wireKey(storeKey, inputId, rememberId, statusId) {
  const saved = lsGet(storeKey);
  if (saved) { el(inputId).value = saved; el(rememberId).checked = true; }
  el(rememberId).addEventListener('change', () => persistKey(storeKey, inputId, rememberId, statusId));
  el(inputId).addEventListener('input', () => { if (el(rememberId).checked) persistKey(storeKey, inputId, rememberId, statusId); });
  renderKeyStatus(storeKey, inputId, rememberId, statusId);
}

// ---------------------------------------------------------------- helpers + wiring
function el(id) { return document.getElementById(id); }
function esc(s) { return String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }

function wire() {
  const drop = el('dropzone');
  ['dragenter','dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('drag'); }));
  ['dragleave','drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('drag'); }));
  drop.addEventListener('drop', e => {
    const items = e.dataTransfer;
    if (items.files && items.files.length) handleFiles(items.files);
  });
  el('fileInput').addEventListener('change', e => handleFiles(e.target.files));
  el('folderInput').addEventListener('change', e => handleFiles(e.target.files));
  el('combineBtn').addEventListener('click', combine);
  el('downloadBtn').addEventListener('click', download);
  el('uploadBtn').addEventListener('click', doUpload);
  el('resetBtn').addEventListener('click', resetAll);
  ['optDedup','optOnePerNet','optSort'].forEach(id => el(id).addEventListener('change', onOptionsChanged));

  // platform target toggles reveal the matching key panel + relabel the upload button
  const togglePanels = () => {
    el('panelWigle').hidden = !el('tgtWigle').checked;
    el('panelWdg').hidden = !el('tgtWdg').checked;
    syncUploadBtn();
  };
  el('tgtWigle').addEventListener('change', togglePanels);
  el('tgtWdg').addEventListener('change', togglePanels);

  // restore any keys saved on THIS browser + keep them in sync
  wireKey(WIGLE_KEY, 'wigleToken', 'wigleRemember', 'wigleStatus');
  wireKey(WDG_KEY, 'wdgKey', 'wdgRemember', 'wdgStatus');

  syncUploadBtn();
}
document.addEventListener('DOMContentLoaded', wire);
