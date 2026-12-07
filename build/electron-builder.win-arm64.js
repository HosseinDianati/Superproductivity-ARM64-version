'use strict';

const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { load } = require('js-yaml');

// Standalone Windows ARM64-only build (NSIS installer + Portable .exe) for GitHub Releases.
// Loads ./electron-builder.yaml directly and restricts win.target to arm64 only (YAML
// `extends` concatenates target arrays and CLI `--arm64` does not strip per-target
// `arch: [arm64, x64]` entries from the parent config).
// Checked by tools/verify-windows-arm64-config.test.js.
const baseConfig = load(
  readFileSync(join(__dirname, '..', 'electron-builder.yaml'), 'utf8'),
);

module.exports = {
  ...baseConfig,
  extends: null,
  win: {
    ...baseConfig.win,
    target: [
      { target: 'nsis', arch: ['arm64'] },
      { target: 'portable', arch: ['arm64'] },
    ],
  },
  nsis: {
    ...baseConfig.nsis,
    artifactName: 'Super-Productivity-Setup-arm64.${ext}',
  },
  portable: {
    ...baseConfig.portable,
    artifactName: '${name}-arm64.${ext}',
  },
};
