// Shares only the app's own files. "node serve.js" = this PC only. "node serve.js --wifi" = also your iPad on the same Wi-Fi.
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const files = { '/': ['index.html', 'text/html'], '/style.css': ['style.css', 'text/css'], '/logic.js': ['logic.js', 'text/javascript'], '/app.js': ['app.js', 'text/javascript'] };
const wifi = process.argv.includes('--wifi'), port = wifi ? 8124 : 8123;
http.createServer((q, r) => {
  const f = files[q.url.split('?')[0]]; if (!f) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': f[1] + '; charset=utf-8', 'Cache-Control': 'no-store' }); fs.createReadStream(path.join(__dirname, f[0])).pipe(r);
}).listen(port, wifi ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(`On this PC: http://localhost:${port}`);
  if (wifi) for (const [n, a] of Object.entries(os.networkInterfaces())) for (const i of a) if (i.family === 'IPv4' && !i.internal) console.log(`On your iPad, try: http://${i.address}:${port}  (${n})`);
});
