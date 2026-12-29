import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {timezoneCatalog} from '../scripts/timetable-timezones.mjs';

test('CI installs the catalogue timezone dependency only for the test process', () => {
  const workflow = readFileSync(new URL('../.github/workflows/site.yml', import.meta.url), 'utf8');
  const validate = workflow.slice(workflow.indexOf('  validate:'), workflow.indexOf('      - name: Check JavaScript syntax'));
  assert.ok(validate.includes(`--only-binary=:all: --no-deps --target "$RUNNER_TEMP/atlas-test-python" tzdata==${timezoneCatalog.package_version}`));
  assert.match(validate, /run: \|\n\s+python3 -m pip install --only-binary=:all:/, 'colon-bearing shell arguments require a YAML block scalar');
  assert.match(validate, /PYTHONPATH: \$\{\{ runner.temp \}\}\/atlas-test-python\n\s+PYTHONTZPATH: ''/);
  assert.ok(validate.includes(`tzdata.__version__ == "${timezoneCatalog.package_version}" and tzdata.IANA_VERSION == "${timezoneCatalog.iana_version}"`));
  assert.match(validate, /npm test/);
  assert.doesNotMatch(validate, /continue-on-error|sudo|break-system-packages/);
});

test('production GTFS compilation uses the pinned clock data, including IANA links', () => {
  const workflow = readFileSync(new URL('../.github/workflows/service-frequency.yml',import.meta.url),'utf8');
  const compile = workflow.slice(workflow.indexOf('\n  compile:'),workflow.indexOf('\n  assemble:'));
  const pin = readFileSync(new URL('../scripts/timetable-tzdata.txt',import.meta.url),'utf8').trim();
  assert.equal(pin.split(' ')[0], 'tzdata==' + timezoneCatalog.package_version);
  assert.match(pin,/^tzdata==\d+\.\d+ --hash=sha256:[\da-f]{64}$/);
  assert.equal(workflow.match(/- scripts\/timetable-tzdata\.txt/g)?.length, 2);
  assert.match(compile,/pip install --only-binary=:all: --no-deps --require-hashes --target "\$RUNNER_TEMP\/atlas-zones" -r scripts\/timetable-tzdata\.txt/);
  const step = compile.slice(compile.indexOf('- name: Compile every eligible feed')).split('\n      - name:')[0];
  assert.match(step,/PYTHONPATH: \$\{\{ runner.temp \}\}\/atlas-zones\n\s+PYTHONTZPATH: ''/);
  assert.ok(compile.includes("tzdata.IANA_VERSION != '" + timezoneCatalog.iana_version + "'"));
  assert.ok(compile.includes("hashlib.sha256(zones).hexdigest() != '" + timezoneCatalog.source_sha256 + "'"));
  assert.ok(compile.includes(`PYTHONPATH="$RUNNER_TEMP/atlas-zones" PYTHONTZPATH='' python3 -`));
  assert.match(compile,/for name in zones\.decode\(\)\.splitlines\(\):\s+zoneinfo.ZoneInfo\(name\)[\s\S]*python3 scripts\/global-service-frequency\.py/);
  assert.doesNotMatch(compile,/continue-on-error|break-system-packages/);
  const compiler = readFileSync(new URL('../scripts/global-service-frequency.py',import.meta.url),'utf8');
  assert.match(compiler,/signature=hashlib\.sha256\([\s\S]*'timezone_database':file_hash\(str\(ROOT\/'scripts'\/'timetable-tzdata\.txt'\)\)/);
});
