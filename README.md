# 💥 Log Smasher

Combine a pile of wardriving logs into **one** [WiGLE](https://wigle.net)-uploadable CSV —
then download it, or upload it straight to WiGLE with your API token.

**100% client-side.** All parsing/merging happens in your browser. Your logs and location
data never touch a server — except the combined file *you* choose to upload to WiGLE
(which goes browser → WiGLE directly over HTTPS).

## What it does

- Drop **many** files at once (or a whole folder, or a `.zip` of logs).
- Accepts:
  - WiGLE CSV — every version (`WigleWifi-1.0` … `1.6`), mixed freely. `.csv` / `.wiglecsv`
  - WiGLE-app / fork **SQLite** databases — `.sqlite` / `.sqlite3` / `.db`
  - Kismet `.kismet` *if* it uses a `network` table (otherwise export wiglecsv first)
- Normalizes everything to the current **`WigleWifi-1.6`** column set (the superset WiGLE expects),
  deriving `Frequency`↔`Channel` for older logs that lack one.
- Options: remove exact duplicate rows · collapse to one row per network (keep strongest signal) · sort by first-seen time.
- **Download** the combined `WigleWifi_combined_<timestamp>.csv`, or **Upload to WiGLE** directly.

## Use it

- **Live demo:** https://dezusaz.github.io/log-smasher/
- **Run anywhere:** it's just static files. Open `static/index.html`, or serve `static/` with any web server.

## Self-host

**Static hosting (GitHub Pages, Neocities, S3, etc.):** upload everything inside `static/` so
`index.html` sits at the site root. `vendor/sql-wasm.wasm` is loaded *lazily*, only for
`.sqlite`/`.kismet` imports. If your host rejects `.wasm` (e.g. Neocities free tier), skip that
file: CSV combining and WiGLE upload still work.

**Docker:**

```
docker build -t log-smasher .
docker run -d -p 8080:8810 log-smasher   # then open http://localhost:8080
```

## Getting your WiGLE API token

[wigle.net/account](https://wigle.net/account) → **Show my token** → copy the
**"Encoded for use"** value (a base64 string). Paste it into the upload panel. It's sent only
to `api.wigle.net` with HTTPS Basic auth (WiGLE's API allows this cross-origin).

## Tests

```
node test/run.js      # CSV parsing, version normalization, dedup, output format (12 asserts)
node test/sqlite.js   # SQLite (WiGLE-app schema) import via sql.js (7 asserts)
```

## Files

```
static/                 ← the entire app (this is what you put on Neocities)
  index.html app.js style.css favicon.svg
  vendor/  sql-wasm.js sql-wasm.wasm fflate.min.js   (vendored, offline)
nginx.conf              ← serves static/ with correct wasm mime
Dockerfile              ← optional self-contained image
docker-compose.yml      ← my homelab deployment (nginx:alpine + mounted content)
dist/log-smasher-neocities.zip   ← ready-to-upload bundle
test/                   ← Node test harness + fixtures
```
