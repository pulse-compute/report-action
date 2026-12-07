import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareReports } from '../../src/compare-reports.mjs';
import { execute } from '../../src/capture.mjs';
import { sha256 } from '../../src/contracts.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const before = join(root, 'fixtures/before.json'), after = join(root, 'fixtures/after.json');
function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pulse-compare-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test('real retained reports produce shared-engine JSON and offline HTML without rewriting input provenance', t => {
  const dir = temporary(t), output = join(dir, 'comparison');
  const inputs = [readFileSync(before), readFileSync(after)];
  const receipt = compareReports({ before, after, output });
  const comparison = JSON.parse(readFileSync(join(output, 'compare.json')));
  const html = readFileSync(join(output, 'compare.html'), 'utf8');
  const embedded = html.match(/<script id="pulse-comparison-data" type="application\/json">([\s\S]*?)<\/script>/)[1];
  assert.ok(embedded.includes(comparison.comparisonHash.value));
  const pulse = fileURLToPath(new URL('../../node_modules/.bin/pulse', import.meta.url));
  execute(pulse, ['compare', before, after, '--html', '--out', 'expected.html'], { cwd: dir });
  assert.equal(html, readFileSync(join(dir, 'expected.html'), 'utf8'));
  assert.deepEqual(comparison.comparisonHash, receipt.comparisonHash);
  assert.equal(receipt.packageVersion, '1.0.0-rc.1');
  assert.equal(receipt.adapter, 'pulse-compare');
  assert.equal(receipt.compatibility, 'different-build');
  assert.equal(comparison.sources.before.producer.pulseVersion, '1.0.0-beta.9');
  assert.equal(comparison.sources.after.producer.pulseVersion, '1.0.0-beta.10');
  assert.equal(comparison.sources.before.provenance.revision, null);
  assert.equal(comparison.sources.after.provenance.revision, null);
  assert.deepEqual(readFileSync(before), inputs[0]); assert.deepEqual(readFileSync(after), inputs[1]);
  for (const file of receipt.files) {
    const actual = readFileSync(join(output, file.path));
    assert.equal(actual.length, file.bytes); assert.equal(sha256(actual), file.sha256);
  }
});
test('identical capsule retains genuine zero deltas and shared-engine no-change result', t => {
  const dir = temporary(t), output = join(dir, 'same');
  const receipt = compareReports({ before: after, after, output });
  const c = JSON.parse(readFileSync(join(output, 'compare.json')));
  assert.equal(c.summary.artifactBytes.delta, 0); assert.deepEqual(c.sections, []);
  assert.deepEqual(c.metadataChanges, []);
  assert.equal(receipt.inputs.beforeSha256, receipt.inputs.afterSha256);
});
test('malformed and tampered capsules fail before creating outputs', t => {
  const dir = temporary(t), invalid = join(dir, 'invalid.json');
  for (const value of ['{}', '{bad-json', JSON.stringify({ ...JSON.parse(readFileSync(after)), capsuleHash: { algorithm: 'sha256', value: '0'.repeat(64) } })]) {
    writeFileSync(invalid, value);
    assert.throws(() => compareReports({ before: invalid, after, output: join(dir, 'rejected') }));
    assert.equal(existsSync(join(dir, 'rejected')), false);
  }
});
test('refuses input symlinks and existing output directories', t => {
  const dir = temporary(t), linked = join(dir, 'linked.json'); symlinkSync(after, linked);
  assert.throws(() => compareReports({ before: linked, after, output: join(dir, 'out') }), /symbolic links/);
  assert.throws(() => compareReports({ before, after, output: dir }), /EEXIST/);
});
