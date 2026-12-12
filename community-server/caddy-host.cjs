'use strict';

const {spawn} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function createCaddyHost(executable, directory, onUnexpectedExit) {
  let child;
  let closed;

  function start(hostname, port) {
    if (typeof hostname !== 'string' || hostname.length > 253 ||
        !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(hostname)) {
      throw new Error('Enter an HTTPS hostname without a protocol or port.');
    }
    if (!fs.existsSync(executable) || port === 80 || port === 443) {
      throw new Error('HTTPS requires bundled Caddy and a backend port other than 80 or 443.');
    }
    fs.mkdirSync(directory,{recursive:true});
    const file = path.join(directory,'Caddyfile');
    const storage = JSON.stringify(path.join(directory,'certificates').replaceAll('\\','/'));
    fs.writeFileSync(file,[
      '{','  admin off','  storage file_system {','    root ' + storage,'  }','}',
      hostname + ' {','  reverse_proxy 127.0.0.1:' + port,'}',''
    ].join('\n'));
    const process = spawn(executable,['run','--config',file,'--adapter','caddyfile'],{
      cwd:directory,windowsHide:true,stdio:['ignore','ignore','pipe']
    });
    child = process;
    closed = new Promise(resolve => process.once('close',resolve));
    return new Promise((resolve,reject) => {
      let output = '';
      let started = false;
      const timer = setTimeout(() => reject(new Error('Caddy did not report a successful start. ' + output)),10_000);
      process.stderr.setEncoding('utf8');
      process.stderr.on('data',chunk => {
        output = (output + chunk).slice(-3000);
        if (!started && output.includes('serving initial configuration')) {
          started = true;
          clearTimeout(timer);
          resolve();
        }
      });
      process.once('error',error => {
        clearTimeout(timer);
        reject(error);
      });
      process.once('close',() => {
        clearTimeout(timer);
        const unexpected = child === process;
        if (unexpected) child = undefined;
        if (!started) reject(new Error('Caddy could not start. ' + output));
        else if (unexpected) onUnexpectedExit(output);
      });
    });
  }

  function stop() {
    const process = child;
    child = undefined;
    if (process && process.exitCode === null) process.kill();
    return closed;
  }

  return {start,stop};
}

module.exports = {createCaddyHost};
