'use strict';

const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const {once} = require('node:events');
const {randomUUID} = require('node:crypto');
const {viewerHandoff} = require('./handoff.cjs');

const assets = new Set(['index.html','demo.js','terrain.js','view.js']);

async function serveReplay(packet) {
  const data = JSON.stringify(viewerHandoff(packet));
  const prefix = '/' + randomUUID() + '/';
  const server = http.createServer(async (request,response) => {
    if (request.method !== 'GET' || request.headers.host !== '127.0.0.1:' + server.address()?.port ||
        !request.url.startsWith(prefix)) {
      response.writeHead(404).end();
      return;
    }
    const file = request.url.slice(prefix.length).split('?')[0] || 'index.html';
    response.setHeader('Cache-Control','no-store');
    response.setHeader('Referrer-Policy','no-referrer');
    response.setHeader('X-Content-Type-Options','nosniff');
    response.setHeader('Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'");
    if (file === 'handoff.json') {
      response.setHeader('Content-Type','application/json; charset=utf-8');
      response.end(data);
      return;
    }
    if (!assets.has(file)) {
      response.writeHead(404).end();
      return;
    }
    try {
      const content = await fs.readFile(path.join(__dirname,file));
      response.setHeader('Content-Type',file.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/javascript; charset=utf-8');
      response.end(content);
    } catch {
      response.writeHead(500).end();
    }
  });

  const listening = once(server,'listening');
  server.listen(0,'127.0.0.1');
  await listening;
  server.unref();
  return {url:'http://127.0.0.1:' + server.address().port + prefix, close:() => server.close()};
}

module.exports = {serveReplay};
