'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { getConfig } = require('app-builder-lib/out/util/config/config');
const {
  IMAGE_FILE_MACHINE_AMD64,
  IMAGE_FILE_MACHINE_ARM64,
  readPeMachine,
  verifyUnpackedArm64Binary,
} = require('./verify-windows-arm64-binary.js');

// Redirect builder-util's logger before calling getConfig so stdout stays
// clean for node --test's structured IPC channel.
const builderUtilLog = require.resolve('builder-util/out/log', {
  paths: [require.resolve('app-builder-lib')],
});
require(builderUtilLog).log.stream = process.stderr;

const ROOT = join(__dirname, '..');
const WIN_ARM64_CONFIG = 'build/electron-builder.win-arm64.js';

const makeMinimalPeBuffer = (machine) => {
  const peOffset = 0x80;
  const buf = Buffer.alloc(peOffset + 64, 0);
  buf.writeUInt16LE(0x5a4d, 0); // 'MZ'
  buf.writeUInt32LE(peOffset, 0x3c);
  buf.writeUInt32LE(0x00004550, peOffset); // 'PE\0\0'
  buf.writeUInt16LE(machine, peOffset + 4);
  return buf;
};

test('win-arm64 config inherits shared exclusions and sets arm64 artifact names', async () => {
  const config = await getConfig(ROOT, join(ROOT, WIN_ARM64_CONFIG), null);

  assert.equal(config.nsis.artifactName, 'Super-Productivity-Setup-arm64.${ext}');
  assert.equal(config.portable.artifactName, '${name}-arm64.${ext}');
  assert.equal(config.nsis.packElevateHelper, false);
  const fileFilters = [config.files]
    .flat()
    .flatMap((entry) => (typeof entry === 'string' ? [entry] : entry?.filter || []));
  assert.ok(fileFilters.includes('!**/sharp/**'));

  const rawTargets = [config.win.target].flat();
  const targets = rawTargets.map((target) =>
    typeof target === 'string' ? target : target.target,
  );
  assert.deepEqual(targets, ['nsis', 'portable']);
  for (const target of rawTargets) {
    assert.deepEqual(target.arch, ['arm64']);
  }
});

test('package.json scripts target arm64 with win-arm64 config', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

  for (const scriptName of [
    'dist:win:arm64',
    'dist:win:arm64:only',
    'dist:win:arm64:dir',
  ]) {
    const cmd = pkg.scripts[scriptName];
    assert.ok(cmd, `Missing package.json script: ${scriptName}`);
    assert.match(cmd, /--arm64/);
    assert.ok(
      cmd.includes(`--config=${WIN_ARM64_CONFIG}`),
      `${scriptName} must pass --config=${WIN_ARM64_CONFIG}`,
    );
    assert.match(cmd, /--publish never/);
  }
});

test('GitHub workflow builds on windows-11-arm without stale @nx workaround', () => {
  const workflow = readFileSync(
    join(ROOT, '.github', 'workflows', 'windows-arm64-release.yml'),
    'utf8',
  );

  assert.match(workflow, /runs-on:\s*windows-11-arm/);
  assert.match(workflow, /dist:win:arm64:only/);
  assert.match(workflow, /verify-windows-arm64-binary\.js/);
  assert.match(workflow, /electron:verify-asar:win-arm64|verify-electron-requires\.js/);
  assert.doesNotMatch(workflow, /@nx\/nx-win32-x64-msvc/);
  assert.doesNotMatch(workflow, /appx/i);
});

test('readPeMachine identifies ARM64 (0xAA64) and rejects x64 (0x8664)', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sp-pe-arch-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const unpackedDir = join(dir, 'win-arm64-unpacked');
  mkdirSync(unpackedDir, { recursive: true });
  const exePath = join(unpackedDir, 'Super Productivity.exe');

  writeFileSync(exePath, makeMinimalPeBuffer(IMAGE_FILE_MACHINE_ARM64));
  assert.equal(readPeMachine(exePath), IMAGE_FILE_MACHINE_ARM64);
  const verified = verifyUnpackedArm64Binary(dir);
  assert.equal(verified.machine, IMAGE_FILE_MACHINE_ARM64);

  const x64ExePath = join(dir, 'x64.exe');
  writeFileSync(x64ExePath, makeMinimalPeBuffer(IMAGE_FILE_MACHINE_AMD64));
  assert.equal(readPeMachine(x64ExePath), IMAGE_FILE_MACHINE_AMD64);

  writeFileSync(exePath, makeMinimalPeBuffer(IMAGE_FILE_MACHINE_AMD64));
  assert.throws(() => verifyUnpackedArm64Binary(dir), /Expected ARM64 PE machine/);
});
