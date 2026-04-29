'use strict';

const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

exports.default = async function afterPack(context) {
  const { electronPlatformName, appOutDir, packager } = context;

  if (electronPlatformName !== 'darwin') {
    return;
  }

  const appName = packager.appInfo.productFilename;
  const nodeFile = path.join(
    appOutDir,
    `${appName}.app`,
    'Contents',
    'Resources',
    'app.asar.unpacked',
    'node_modules',
    'better-sqlite3',
    'build',
    'Release',
    'better_sqlite3.node'
  );

  if (!fs.existsSync(nodeFile)) {
    console.warn(`afterPack: better_sqlite3.node not found at ${nodeFile}, skipping explicit signing`);
    return;
  }

  // Use SHA-1 hash to avoid ambiguity when multiple certs share the same name.
  const teamId = process.env.APPLE_TEAM_ID;
  const identityList = execSync('security find-identity -v -p codesigning').toString();
  const pattern = new RegExp(`([A-F0-9]{40})\\s+"Developer ID Application[^"]*${teamId || ''}`, 'i');
  const match = identityList.match(pattern);
  if (!match) {
    throw new Error('afterPack: no valid Developer ID Application certificate found in keychain');
  }
  const identity = match[1];

  console.log(`Signing native module with identity hash: ${identity}`);
  execSync(
    `codesign --force --sign "${identity}" --timestamp --options runtime "${nodeFile}"`,
    { stdio: 'inherit' }
  );
  console.log('Native module signed.');
};
