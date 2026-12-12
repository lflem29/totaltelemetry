'use strict';

const fs = require('node:fs');
const path = require('node:path');

const nativePath = filename => path.toNamespacedPath(filename);

function physicalDirectory(directory) {
  const root = path.parse(directory).root;
  for (let folder = directory; folder !== root; folder = path.dirname(folder)) {
    if (!fs.lstatSync(nativePath(folder)).isDirectory()) {
      throw new Error('The certificate folder must be a physical directory.');
    }
  }
}

function copyTree(source, destination) {
  for (const name of fs.readdirSync(nativePath(source))) {
    const from = path.join(source,name);
    const to = path.join(destination,name);
    const attributes = fs.lstatSync(nativePath(from));
    if (attributes.isDirectory()) {
      fs.mkdirSync(nativePath(to));
      copyTree(from,to);
    } else if (attributes.isFile()) {
      // Create new files so they inherit the service folder's permissions.
      fs.writeFileSync(nativePath(to),fs.readFileSync(nativePath(from)),{flag:'wx'});
    } else {
      throw new Error('The certificate folder contains a redirected or unsupported item.');
    }
  }
}

function copyCertificates(source, destination) {
  if (!path.isAbsolute(source) || !path.isAbsolute(destination)) throw new Error('Use absolute certificate paths.');
  source = path.resolve(source);
  destination = path.resolve(destination);
  if (!fs.lstatSync(nativePath(source),{throwIfNoEntry:false}) ||
      fs.lstatSync(nativePath(destination),{throwIfNoEntry:false})) return;

  const parent = path.dirname(destination);
  physicalDirectory(source);
  physicalDirectory(parent);
  // Keep the incomplete copy beside the final folder so an interrupted copy cannot replace it.
  const temporary = fs.mkdtempSync(nativePath(path.join(parent,'.cert-')));
  try {
    copyTree(source,temporary);
    fs.renameSync(nativePath(temporary),nativePath(destination));
  } finally {
    fs.rmSync(nativePath(temporary),{recursive:true,force:true});
  }
}

if (require.main === module) {
  try {
    copyCertificates(...process.argv.slice(2));
  } catch (error) {
    console.error('Could not copy the existing HTTPS certificates. ' + error.message);
    process.exitCode = 1;
  }
}

module.exports = {copyCertificates};
