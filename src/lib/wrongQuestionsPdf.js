import { escapeHtml, renderLatexText } from './html.js';
import { formatAnswer } from './format.js';

export function getWrongReviewItems(items = []) {
  return items.filter((item) => !item.is_correct);
}

function stripQuestionPrefix(text = '') {
  return String(text || '').replace(/^Câu\s*\d+[\.\:\s]*/i, '').trim();
}

function stripMathForLength(str = '') {
  return String(str || '')
    .replace(/\\[a-zA-Z]+/g, 'x')
    .replace(/[{}$^_]/g, '')
    .trim();
}

function getMcqLayoutClass(choices = []) {
  const maxLen = Math.max(0, ...choices.map((c) => stripMathForLength(c).length));
  if (maxLen <= 18) return 'al-opts-4';
  if (maxLen <= 54) return 'al-opts-2';
  return 'al-opts-1';
}

// Replicate LaTeX \everymath{\displaystyle} so inline \frac renders full-size like AntiLatex
function applyDisplayStyleFractions(text = '') {
  return String(text || '').replace(/\\frac(?=\{)/g, '\\dfrac');
}

function formatCorrectAnswerForSolution(item) {
  if (item.type === 'tf4') {
    const arr = Array.isArray(item.correct_answer) ? item.correct_answer : [];
    if (!arr.length) return '';
    return arr
      .map((v, idx) => `${String.fromCharCode(97 + idx)}) ${v ? 'Đúng' : 'Sai'}`)
      .join(', ');
  }
  if (item.type === 'short') {
    const raw = item.correct_answer ?? item.accepted_answers;
    if (Array.isArray(raw)) return raw.join(' hoặc ');
    return String(raw ?? '').trim();
  }
  return formatAnswer(item.correct_answer ?? item.accepted_answers);
}

function absolutizeImageUrls(html = '', origin = '') {
  if (!origin) return html;
  return html.replace(/src="(\/[^"]+)"/g, (_, path) => `src="${origin}${path}"`);
}

function groupItemsByType(items = []) {
  const order = ['mcq', 'tf4', 'short'];
  const meta = {
    mcq: {
      heading: 'Câu trắc nghiệm nhiều phương án lựa chọn. Mỗi câu hỏi thí sinh chỉ chọn một phương án.',
    },
    tf4: {
      heading: 'Câu trắc nghiệm đúng sai. Trong mỗi ý a), b), c), d) thí sinh chọn đúng hoặc sai',
    },
    short: {
      heading: 'Câu trắc nghiệm trả lời ngắn',
    },
  };

  const groups = [];
  for (const type of order) {
    const list = items.filter((item) => (item.type || 'mcq') === type);
    if (list.length) {
      groups.push({ type, heading: meta[type].heading, items: list });
    }
  }
  return groups;
}

function sanitizeFileSlug(str = '') {
  return String(str || 'De_cau_sai')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || 'De_cau_sai';
}

function sanitizeTexText(raw = '') {
  let s = String(raw || '').trim();
  // Convert markdown bold **...** to \textbf{...}
  s = s.replace(/\*\*([^*]+)\*\*/g, '\\textbf{$1}');
  // Escape bare % outside comments (e.g. 20% -> 20\%)
  s = s.replace(/(^|[^\\])%/g, '$1\\%');
  // Replace common Unicode math symbols that pdflatex rejects
  const replacements = [
    ['≤', '$\\le$'],
    ['≥', '$\\ge$'],
    ['≠', '$\\ne$'],
    ['±', '$\\pm$'],
    ['×', '$\\times$'],
    ['·', '$\\cdot$'],
    ['∞', '$\\infty$'],
    ['°', '$^\\circ$'],
    ['→', '$\\to$'],
    ['⇒', '$\\Rightarrow$'],
    ['⇔', '$\\Leftrightarrow$'],
    ['π', '$\\pi$'],
    ['−', '-'],
    ['–', '--'],
    ['—', '---'],
  ];
  for (const [u, tex] of replacements) {
    if (s.includes(u)) s = s.split(u).join(tex);
  }
  return s;
}

