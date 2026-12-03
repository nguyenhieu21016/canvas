import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const PORT = Number(process.env.LATEX_PORT || 4179);
const HOST = '127.0.0.1';

function resolvePdflatexBin() {
  const candidates = [
    '/Library/TeX/texbin/pdflatex',
    '/usr/local/texlive/2025/bin/universal-darwin/pdflatex',
    '/usr/local/texlive/2024/bin/universal-darwin/pdflatex',
    '/usr/bin/pdflatex',
    'pdflatex',
  ];
  for (const bin of candidates) {
    if (bin === 'pdflatex' || fs.existsSync(bin)) return bin;
  }
  return null;
}

function setCorsHeaders(req, res) {
  const origin = req.headers.origin || '*';
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 15 * 1024 * 1024) {
        reject(new Error('Payload quá lớn'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

async function compileLatexToPdf({ texSource, images = [], siteOrigin = '' }) {
  const pdflatexBin = resolvePdflatexBin();
  if (!pdflatexBin) {
    throw new Error('Không tìm thấy pdflatex trên máy.');
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-latex-'));
  const publicRoot = path.resolve(process.cwd(), 'public');

  try {
    let source = String(texSource || '');

    for (const img of images) {
      const placeholder = String(img?.placeholder || '');
      const src = String(img?.src || '').trim();
      if (!placeholder || !src) continue;

      let targetFile = path.join(tmpDir, placeholder);
      let ok = false;

      try {
        if (src.startsWith('/')) {
          const rel = src.replace(/^\/+/, '');
          const localPath = path.resolve(publicRoot, rel);
          if (localPath.startsWith(publicRoot + path.sep) && fs.existsSync(localPath)) {
            const ext = path.extname(localPath).toLowerCase();
            if (ext === '.webp') {
              const pngName = placeholder.replace(/\.[^.]+$/, '.png');
              targetFile = path.join(tmpDir, pngName);
              await execFileAsync('sips', ['-s', 'format', 'png', localPath, '--out', targetFile], { timeout: 10000 });
              source = source.replaceAll(placeholder, pngName);
              ok = fs.existsSync(targetFile);
            } else if (['.png', '.jpg', '.jpeg', '.pdf'].includes(ext)) {
              fs.copyFileSync(localPath, targetFile);
              ok = true;
            }
          } else if (siteOrigin) {
            const resp = await fetch(`${siteOrigin}${src}`, { signal: AbortSignal.timeout(8000) });
            if (resp.ok) {
              const buf = Buffer.from(await resp.arrayBuffer());
              fs.writeFileSync(targetFile, buf);
              ok = true;
            }
          }
        } else if (/^https?:\/\//i.test(src)) {
          const resp = await fetch(src, { signal: AbortSignal.timeout(8000) });
          if (resp.ok) {
            const buf = Buffer.from(await resp.arrayBuffer());
            const ext = path.extname(placeholder).toLowerCase();
            if (ext === '.webp') {
              const rawWebp = path.join(tmpDir, `raw_${placeholder}`);
              const pngName = placeholder.replace(/\.[^.]+$/, '.png');
              targetFile = path.join(tmpDir, pngName);
              fs.writeFileSync(rawWebp, buf);
              await execFileAsync('sips', ['-s', 'format', 'png', rawWebp, '--out', targetFile], { timeout: 10000 });
              source = source.replaceAll(placeholder, pngName);
              ok = fs.existsSync(targetFile);
            } else if (['.png', '.jpg', '.jpeg', '.pdf'].includes(ext)) {
              fs.writeFileSync(targetFile, buf);
              ok = true;
            }
          }
        }
      } catch {
        ok = false;
      }

      if (!ok) {
        const escaped = placeholder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        source = source.replace(new RegExp(`\\\\includegraphics\\[[^\\]]*\\]\\{${escaped}\\}`, 'g'), '');
      }
    }

    fs.writeFileSync(path.join(tmpDir, 'main.tex'), source, 'utf8');

    const runOpts = {
      cwd: tmpDir,
      timeout: 30000,
      env: { ...process.env, PATH: `/Library/TeX/texbin:${process.env.PATH || ''}` },
    };
    try {
      await execFileAsync(pdflatexBin, ['-interaction=nonstopmode', 'main.tex'], runOpts);
    } catch {
      // Allow non-fatal LaTeX warnings
    }
    try {
      await execFileAsync(pdflatexBin, ['-interaction=nonstopmode', 'main.tex'], runOpts);
    } catch {
      // Allow non-fatal LaTeX warnings
    }

    const pdfPath = path.join(tmpDir, 'main.pdf');
    if (!fs.existsSync(pdfPath)) {
      throw new Error('Biên dịch LaTeX thất bại.');
    }
    return fs.readFileSync(pdfPath);
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
  }
}

const server = http.createServer(async (req, res) => {
  setCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.url === '/health' && req.method === 'GET') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true, pdflatex: Boolean(resolvePdflatexBin()) }));
    return;
  }

  if (req.url === '/api/compile-latex' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const filename = String(body.filename || 'De_cau_sai.pdf').replace(/[^a-zA-Z0-9._-]/g, '_');
      const pdfBytes = await compileLatexToPdf({
        texSource: body.texSource,
        images: body.images,
        siteOrigin: body.siteOrigin || req.headers.origin || '',
      });
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Content-Length', String(pdfBytes.length));
      res.end(pdfBytes);
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: err?.message || 'Lỗi biên dịch LaTeX.' }));
    }
    return;
  }

  res.statusCode = 404;
  res.end('Not found');
});

server.listen(PORT, HOST, () => {
  console.log(`[Canvas LaTeX Bridge] Đang lắng nghe tại http://${HOST}:${PORT} (pdflatex: ${resolvePdflatexBin() || 'không tìm thấy'})`);
});
