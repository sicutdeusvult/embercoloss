// Dependency-free local exhibit. Serves only an explicit allowlist; never loads the production server.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
const arg = process.argv.indexOf('--port'); const port = Number(arg >= 0 ? process.argv[arg+1] : 4180);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid port');
const files = new Map([
  ['/', ['../tour/index.html','text/html']], ['/index.html',['../tour/index.html','text/html']],
  ['/tour.mjs',['../tour/tour.mjs','text/javascript']], ['/tour.css',['../tour/tour.css','text/css']],
  ['/solana/parity-core.mjs',['../solana/parity-core.mjs','text/javascript']],
  ['/solana/nyclose.mjs',['../solana/nyclose.mjs','text/javascript']],
  ['/solana/basis-core.mjs',['../solana/basis-core.mjs','text/javascript']],
  ['/logo.png',['../public/brand/ember-192.png','image/png']],
]);
const server = createServer(async (req,res) => {
  const headers = {'cache-control':'no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'self'; connect-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"};
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405,headers); return res.end('Read-only'); }
  const path = new URL(req.url,'http://127.0.0.1').pathname;
  if (!files.has(path)) { res.writeHead(404,headers); return res.end('Not found'); }
  try { const [file,type] = files.get(path); const data = await readFile(new URL(file,import.meta.url)); res.writeHead(200,{...headers,'content-type':type,'content-length':data.length});res.end(req.method==='HEAD'?undefined:data); }
  catch {res.writeHead(500,headers);res.end('Missing exhibit file');}
});
server.on('error', e => { console.error(e.message); process.exitCode = 1; });
server.listen(port,'127.0.0.1',()=>console.log(`Ember offline calculation tour (synthetic inputs): http://127.0.0.1:${port}\nCtrl+C to stop.`));
