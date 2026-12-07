import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execute, comparisonCliVersion } from './capture.mjs';
import { requireThat, sha256 } from './contracts.mjs';

const cli = fileURLToPath(new URL('../node_modules/.bin/pulse', import.meta.url));
const limit = 64 * 1024 * 1024;

function reportBytes(path) {
  const full = resolve(path);
  requireThat(realpathSync(full) === full, 'Comparison paths cannot traverse symbolic links');
  const stat = lstatSync(full);
  requireThat(stat.isFile() && stat.size > 0 && stat.size <= limit, 'Expected a bounded regular report file');
  const data = readFileSync(full);
  requireThat(data.length > 0 && data.length <= limit, 'Report exceeds byte limit');
  return data;
}

export function compareReports({ before, after, output }) {
  const base = reportBytes(before), head = reportBytes(after);
  const dir = resolve(output);
  requireThat(realpathSync(dirname(dir)) === dirname(dir), 'Comparison output cannot traverse symbolic links');
  const cwd = mkdtempSync(join(tmpdir(), 'pulse-report-compare-'));
  try {
    const version = execute(cli, ['--version'], { cwd }).trim();
    requireThat(version === comparisonCliVersion, 'Installed comparison CLI differs from the action pin');
    // Both formats read the same snapshot. CLI bookkeeping stays in the temporary directory.
    writeFileSync(join(cwd, 'base.json'), base);
    writeFileSync(join(cwd, 'head.json'), head);
    const args = ['compare', 'base.json', 'head.json'];
    const json = Buffer.from(execute(cli, [...args, '--json'], { cwd }));
    const comparison = JSON.parse(json);
    execute(cli, [...args, '--html', '--out', 'compare.html'], { cwd });
    const html = reportBytes(join(cwd, 'compare.html'));
    const receipt = {
      schemaVersion: 'pulse.report-action.compare-receipt.v1', adapter: 'pulse-compare', packageVersion: version,
      inputs: { beforeSha256: sha256(base), afterSha256: sha256(head) },
      comparisonHash: comparison.comparisonHash, compatibility: comparison.compatibility.status,
      files: [{ path: 'compare.json', bytes: json.length, sha256: sha256(json) },
        { path: 'compare.html', bytes: html.length, sha256: sha256(html) }],
    };
    mkdirSync(dir);
    try {
      writeFileSync(join(dir, 'compare.json'), json, { flag: 'wx' });
      writeFileSync(join(dir, 'compare.html'), html, { flag: 'wx' });
      writeFileSync(join(dir, 'compare-receipt.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
    } catch (error) {
      rmSync(dir, { recursive: true, force: true });
      throw error;
    }
    return receipt;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [before, after, output, ...extra] = process.argv.slice(2);
  requireThat(before && after && output && !extra.length, 'Usage: compare-reports <before.json> <after.json> <new-output-directory>');
  console.log(JSON.stringify(compareReports({ before, after, output }), null, 2));
}
