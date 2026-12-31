import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const DOC = path.join(ROOT, 'docs/JOB_CONTRACT.md');

function sourceFiles(dir = path.join(ROOT, 'tgcloud')) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

/** Every `runtime.*` literal the isolate can emit. */
function emittedTypes() {
  const types = new Set();
  for (const file of sourceFiles()) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/'runtime\.[a-z_]+'/g)) types.add(m[0].slice(1, -1));
  }
  return types;
}

/** Rows of the contract tables, with the payload-key cell parsed. */
function documentedRows() {
  const rows = [];
  for (const line of fs.readFileSync(DOC, 'utf8').split('\n')) {
    const cells = line.split('|').map((cell) => cell.trim());
    if (!line.startsWith('|') || cells.length < 5) continue;
    const typeCell = cells[1];
    const types = [...typeCell.matchAll(/`(runtime\.[a-z_]+)`/g)].map((m) => m[1]);
    if (!types.length) continue;
    const keys = new Set(
      [...cells[3].matchAll(/`([^`]+)`/g)]
        .flatMap((m) => m[1].split(/[^A-Za-z0-9_]+/))
        .filter(Boolean),
    );
    rows.push({ types, keys, emittedBy: cells[2], responsibility: cells[4] });
  }
  return rows;
}

/** Balanced-brace payload of every `enqueue*(…)` call, with top-level keys. */
function callSites() {
  const sites = [];
  for (const file of sourceFiles()) {
    const src = fs.readFileSync(file, 'utf8');
    const re = /enqueue(?:Job|PanelJob)?\(\s*(?:ctx,\s*)?'([^']+)'/g;
    let m;
    while ((m = re.exec(src))) {
      const open = src.indexOf('(', m.index);
      let depth = 0;
      let end = -1;
      for (let i = open; i < src.length; i += 1) {
        if (src[i] === '(') depth += 1;
        else if (src[i] === ')') { depth -= 1; if (!depth) { end = i; break; } }
      }
      const call = src.slice(open, end + 1);
      const keys = new Set([...call.matchAll(/(?:^|[,{\s])([a-z_][a-z0-9_]*)\s*:/g)].map((k) => k[1]));
      keys.delete('job_id');
      sites.push({ file: path.relative(ROOT, file), type: m[1], keys });
    }
  }
  return sites;
}

test('the job contract documents exactly the types the isolate emits', async () => {
  const rows = documentedRows();
  assert.ok(rows.length >= 15, 'the contract tables should cover every job family');

  const documented = new Set(rows.flatMap((row) => row.types));
  const emitted = emittedTypes();

  const undocumented = [...emitted].filter((type) => !documented.has(type)).sort();
  assert.deepEqual(undocumented, [], `undocumented job types: ${undocumented.join(', ')}`);

  const phantom = [...documented].filter((type) => !emitted.has(type)).sort();
  assert.deepEqual(phantom, [], `documented but never emitted: ${phantom.join(', ')}`);

  assert.equal(documented.size, emitted.size);
});

test('every documented row names an emitter and a worker responsibility', async () => {
  for (const row of documentedRows()) {
    assert.ok(row.emittedBy.length > 3, `${row.types[0]} needs an "emitted by" cell`);
    assert.ok(row.responsibility.length > 10, `${row.types[0]} needs a responsibility cell`);
    for (const type of row.types) {
      assert.match(type, /^runtime\.[a-z_]+$/, `${type} is not a canonical job type`);
    }
  }
});

test('static call-site payloads stay inside the documented key lists', async () => {
  const documented = new Map();
  for (const row of documentedRows()) {
    for (const type of row.types) documented.set(type, row.keys);
  }

  const sites = callSites();
  assert.ok(sites.length >= 10, 'the scraper should see the static call sites');

  for (const site of sites) {
    const allowed = documented.get(site.type);
    assert.ok(allowed, `${site.type} is emitted from ${site.file} but not documented`);
    for (const key of site.keys) {
      assert.ok(
        allowed.has(key),
        `${site.type} payload key "${key}" (${site.file}) is missing from docs/JOB_CONTRACT.md`,
      );
    }
  }
});

test('the contract keeps the envelope and the two authority rules', async () => {
  const doc = fs.readFileSync(DOC, 'utf8');
  for (const column of ['job_id', 'idempotency_key', 'chat_id', 'type', 'payload_json', 'status', 'attempts', 'last_error', 'available_at']) {
    assert.ok(doc.includes(column), `envelope column ${column} must be documented`);
  }
  assert.match(doc, /panel's chat is authoritative/i);
  assert.match(doc, /No credentials in payloads/i);
  assert.match(doc, /tests\/job_contract\.test\.mjs/);

  // The doc is linked from the architecture audit so it is discoverable.
  const audit = fs.readFileSync(path.join(ROOT, 'docs/SERVERLESS_ARCHITECTURE_AUDIT.md'), 'utf8');
  assert.ok(audit.includes('JOB_CONTRACT.md'), 'the architecture audit should link the contract');
});
