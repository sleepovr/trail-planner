'use strict';
// Trippin' in the Trees print helper: takes a PDF from the Trippin' server and prints it on a Brother HL-3040CN.
// The printer only understands Brother's own language, so Brother's Linux driver turns each page into it:
// PDF -> PostScript (pdftops) -> Brother filter -> the printer's port 9100.
// Runs beside the Trippin' container; only the Trippin' server talks to it, with a shared secret.
const http = require('node:http'), net = require('node:net'), fs = require('node:fs'), fsp = require('node:fs/promises');
const path = require('node:path'), os = require('node:os'), crypto = require('node:crypto'), { spawn } = require('node:child_process');

const PORT = +process.env.PORT || 8631;
const PRINTER = String(process.env.PRINTER_HOST || '').trim();
const PPORT = +process.env.PRINTER_PORT || 9100;
const TOKEN = String(process.env.PRINT_TOKEN || '');
const FILTER = process.env.FILTER || ['/opt/brother/Printers/hl3040cn/lpd/filterhl3040cn', '/usr/local/Brother/Printer/hl3040cn/lpd/filterhl3040cn'].find(p => fs.existsSync(p)) || '';
const MAX = 20 * 1024 * 1024;
const log = (...a) => console.log(new Date().toISOString(), ...a);

if (TOKEN.length < 16) { console.error('PRINT_TOKEN is missing or shorter than 16 characters; not starting.'); process.exit(1); }
if (!PRINTER) console.error('PRINTER_HOST is not set: jobs will fail until it is.');
if (!FILTER) console.error("Brother's filter for the HL-3040CN wasn't found: jobs will fail.");

const jobs = new Map(); let chain = Promise.resolve();
const keep = () => { const old = [...jobs.keys()].slice(0, Math.max(0, jobs.size - 50)); old.forEach(k => jobs.delete(k)); };

function sh(script, args, ms) {   // arguments go in as $1.., never into the script text
  return new Promise((ok, no) => {
    const c = spawn('sh', ['-c', script, 'sh', ...args], { stdio: ['ignore', 'ignore', 'pipe'] }); let err = '';
    c.stderr.on('data', d => { err = (err + d).slice(-2000); });
    const t = setTimeout(() => c.kill('SIGKILL'), ms);
    c.on('close', code => { clearTimeout(t); code === 0 ? ok() : no(new Error((err.trim().split('\n').pop() || 'stopped') + ' (code ' + code + ')')); });
  });
}
function send(file) {
  return new Promise((ok, no) => {
    // 20 s to answer; after that the printer may stop taking data for minutes while it prints big colour pages
    // (it reads more as its memory frees up), so only give up after 10 minutes of nothing
    let up = false;
    const s = net.connect({ host: PRINTER, port: PPORT, timeout: 20000 });
    s.on('timeout', () => s.destroy(new Error(up ? 'the printer stopped taking the job for 10 minutes' : "the printer didn't answer at " + PRINTER + ':' + PPORT)));
    s.on('error', no);
    s.on('connect', () => { up = true; s.setTimeout(600000); fs.createReadStream(file).on('error', no).pipe(s); });
    s.on('close', err => { if (!err) ok(); });
  });
}
async function work(job, pdf) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'job-'));
  try {
    const inp = path.join(dir, 'in.pdf'), ps = path.join(dir, 'in.ps'), prn = path.join(dir, 'out.prn');
    await fsp.writeFile(inp, pdf);
    job.state = 'converting';
    await sh('pdftops -level2 -paper match "$1" "$2"', [inp, ps], 120000);
    await sh('"$1" < "$2" > "$3"', [FILTER, ps, prn], 180000);
    const size = (await fsp.stat(prn)).size; if (size < 200) throw new Error("Brother's driver made an empty print job");
    job.state = 'sending';
    for (let i = 0; i < job.copies; i++) await send(prn);
    job.state = 'done'; log('printed', job.id, job.bytes, 'bytes in,', size, 'bytes to the printer, copies', job.copies);
  } catch (e) { job.state = 'failed'; job.error = e.message; log('failed', job.id, e.message); }
  finally { job.done = Date.now(); fsp.rm(dir, { recursive: true, force: true }).catch(() => { }); }
}
const authed = req => { const h = String(req.headers.authorization || ''), a = Buffer.from(h), b = Buffer.from('Bearer ' + TOKEN); return a.length === b.length && crypto.timingSafeEqual(a, b); };
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };

http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/health') return json(res, 200, { ok: true, printer: !!PRINTER, driver: !!FILTER });
    if (!authed(req)) return json(res, 401, { error: 'not allowed' });
    if (u.pathname === '/print' && req.method === 'POST') {
      const chunks = []; let n = 0;
      for await (const c of req) { n += c.length; if (n > MAX) return json(res, 413, { error: 'That PDF is too big to print (20 MB at most)' }); chunks.push(c); }
      const pdf = Buffer.concat(chunks); if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') return json(res, 400, { error: "That isn't a PDF" });
      const job = { id: crypto.randomBytes(6).toString('hex'), state: 'waiting', bytes: pdf.length, copies: Math.max(1, Math.min(5, parseInt(u.searchParams.get('copies'), 10) || 1)), at: Date.now() };
      jobs.set(job.id, job); keep();
      chain = chain.then(() => work(job, pdf));   // one job at a time
      return json(res, 202, { id: job.id, state: job.state });
    }
    const m = /^\/jobs\/([0-9a-f]{12})$/.exec(u.pathname);
    if (m && req.method === 'GET') { const j = jobs.get(m[1]); return j ? json(res, 200, { id: j.id, state: j.state, error: j.error || '' }) : json(res, 404, { error: 'no such job' }); }
    json(res, 404, { error: 'not found' });
  } catch (e) { json(res, 500, { error: e.message }); }
}).listen(PORT, () => log('print helper on port', PORT, '· printer', PRINTER || '(not set)', '· driver', FILTER || '(missing)'));