function extractImagesForTex(text = '', imageBucket = []) {
  return String(text || '').replace(/!\[[^\]]*\]\(([^)]+)\)/g, (_, rawUrl) => {
    const cleanUrl = String(rawUrl || '').trim();
    const extMatch = /\.([a-zA-Z0-9]+)(?:\?.*)?$/.exec(cleanUrl);
    const ext = extMatch ? extMatch[1].toLowerCase() : 'png';
    if (ext === 'svg') return '';
    const safeExt = ['png', 'jpg', 'jpeg', 'webp', 'pdf'].includes(ext) ? ext : 'png';
    const placeholder = `img_${imageBucket.length}.${safeExt}`;
    imageBucket.push({ placeholder, src: cleanUrl });
    return `\n    \\begin{center}\n        \\includegraphics[width=0.42\\linewidth,height=5.5cm,keepaspectratio]{${placeholder}}\n    \\end{center}\n`;
  });
}

export function buildAntiLatexCompilePayload({
  title,
  studentName = '',
  items = [],
  includeSolutions = false,
  scope = 'wrong',
}) {
  const cleanTitle = String(title || (scope === 'all' ? 'Đề thi' : 'Đề ôn tập câu sai')).trim();
  const isAll = scope === 'all';
  const modeLabel = isAll
    ? (includeSolutions ? 'Đáp án và lời giải chi tiết' : 'Đề bài')
    : (includeSolutions ? 'Lời giải chi tiết các câu sai' : 'Hệ thống các câu sai cần ôn tập');
  const fileSuffix = isAll
    ? (includeSolutions ? 'Loi_giai' : 'De')
    : (includeSolutions ? 'Loi_giai_cau_sai' : 'De_cau_sai');
  const fileName = `${sanitizeFileSlug(cleanTitle)}_${fileSuffix}.pdf`;
  const groups = groupItemsByType(items);
  const images = [];

  let qCounter = 0;
  const bodyBlocks = [];

  for (const group of groups) {
    bodyBlocks.push(`\\subsubsection*{${group.heading}}\n`);
    bodyBlocks.push(`\\begin{enumerate}`);
    if (qCounter > 0) {
      bodyBlocks.push(`    \\setcounter{enumi}{${qCounter}}`);
    }

    for (const item of group.items) {
      qCounter += 1;
      const promptWithImgs = extractImagesForTex(stripQuestionPrefix(item.prompt || ''), images);
      const prompt = sanitizeTexText(promptWithImgs);
      let block = `    \\item ${prompt}`;

      if (group.type === 'mcq') {
        const choices = (item.choices || []).map((c) => sanitizeTexText(c));
        const layout = getMcqLayoutClass(choices);
        const letters = ['A', 'B', 'C', 'D'];
        const sep = /\\end\{center\}\s*$/.test(prompt) ? '\n    ' : '\\\\\n    ';
        if (layout === 'al-opts-4') {
          block += sep + choices.map((c, i) => `\\optS{${letters[i]}}{${c}}`).join('\\choicesepS');
        } else if (layout === 'al-opts-2') {
          const row1 = choices.slice(0, 2).map((c, i) => `\\optM{${letters[i]}}{${c}}`).join('\\choicesepM');
          const row2 = choices.slice(2, 4).map((c, i) => `\\optM{${letters[i + 2]}}{${c}}`).join('\\choicesepM');
          block += `${sep}${row1}\\\\\n    ${row2}`;
        } else {
          block += sep + choices.map((c, i) => `\\textbf{${letters[i]}.} ${c}`).join('\\\\\n    ');
        }
      } else if (group.type === 'tf4') {
        const stmts = (item.settings?.statements || []).map((s) => sanitizeTexText(s));
        block += `\n    \\begin{enumerate}\n` + stmts.map((s) => `        \\item ${s}`).join('\n') + `\n    \\end{enumerate}`;
      }

      if (includeSolutions) {
        const ans = formatCorrectAnswerForSolution(item);
        const explWithImgs = extractImagesForTex(String(item.settings?.explanation || '').trim(), images);
        const expl = sanitizeTexText(explWithImgs).replace(/\n+/g, '\\\\\n    ');
        block += `\n\n    \\noindent\\textbf{Lời giải}\\\\`;
        if (expl) block += `\n    ${expl}\\\\`;
        if (group.type === 'mcq' && ans) {
          block += `\n    Chọn \\textbf{${ans}}.`;
        } else if (group.type === 'short' && ans) {
          block += `\n    \\textbf{Đáp số:} $${ans}$.`;
        } else if (group.type === 'tf4' && ans) {
          block += `\n    \\textbf{Đáp án:} ${ans}.`;
        }
      }

      bodyBlocks.push(block + '\n');
    }

    bodyBlocks.push(`\\end{enumerate}\n`);
  }

  const safeTitle = sanitizeTexText(cleanTitle);
  const safeStudent = sanitizeTexText(studentName);

  const texSource = `\\documentclass[11pt,a4paper,openany]{article}
\\usepackage[utf8]{inputenc}
\\usepackage[vietnamese]{babel}
\\usepackage{amsmath,amssymb,amsfonts,enumitem,fancyhdr,tikz,lipsum,lmodern,fouriernc,float,graphicx,array,multirow,longtable,multicol}
\\everymath{\\displaystyle}
\\usepackage[left=2cm,right=1.5cm,top=2cm,bottom=2cm]{geometry}

% --- Page Style ---
\\pagestyle{fancy}
\\fancyhf{}
\\lhead{Hướng tới kì thi THPTQG 2027}
\\rhead{${safeTitle}}
\\renewcommand{\\headrulewidth}{0.4pt}
\\fancyfoot[L]{${safeTitle}${safeStudent ? ` -- ${safeStudent}` : ''}}
\\fancyfoot[R]{Trang \\thepage}
\\renewcommand{\\footrulewidth}{0.4pt}

% --- List settings ---
\\setlist[enumerate, 1]{label=\\textbf{Câu \\arabic*:}, leftmargin=*, align=left, itemsep=1.5\\baselineskip, after=\\vspace{0.5\\baselineskip}}
\\setlist[enumerate, 2]{label=\\alph*), leftmargin=2em, itemsep=0.5\\baselineskip, before=\\vspace{-0.5em}, after=\\vspace{-0.5em}}

% --- Choice formatting commands ---
\\newlength{\\letterboxwidth}
\\setlength{\\letterboxwidth}{0.035\\linewidth}
\\newlength{\\lettercontentspace}
\\setlength{\\lettercontentspace}{0.75em}
\\newlength{\\contentboxwidthS}
\\setlength{\\contentboxwidthS}{0.17\\linewidth}
\\newcommand{\\choicesepS}{\\hspace{0.08\\linewidth}}
\\newcommand{\\optS}[2]{\\makebox[\\letterboxwidth][l]{\\textbf{#1.}}\\hspace{\\lettercontentspace}\\makebox[\\contentboxwidthS][l]{#2}}
\\newlength{\\contentboxwidthM}
\\setlength{\\contentboxwidthM}{0.38\\linewidth}
\\newcommand{\\choicesepM}{\\hspace{0.16\\linewidth}}
\\newcommand{\\optM}[2]{\\makebox[\\letterboxwidth][l]{\\textbf{#1.}}\\hspace{\\lettercontentspace}\\makebox[\\contentboxwidthM][l]{#2}}
\\newlength{\\contentboxwidthL}
\\setlength{\\contentboxwidthL}{0.44\\linewidth}
\\newcommand{\\choicesepL}{\\hfill}
\\newcommand{\\optL}[2]{\\makebox[\\letterboxwidth][l]{\\textbf{#1.}}\\hspace{\\lettercontentspace}\\makebox[\\contentboxwidthL][l]{#2}}

\\begin{document}

\\section*{${safeTitle.toUpperCase()}}
\\subsection*{${modeLabel}${safeStudent ? ` -- ${safeStudent}` : ''}}

${bodyBlocks.join('\n')}
\\end{document}
`;

  return { texSource, images, fileName };
}

