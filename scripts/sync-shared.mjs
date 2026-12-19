#!/usr/bin/env node
/* sync-shared.mjs - sync shared contract files from eyetoolkit/fe-shared
 *
 * Usage:
 *   node scripts/sync-shared.mjs <site>          sync (write files + lock)
 *   node scripts/sync-shared.mjs <site> --check  CI gate: compare with remote truth;
 *                                                if remote unreachable, fall back to
 *                                                scripts/shared-sync.lock.json (offline)
 *
 * site: boardduel | memoryduel | mathduel
 *
 * Derived targets (2026-12-20 unified UI theme):
 *   boardduel : shared/tokens.css -> src/styles/_shared-tokens.css (app pages, Vite entry)
 *   mathduel  : shared/tokens.css -> vendor/tri-design-system/src/styles/tokens.css
 *               (then run scripts/sync-vendor-design-system.cjs)
 *
 * Truth source: https://github.com/eyetoolkit/fe-shared (shared/ + manifest.json)
 * Flow: edit fe-shared -> run this sync in each site -> commit.
 */
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAW_BASE = process.env.FE_SHARED_RAW || 'https://raw.githubusercontent.com/eyetoolkit/fe-shared/main';
const site = process.argv[2];
const checkMode = process.argv.includes('--check');
if (!site) { console.error('usage: node scripts/sync-shared.mjs <boardduel|memoryduel|mathduel> [--check]'); process.exit(2); }

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public', 'shared');
const lockPath = join(root, 'scripts', 'shared-sync.lock.json');

const DERIVED = {
  boardduel: [['src/styles/_shared-tokens.css', 'tokens.css']],
  memoryduel: [],
  mathduel: [['vendor/tri-design-system/src/styles/tokens.css', 'tokens.css']],
};

const sha = (s) => createHash('sha256').update(s.replace(/\r\n/g, '\n')).digest('hex');
const norm = (s) => s.replace(/\r\n/g, '\n');
const readSafe = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null);

async function fetchText(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.text();
    } catch (e) {
      if (i === tries - 1) throw new Error(url + ' fetch failed (' + tries + ' tries): ' + e.message);
      await new Promise(r => setTimeout(r, 500 * (i + 1)));
    }
  }
}

function checkByLock() {
  const raw = readSafe(lockPath);
  if (!raw) { console.error('offline check failed: missing scripts/shared-sync.lock.json'); return 1; }
  let lock;
  try { lock = JSON.parse(raw); } catch { console.error('offline check failed: lock json broken'); return 1; }
  let drift = 0;
  for (const [rel, hash] of Object.entries(lock.files || {})) {
    const local = readSafe(join(root, rel));
    if (local === null) { console.error('DRIFT ' + rel + ': missing locally (lock check)'); drift++; continue; }
    if (sha(local) !== hash) { console.error('DRIFT ' + rel + ': hash differs from lock - run npm run sync:shared'); drift++; }
    else console.log('ok ' + rel + ' (lock)');
  }
  return drift;
}

let drift = 0;

if (!checkMode) {
  const manifest = JSON.parse(await fetchText(RAW_BASE + '/manifest.json'));
  const files = manifest[site];
  if (!Array.isArray(files)) { console.error('manifest has no list for site: ' + site); process.exit(2); }
  const fetched = new Map();
  for (const f of files) {
    const text = await fetchText(RAW_BASE + '/shared/' + f);
    if (text === null) { console.error('FAIL ' + f + ': missing in truth source'); drift++; continue; }
    fetched.set(f, text);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, f), text);
    console.log('synced ' + f);
  }
  for (const [destRel, srcKey] of (DERIVED[site] || [])) {
    const text = fetched.get(srcKey);
    if (text == null) { console.error('FAIL ' + destRel + ': derived source ' + srcKey + ' not synced'); drift++; continue; }
    const dest = join(root, destRel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, text);
    console.log('derived ' + destRel + ' <- ' + srcKey);
  }
  if (drift === 0) {
    const lockFiles = {};
    for (const f of files) {
      const p = join(outDir, f);
      if (existsSync(p)) lockFiles['public/shared/' + f] = sha(readFileSync(p, 'utf8'));
    }
    for (const [destRel] of (DERIVED[site] || [])) {
      const p = join(root, destRel);
      if (existsSync(p)) lockFiles[destRel] = sha(readFileSync(p, 'utf8'));
    }
    writeFileSync(lockPath, JSON.stringify({
      site,
      source: 'eyetoolkit/fe-shared@main',
      updatedAt: new Date().toISOString(),
      files: lockFiles,
    }, null, 2) + '\n');
    console.log('lock written: scripts/shared-sync.lock.json (' + Object.keys(lockFiles).length + ' files)');
  }
} else {
  let remoteOk = true;
  let manifest = null;
  try {
    manifest = JSON.parse(await fetchText(RAW_BASE + '/manifest.json', 2));
  } catch (e) {
    remoteOk = false;
    console.warn('[check] remote unreachable (' + e.message + '), falling back to lock file');
  }
  if (remoteOk) {
    const files = manifest && manifest[site];
    if (!Array.isArray(files)) { console.error('manifest has no list for site: ' + site); process.exit(2); }
    const fetched = new Map();
    for (const f of files) {
      let text = null;
      try { text = await fetchText(RAW_BASE + '/shared/' + f, 2); }
      catch (e) { remoteOk = false; console.warn('[check] remote fetch failed (' + f + '): ' + e.message + ', falling back to lock file'); break; }
      if (text === null) { console.error('FAIL ' + f + ': missing in truth source'); drift++; continue; }
      fetched.set(f, text);
      const local = readSafe(join(outDir, f));
      if (local === null || norm(local) !== norm(text)) {
        console.error('DRIFT ' + f + ': differs from fe-shared' + (local === null ? ' (missing locally)' : '') + ' - run npm run sync:shared');
        drift++;
      } else console.log('ok ' + f);
    }
    if (remoteOk) {
      for (const [destRel, srcKey] of (DERIVED[site] || [])) {
        const text = fetched.get(srcKey);
        if (text == null) { console.error('FAIL ' + destRel + ': derived source ' + srcKey + ' missing'); drift++; continue; }
        const local = readSafe(join(root, destRel));
        if (local === null || norm(local) !== norm(text)) {
          console.error('DRIFT ' + destRel + ': differs from ' + srcKey + (local === null ? ' (missing locally)' : '') + ' - run npm run sync:shared');
          drift++;
        } else console.log('ok ' + destRel + ' (derived)');
      }
    }
  }
  if (!remoteOk) { drift = checkByLock(); }
}

if (drift > 0) {
  console.error(checkMode ? ('sync:shared:check failed: ' + drift + ' drifted files') : ('sync:shared failed: ' + drift + ' files'));
  process.exit(1);
}
console.log(checkMode ? ('sync:shared:check passed (' + site + ')') : ('sync:shared done (' + site + ')'));
