'use strict';

const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const [executable] = process.argv.slice(2);
const helper = path.join(path.dirname(executable),'resources','app','certificate-copy.cjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(),'certificate migration '));
const fullPath = path.toNamespacedPath;
const source = path.join(root,'Desktop profile with a long path '.repeat(3).trim(),'Caddy','certificates');
const destination = path.join(root,'New Windows service with a long path '.repeat(3).trim(),'Caddy','certificates');
const hostname = 'long-community-certificate-test.example.com';
const relative = path.join('certificates','acme-v02.api.letsencrypt.org-directory',hostname,hostname + '.crt');

function copy(from = source, to = destination) {
  execFileSync(executable,[helper,from,to],{
    encoding:'utf8',env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},windowsHide:true
  });
}

function write(filename,content) {
  fs.mkdirSync(fullPath(path.dirname(filename)),{recursive:true});
  fs.writeFileSync(fullPath(filename),content);
}

try {
  assert.ok(path.join(source,relative).length > 260);
  assert.ok(path.join(destination,relative).length > 260);
  write(path.join(source,relative),'existing HTTPS certificate');
  fs.mkdirSync(fullPath(path.dirname(destination)),{recursive:true});
  copy();
  assert.equal(fs.readFileSync(fullPath(path.join(destination,relative)),'utf8'),'existing HTTPS certificate');

  write(path.join(source,relative),'different certificate');
  copy();
  assert.equal(fs.readFileSync(fullPath(path.join(destination,relative)),'utf8'),'existing HTTPS certificate');

  const redirected = path.join(root,'redirected');
  fs.mkdirSync(redirected);
  fs.symlinkSync(redirected,fullPath(path.join(source,'redirected')),'junction');
  const rejectedDestination = path.join(path.dirname(destination),'rejected');
  assert.throws(() => copy(source,rejectedDestination),/redirected or unsupported item/);
  assert.ok(!fs.existsSync(fullPath(rejectedDestination)));
  assert.deepEqual(fs.readdirSync(fullPath(path.dirname(destination))),['certificates']);
  console.log('Preserved the certificate tree across Windows paths longer than 260 characters.');
} finally {
  fs.rmSync(fullPath(root),{recursive:true,force:true});
}
