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

  // Resolve the exact cert name to avoid ambiguity when multiple Developer ID certs exist.
  const teamId = process.env.APPLE_TEAM_ID;
  const identityList = execSync('security find-identity -v -p codesigning').toString();
  const pattern = new RegExp(`"(Developer ID Application[^"]*${teamId ? teamId : ''}[^"]*)"`);
  const match = identityList.match(pattern);
  const identity = match ? match[1] : 'Developer ID Application';

  console.log(`Signing native module with identity: ${identity}`);
  execSync(
    `codesign --force --sign "${identity}" --timestamp --options runtime "${nodeFile}"`,
    { stdio: 'inherit' }
  );
  console.log('Native module signed.');
};