export function buildAntiLatexTexSource(opts) {
  return buildAntiLatexCompilePayload(opts).texSource;
}

export function buildAntiLatexPrintHtml({
  title,
  studentName = '',
  items = [],
  includeSolutions = false,
  scope = 'wrong',
  origin = typeof window !== 'undefined' ? window.location.origin : '',
}) {
  const isAll = scope === 'all';
  const cleanTitle = String(title || (isAll ? 'Đề thi' : 'Đề ôn tập câu sai')).trim();
  const modeLabel = isAll
    ? (includeSolutions ? 'Đáp án và lời giải chi tiết' : 'Đề bài')
    : (includeSolutions ? 'Lời giải chi tiết các câu sai' : 'Hệ thống các câu sai cần ôn tập');
  const fileSuffix = isAll
    ? (includeSolutions ? 'Loi_giai' : 'De')
    : (includeSolutions ? 'Loi_giai_cau_sai' : 'De_cau_sai');
  const docFileName = `${sanitizeFileSlug(cleanTitle)}_${fileSuffix}`;
  const groups = groupItemsByType(items);
  const texSource = buildAntiLatexTexSource({ title: cleanTitle, studentName, items, includeSolutions, scope });

  const renderMath = (raw) => absolutizeImageUrls(renderLatexText(applyDisplayStyleFractions(raw)), origin);

  let qCounter = 0;
  const sectionsHtml = groups
    .map((group) => {
      const questionsHtml = group.items
        .map((item) => {
          qCounter += 1;
          const cleanPrompt = stripQuestionPrefix(item.prompt || '');
          const promptHtml = renderMath(cleanPrompt);

          let bodyHtml = '';
          if (group.type === 'mcq') {
            const choices = item.choices || [];
            const layoutCls = getMcqLayoutClass(choices);
            const letters = ['A', 'B', 'C', 'D'];
            bodyHtml = `
              <div class="al-opts ${layoutCls}">
                ${choices
                  .map(
                    (choice, idx) => `
                      <div class="al-opt">
                        <span class="al-opt-key">${letters[idx] || String.fromCharCode(65 + idx)}.</span>
                        <span class="al-opt-val">${renderMath(choice)}</span>
                      </div>
                    `,
                  )
                  .join('')}
              </div>
            `;
          } else if (group.type === 'tf4') {
            const stmts = item.settings?.statements || [];
            bodyHtml = `
              <ol class="al-tf-list">
                ${stmts
                  .map(
                    (stmt, idx) => `
                      <li class="al-tf-item">
                        <span class="al-tf-key">${String.fromCharCode(97 + idx)})</span>
                        <span class="al-tf-val">${renderMath(stmt)}</span>
                      </li>
                    `,
                  )
                  .join('')}
              </ol>
            `;
          }

          let solutionHtml = '';
          if (includeSolutions) {
            const correctText = formatCorrectAnswerForSolution(item);
            const explRaw = String(item.settings?.explanation || '').trim();
            const explHtml = explRaw ? renderMath(explRaw) : '';
            let closingHtml = '';
            if (group.type === 'mcq' && correctText) {
              closingHtml = `<div class="al-sol-ans">Chọn <strong>${escapeHtml(correctText)}</strong>.</div>`;
            } else if (group.type === 'short' && correctText) {
              closingHtml = `<div class="al-sol-ans"><strong>Đáp số:</strong> ${renderMath(`$${correctText}$`)}.</div>`;
            } else if (group.type === 'tf4' && correctText) {
              closingHtml = `<div class="al-sol-ans"><strong>Đáp án:</strong> ${escapeHtml(correctText)}.</div>`;
            }

            solutionHtml = `
              <div class="al-sol">
                <div class="al-sol-title">Lời giải</div>
                ${explHtml ? `<div class="al-sol-body">${explHtml}</div>` : ''}
                ${closingHtml}
              </div>
            `;
          }

          return `
            <article class="al-q">
              <div class="al-q-row">
                <div class="al-q-num">Câu ${qCounter}:</div>
                <div class="al-q-content">
                  <div class="al-q-prompt">${promptHtml}</div>
                  ${bodyHtml}
                  ${solutionHtml}
                </div>
              </div>
            </article>
          `;
        })
        .join('');

      return `
        <section class="al-section">
          <h3 class="al-sec-title">${escapeHtml(group.heading)}</h3>
          ${questionsHtml}
        </section>
      `;
    })
    .join('');

  const footerLeft = `${cleanTitle}${studentName ? ` — ${studentName}` : ''}`;

  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(docFileName)}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 20mm 15mm 20mm 20mm;
      @top-left {
        content: "Hướng tới kì thi THPTQG 2027";
        font-family: 'New Century Schoolbook', 'Century Schoolbook', 'TeX Gyre Schola', 'STIX Two Text', Georgia, serif;
        font-size: 9.5pt;
        color: #000000;
        border-bottom: 0.4pt solid #000000;
        padding-bottom: 3pt;
        margin-bottom: 8pt;
        vertical-align: bottom;
      }
      @top-right {
        content: ${JSON.stringify(cleanTitle)};
        font-family: 'New Century Schoolbook', 'Century Schoolbook', 'TeX Gyre Schola', 'STIX Two Text', Georgia, serif;
        font-size: 9.5pt;
        color: #000000;
        border-bottom: 0.4pt solid #000000;
        padding-bottom: 3pt;
        margin-bottom: 8pt;
        vertical-align: bottom;
      }
      @bottom-left {
        content: ${JSON.stringify(footerLeft)};
        font-family: 'New Century Schoolbook', 'Century Schoolbook', 'TeX Gyre Schola', 'STIX Two Text', Georgia, serif;
        font-size: 9.5pt;
        color: #000000;
        border-top: 0.4pt solid #000000;
        padding-top: 3pt;
        margin-top: 8pt;
        vertical-align: top;
      }
      @bottom-right {
        content: "Trang " counter(page);
        font-family: 'New Century Schoolbook', 'Century Schoolbook', 'TeX Gyre Schola', 'STIX Two Text', Georgia, serif;
        font-size: 9.5pt;
        color: #000000;
        border-top: 0.4pt solid #000000;
        padding-top: 3pt;
        margin-top: 8pt;
        vertical-align: top;
      }
    }

    * {
      box-sizing: border-box;
    }

    html, body {
      margin: 0;
      padding: 0;
      background: #ECEEE8;
      color: #000000;
      font-family: 'New Century Schoolbook', 'Century Schoolbook', 'TeX Gyre Schola', 'STIX Two Text', Georgia, serif;
      font-size: 11pt;
      line-height: 1.44;
      text-rendering: optimizeLegibility;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }

    /* Screen preview toolbar (hidden on print) */
    .al-toolbar {
      position: sticky;
      top: 0;
      z-index: 50;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 20px;
      background: #181B16;
      color: #F7F7F2;
      font-family: 'Google Sans', ui-sans-serif, system-ui, sans-serif;
      font-size: 13px;
    }
    .al-toolbar-info {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .al-toolbar-title {
      font-weight: 700;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .al-toolbar-status {
      font-size: 12px;
      color: rgba(247, 247, 242, 0.72);
    }
    .al-toolbar-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }
    .al-btn {
      height: 32px;
      padding: 0 14px;
      border-radius: 9999px;
      border: 1px solid rgba(247, 247, 242, 0.24);
      background: rgba(247, 247, 242, 0.1);
      color: #F7F7F2;
      font-family: inherit;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
    }
    .al-btn:hover { background: rgba(247, 247, 242, 0.2); }
    .al-btn--primary {
      background: #F7F7F2;
      color: #181B16;
      border-color: #F7F7F2;
    }
    .al-btn--primary:hover { background: #E4E6DE; }

    /* A4 Sheet on screen (exact AntiLatex geometry: left 2cm, right 1.5cm, top/bottom 2cm) */
    .al-sheet {
      width: 210mm;
      min-height: 297mm;
      margin: 20px auto 40px;
      padding: 16mm 15mm 16mm 20mm;
      background: #FFFFFF;
      box-shadow: 0 4px 24px rgba(0, 0, 0, 0.08);
      display: flex;
      flex-direction: column;
    }

    /* Screen-only preview of fancyhdr header & footer (print uses @page margin boxes!) */
    .al-screen-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 16px;
      padding-bottom: 3pt;
      margin-bottom: 14pt;
      border-bottom: 0.4pt solid #000000;
      font-size: 9.5pt;
    }
    .al-screen-body {
      flex: 1;
    }
    .al-screen-foot {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 16px;
      padding-top: 3pt;
      margin-top: 20pt;
      border-top: 0.4pt solid #000000;
      font-size: 9.5pt;
    }

    /* Exact AntiLatex section / subsection / subsubsection hierarchy */
    .al-doc-title {
      margin: 0 0 8pt;
      font-size: 15.5pt;
      font-weight: 700;
      line-height: 1.26;
      text-transform: uppercase;
    }
    .al-doc-sub {
      margin: 0 0 10pt;
      font-size: 12pt;
      font-weight: 700;
      line-height: 1.35;
    }
    .al-sec-title {
      margin: 12pt 0 9pt;
      font-size: 11pt;
      font-weight: 700;
      line-height: 1.35;
    }

    /* Question blocks matching enumitem (leftmargin=*, itemsep=1.5\baselineskip) */
    .al-q {
      margin-bottom: 16pt;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .al-q-row {
      display: grid;
      grid-template-columns: auto 1fr;
      column-gap: 5.5pt;
      align-items: baseline;
    }
    .al-q-num {
      font-weight: 700;
      white-space: nowrap;
    }
    .al-q-content {
      min-width: 0;
    }
    .al-q-prompt p {
      margin: 0 0 4pt;
    }
    .al-q-prompt p:last-child {
      margin-bottom: 0;
    }
    .al-q-prompt img,
    .al-sol-body img {
      display: block;
      margin: 8pt auto;
      max-width: 55%;
      max-height: 200px;
      width: auto;
      height: auto;
      object-fit: contain;
    }

    /* MCQ options matching \optS (4 col), \optM/\optL (2 col), 1 col */
    .al-opts {
      display: grid;
      gap: 4pt 14pt;
      margin-top: 4pt;
    }
    .al-opts-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .al-opts-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .al-opts-1 { grid-template-columns: 1fr; }

    .al-opt {
      display: flex;
      align-items: baseline;
      gap: 0.65em;
      min-width: 0;
    }
    .al-opt-key {
      font-weight: 700;
      flex-shrink: 0;
    }
    .al-opt-val {
      min-width: 0;
    }

    /* TF4 statements matching enumitem level 2 (leftmargin=2em, itemsep=0.5\baselineskip) */
    .al-tf-list {
      list-style: none;
      margin: 5pt 0 0;
      padding: 0 0 0 18pt;
      display: flex;
      flex-direction: column;
      gap: 5.5pt;
    }
    .al-tf-item {
      display: flex;
      align-items: baseline;
      gap: 6pt;
    }
    .al-tf-key {
      flex-shrink: 0;
    }

    /* Pure AntiLatex solution block (NO box, NO background, NO left border!) */
    .al-sol {
      margin-top: 8pt;
    }
    .al-sol-title {
      font-weight: 700;
      margin-bottom: 2pt;
    }
    .al-sol-body p {
      margin: 0 0 3pt;
    }
    .al-sol-body p:last-child {
      margin-bottom: 0;
    }
    .al-sol-ans {
      margin-top: 3pt;
    }

    mjx-container {
      font-size: 100% !important;
    }

    @media print {
      html, body {
        background: #FFFFFF;
      }
      .al-toolbar,
      .al-screen-head,
      .al-screen-foot {
        display: none !important;
      }
      .al-sheet {
        width: auto;
        min-height: 0;
        margin: 0;
        padding: 0;
        box-shadow: none;
        display: block;
      }
    }
  </style>
  <script>
    window.MathJax = {
      tex: {
        inlineMath: [['$', '$'], ['\\\\(', '\\\\)']],
        displayMath: [['$$', '$$'], ['\\\\[', '\\\\]']]
      },
      svg: { fontCache: 'global' }
    };
  </script>
  <script src="https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-svg.js"></script>
</head>
<body>
  <div class="al-toolbar">
    <div class="al-toolbar-info">
      <span class="al-toolbar-title">${escapeHtml(modeLabel)} (${items.length} câu)</span>
      <span class="al-toolbar-status" id="al-status">Đang dựng công thức LaTeX...</span>
    </div>
    <div class="al-toolbar-actions">
      <button type="button" class="al-btn" id="al-download-tex">Tải file .tex</button>
      <button type="button" class="al-btn al-btn--primary" id="al-print-btn">Lưu PDF / In</button>
    </div>
  </div>

  <main class="al-sheet">
    <header class="al-screen-head">
      <span>Hướng tới kì thi THPTQG 2027</span>
      <span>${escapeHtml(cleanTitle)}</span>
    </header>

    <div class="al-screen-body">
      <h1 class="al-doc-title">${escapeHtml(cleanTitle)}</h1>
      <p class="al-doc-sub">${escapeHtml(modeLabel)}${studentName ? ` &mdash; ${escapeHtml(studentName)}` : ''}</p>
      ${sectionsHtml}
    </div>

    <footer class="al-screen-foot">
      <span>${escapeHtml(footerLeft)}</span>
      <span>Trang 1</span>
    </footer>
  </main>

  <script>
    const TEX_SOURCE = ${JSON.stringify(texSource)};
    const TEX_FILENAME = ${JSON.stringify(`${docFileName}.tex`)};

    document.getElementById('al-print-btn')?.addEventListener('click', () => window.print());
    document.getElementById('al-download-tex')?.addEventListener('click', () => {
      const blob = new Blob([TEX_SOURCE], { type: 'application/x-tex;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = TEX_FILENAME;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    async function waitForReadyAndPrint() {
      const statusEl = document.getElementById('al-status');
      try {
        if (window.MathJax?.startup?.promise) {
          await window.MathJax.startup.promise;
          if (window.MathJax.typesetPromise) {
            await window.MathJax.typesetPromise();
          }
        }
        const imgs = Array.from(document.querySelectorAll('img'));
        await Promise.all(
          imgs.map((img) =>
            img.complete
              ? Promise.resolve()
              : new Promise((resolve) => {
                  img.addEventListener('load', resolve, { once: true });
                  img.addEventListener('error', resolve, { once: true });
                }),
          ),
        );
        if (statusEl) statusEl.textContent = 'Sẵn sàng lưu PDF';
        setTimeout(() => window.print(), 250);
      } catch (err) {
        if (statusEl) statusEl.textContent = 'Bấm "Lưu PDF / In" để xuất file';
      }
    }

    window.addEventListener('load', waitForReadyAndPrint);
  </script>
</body>
</html>`;
}

export async function exportExamPdf({
  title,
  studentName = '',
  items = [],
  includeSolutions = false,
  scope = 'wrong',
}) {
  const targetItems = scope === 'all' ? items : getWrongReviewItems(items);
  if (!targetItems.length) {
    return { ok: false, reason: 'empty' };
  }

  // Try compiling a real LaTeX PDF via local pdflatex:
  // 1) Same-origin Vite dev middleware (when running on localhost)
  // 2) Local LaTeX Bridge daemon on 127.0.0.1:4179 (works even from deployed HTTPS web link!)
  const payload = buildAntiLatexCompilePayload({
    title,
    studentName: scope === 'all' ? '' : studentName,
    items: targetItems,
    includeSolutions,
    scope,
  });

  const isLocalHost = ['localhost', '127.0.0.1'].includes(window.location.hostname);
  const endpoints = isLocalHost
    ? ['/api/compile-latex', 'http://127.0.0.1:4179/api/compile-latex']
    : ['http://127.0.0.1:4179/api/compile-latex'];

  for (const endpoint of endpoints) {
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          texSource: payload.texSource,
          images: payload.images,
          filename: payload.fileName,
          siteOrigin: window.location.origin,
        }),
      });

      if (resp.ok && (resp.headers.get('content-type') || '').includes('application/pdf')) {
        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = payload.fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        return { ok: true, count: targetItems.length, engine: 'pdflatex', fileName: payload.fileName };
      }
    } catch {
      // Try next endpoint or fall back to browser print preview
    }
  }

  const popup = window.open('', '_blank');
  if (!popup) {
    return { ok: false, reason: 'blocked' };
  }

  const html = buildAntiLatexPrintHtml({
    title,
    studentName: scope === 'all' ? '' : studentName,
    items: targetItems,
    includeSolutions,
    scope,
    origin: window.location.origin,
  });

  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  return { ok: true, count: targetItems.length, engine: 'browser' };
}

export async function openWrongQuestionsPdf(opts) {
  return exportExamPdf({ ...opts, scope: opts?.scope || 'wrong' });
}
