import { defineConfig } from 'vite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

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

function attachLatexMiddleware(middlewares) {
  middlewares.use('/api/compile-latex', async (req, res, next) => {
    if (req.method !== 'POST') return next();

    const pdflatexBin = resolvePdflatexBin();
    if (!pdflatexBin) {
      res.statusCode = 501;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Không tìm thấy pdflatex trên máy.' }));
      return;
    }

    let tmpDir = '';
    try {
      const body = await readJsonBody(req);
      let texSource = String(body.texSource || '');
      const images = Array.isArray(body.images) ? body.images : [];
      const filename = String(body.filename || 'De_cau_sai.pdf').replace(/[^a-zA-Z0-9._-]/g, '_');

      if (!texSource.trim()) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: 'Thiếu nội dung LaTeX.' }));
        return;
      }

      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-latex-'));
      const publicRoot = path.resolve(process.cwd(), 'public');

      // Materialize referenced images inside tmpDir so \includegraphics works cleanly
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
                texSource = texSource.replaceAll(placeholder, pngName);
                ok = fs.existsSync(targetFile);
              } else if (['.png', '.jpg', '.jpeg', '.pdf'].includes(ext)) {
                fs.copyFileSync(localPath, targetFile);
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
                texSource = texSource.replaceAll(placeholder, pngName);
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
          // Remove broken \includegraphics line so pdflatex still compiles smoothly
          const escaped = placeholder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          texSource = texSource.replace(new RegExp(`\\\\includegraphics\\[[^\\]]*\\]\\{${escaped}\\}`, 'g'), '');
        }
      }

      const texPath = path.join(tmpDir, 'main.tex');
      fs.writeFileSync(texPath, texSource, 'utf8');

      // Run pdflatex twice for accurate page numbering
      const runOpts = {
        cwd: tmpDir,
        timeout: 30000,
        env: { ...process.env, PATH: `/Library/TeX/texbin:${process.env.PATH || ''}` },
      };
      try {
        await execFileAsync(pdflatexBin, ['-interaction=nonstopmode', 'main.tex'], runOpts);
      } catch {
        // pdflatex returns non-zero on minor warnings/errors even when PDF is produced
      }
      try {
        await execFileAsync(pdflatexBin, ['-interaction=nonstopmode', 'main.tex'], runOpts);
      } catch {
        // Ignore non-fatal warnings if PDF exists
      }

      const pdfPath = path.join(tmpDir, 'main.pdf');
      if (!fs.existsSync(pdfPath)) {
        const logPath = path.join(tmpDir, 'main.log');
        const logTail = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').slice(-1200) : '';
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: 'Biên dịch LaTeX thất bại.', log: logTail }));
        return;
      }

      const pdfBytes = fs.readFileSync(pdfPath);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Content-Length', String(pdfBytes.length));
      res.end(pdfBytes);
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: err?.message || 'Lỗi biên dịch LaTeX.' }));
    } finally {
      if (tmpDir) {
        try {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch {
          // Ignore cleanup error
        }
      }
    }
  });
}

function localLatexPdfPlugin() {
  return {
    name: 'local-latex-pdf',
    configureServer(server) {
      attachLatexMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachLatexMiddleware(server.middlewares);
    },
  };
}

export default defineConfig({
  plugins: [localLatexPdfPlugin()],
  server: {
    port: 5173,
    strictPort: false,
  },
  preview: {
    port: 4173,
    strictPort: false,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('@supabase')) {
              return 'supabase';
            }
            return 'vendor';
          }
        },
      },
    },
  },
});
