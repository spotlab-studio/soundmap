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

  console.log(`Signing native module: ${nodeFile}`);
  execSync(
    `codesign --force --sign "Developer ID Application" --timestamp --options runtime "${nodeFile}"`,
    { stdio: 'inherit' }
  );
  console.log('Native module signed.');
};
