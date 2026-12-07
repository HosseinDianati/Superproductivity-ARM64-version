#!/usr/bin/env node
'use strict';

const { spawnSync } = require('node:child_process');
const { existsSync, readFileSync, statSync } = require('node:fs');
const { join } = require('node:path');

const IMAGE_FILE_MACHINE_ARM64 = 0xaa64;
const IMAGE_FILE_MACHINE_AMD64 = 0x8664;
const EXPECTED_EXES = [
  'Super-Productivity-Setup-arm64.exe',
  'superProductivity-arm64.exe',
];
const ARM64_PAYLOAD = '$PLUGINSDIR/app-arm64.7z';
const X64_PAYLOAD = '$PLUGINSDIR/app-64.7z';

const formatHex = (value) => `0x${value.toString(16).toUpperCase().padStart(4, '0')}`;

const formatMiB = (bytes) => `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;

/**
 * Reads the COFF Machine field from a Windows PE executable header.
 * @param {string} filePath
 * @returns {number}
 */
const readPeMachine = (filePath) => {
  const buf = readFileSync(filePath);
  if (buf.length < 0x40) {
    throw new Error(`File too small to be a PE binary: ${filePath}`);
  }
  const dosMagic = buf.readUInt16LE(0);
  if (dosMagic !== 0x5a4d) {
    throw new Error(`Invalid DOS header magic (${formatHex(dosMagic)}) in ${filePath}`);
  }
  const peOffset = buf.readUInt32LE(0x3c);
  if (peOffset + 6 > buf.length) {
    throw new Error(`Truncated PE header at offset ${peOffset} in ${filePath}`);
  }
  const peSignature = buf.readUInt32LE(peOffset);
  if (peSignature !== 0x00004550) {
    throw new Error(
      `Invalid PE signature (0x${peSignature.toString(16).toUpperCase()}) in ${filePath}`,
    );
  }
  return buf.readUInt16LE(peOffset + 4);
};

/**
 * Verifies the unpacked Electron executable is native Windows ARM64 (0xAA64).
 * @param {string} buildDir
 * @returns {{ exePath: string, machine: number, sizeBytes: number }}
 */
const verifyUnpackedArm64Binary = (buildDir) => {
  const exePath = join(buildDir, 'win-arm64-unpacked', 'Super Productivity.exe');
  if (!existsSync(exePath)) {
    throw new Error(`Unpacked ARM64 executable not found: ${exePath}`);
  }
  const sizeBytes = statSync(exePath).size;
  const machine = readPeMachine(exePath);
  if (machine !== IMAGE_FILE_MACHINE_ARM64) {
    throw new Error(
      `Expected ARM64 PE machine (${formatHex(IMAGE_FILE_MACHINE_ARM64)}) in ${exePath}, got ${formatHex(machine)}`,
    );
  }
  return { exePath, machine, sizeBytes };
};

/**
 * Verifies standalone ARM64 NSIS/Portable executables exist, are non-empty,
 * and (when 7z is available) contain only the arm64 payload.
 * @param {string} buildDir
 * @param {{ sevenZipCmd?: string, require7z?: boolean }} [options]
 * @returns {Array<{ name: string, exePath: string, sizeBytes: number, payloadChecked: boolean }>}
 */
const verifyArm64Exes = (buildDir, { sevenZipCmd, require7z = false } = {}) => {
  const results = [];
  let warnedMissing7z = false;

  for (const name of EXPECTED_EXES) {
    const exePath = join(buildDir, name);
    if (!existsSync(exePath)) {
      throw new Error(`Expected ARM64 executable not found: ${exePath}`);
    }
    const sizeBytes = statSync(exePath).size;
    if (sizeBytes <= 0) {
      throw new Error(`ARM64 executable is empty: ${exePath}`);
    }

    const res = spawnSync(sevenZipCmd || '7z', ['l', '-slt', '-tNsis', exePath], {
      encoding: 'utf8',
    });

    let payloadChecked = false;
    if (res.error && res.error.code === 'ENOENT') {
      if (require7z) {
        throw new Error(
          `7z executable not found (${sevenZipCmd || '7z'}) while --require-7z is enabled`,
        );
      }
      if (!warnedMissing7z) {
        console.warn('Warning: 7z not found on PATH; skipping NSIS payload inspection.');
        warnedMissing7z = true;
      }
    } else if (res.status !== 0) {
      const detail = (res.stderr || res.error?.message || `exit ${res.status}`).trim();
      throw new Error(`Could not inspect NSIS payloads in ${name}: ${detail}`);
    } else {
      const archivePaths = res.stdout
        .split(/\r?\n/)
        .filter((line) => line.startsWith('Path = '))
        .map((line) => line.slice(7).replace(/\\/g, '/'));

      if (!archivePaths.includes(ARM64_PAYLOAD)) {
        throw new Error(`${name} is missing ${ARM64_PAYLOAD}`);
      }
      if (archivePaths.includes(X64_PAYLOAD)) {
        throw new Error(`${name} unexpectedly includes x64 payload ${X64_PAYLOAD}`);
      }
      payloadChecked = true;
    }

    results.push({ name, exePath, sizeBytes, payloadChecked });
  }

  return results;
};

const parseArgs = (argv) => {
  let buildDir = '.tmp/app-builds';
  let checkExes = false;
  let require7z = false;

  for (const arg of argv) {
    if (arg === '--check-exes') {
      checkExes = true;
    } else if (arg === '--require-7z') {
      require7z = true;
    } else if (!arg.startsWith('-')) {
      buildDir = arg;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return { buildDir, checkExes, require7z };
};

if (require.main === module) {
  try {
    const { buildDir, checkExes, require7z } = parseArgs(process.argv.slice(2));
    const unpacked = verifyUnpackedArm64Binary(buildDir);
    console.log(
      `Verified unpacked ARM64 binary: ${unpacked.exePath} (machine=${formatHex(unpacked.machine)}, ${formatMiB(unpacked.sizeBytes)})`,
    );

    if (checkExes) {
      const exes = verifyArm64Exes(buildDir, { require7z });
      for (const exe of exes) {
        const payloadStatus = exe.payloadChecked
          ? 'NSIS arm64-only payload verified'
          : 'NSIS payload check skipped (no 7z)';
        console.log(`  ${exe.name}: ${formatMiB(exe.sizeBytes)} (${payloadStatus})`);
      }
    }
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

module.exports = {
  EXPECTED_EXES,
  IMAGE_FILE_MACHINE_AMD64,
  IMAGE_FILE_MACHINE_ARM64,
  readPeMachine,
  verifyArm64Exes,
  verifyUnpackedArm64Binary,
};
