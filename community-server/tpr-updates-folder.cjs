'use strict';

const fs = require('node:fs/promises');
const {COPYFILE_EXCL} = require('node:fs').constants;
const path = require('node:path');
const {installerPattern,betaInstallerPattern,desktopInstallerMetadataPath} = require('./server.cjs');

const defaultTprUpdatesFolder = () => path.join(process.env.ProgramData,'Total Telemetry','TPR Updates');
const isLegacyTprUpdatesFolder = folder =>
  /[\\/]Total Telemetry Community Server TPR Edition V\d+\.\d+\.\d+(?: Update [a-f0-9]{8})?[\\/]TPR Updates[\\/]?$/i.test(folder);

async function migrateTprUpdatesFolder(source,destination) {
  await fs.mkdir(destination,{recursive:true});
  const entries = await fs.readdir(source,{withFileTypes:true}).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
  const files = new Set(entries.filter(entry => entry.isFile()).map(entry => entry.name));
  for (const name of files) {
    if (!installerPattern.test(name) && !betaInstallerPattern.test(name)) continue;
    const metadata = desktopInstallerMetadataPath(name);
    try {
      await fs.copyFile(path.join(source,name),path.join(destination,name),COPYFILE_EXCL);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      continue;
    }
    if (files.has(metadata)) {
      await fs.copyFile(path.join(source,metadata),path.join(destination,metadata),COPYFILE_EXCL).catch(error => {
        if (error.code !== 'EEXIST') throw error;
      });
    }
  }
}

if (require.main === module) {
  migrateTprUpdatesFolder(process.argv[2],process.argv[3]).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = {defaultTprUpdatesFolder,isLegacyTprUpdatesFolder,migrateTprUpdatesFolder};
