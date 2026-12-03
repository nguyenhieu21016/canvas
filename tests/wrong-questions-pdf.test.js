import { describe, expect, it } from 'vitest';
import {
  getWrongReviewItems,
  buildAntiLatexCompilePayload,
  buildAntiLatexPrintHtml,
  buildAntiLatexTexSource,
} from '../src/lib/wrongQuestionsPdf.js';

const SAMPLE_ITEMS = [
  {
    type: 'mcq',
    prompt: 'Câu 1. Tìm đạo hàm của $y = x^2$.',
    choices: ['$2x$', '$x$', '$x^2$', '$2$'],
    correct_answer: 'A',
    is_correct: true,
    settings: { explanation: "$y' = 2x$." },
  },
  {
    type: 'mcq',
    prompt: 'Câu 2. Cho hình lập phương như hình vẽ. Tính $\\frac{1}{2}$.\n![Hình](/bank-images/chude15-hetruc/q35.jpeg)',
    choices: ['$(1;0;1)$', '$(0;1;1)$', '$(1;1;0)$', '$(1;1;1)$'],
    correct_answer: 'C',
    is_correct: false,
    settings: { explanation: 'Ta có $\\overrightarrow{A\'C\'} = (1;1;0)$.' },
  },
  {
    type: 'tf4',
    prompt: 'Câu 3. Xét các mệnh đề sau:',
    correct_answer: [true, false, true, false],
    is_correct: false,
    settings: {
      statements: ['Mệnh đề a', 'Mệnh đề b', 'Mệnh đề c', 'Mệnh đề d'],
      explanation: 'Giải thích từng mệnh đề.',
    },
  },
  {
    type: 'short',
    prompt: 'Câu 4. Tính giá trị $P = 2+3$.',
    correct_answer: '5',
    is_correct: false,
    settings: { explanation: '$2+3 = 5$.' },
  },
];

describe('wrongQuestionsPdf', () => {
  it('filters only incorrect review items', () => {
    const wrong = getWrongReviewItems(SAMPLE_ITEMS);
    expect(wrong).toHaveLength(3);
    expect(wrong.map((i) => i.type)).toEqual(['mcq', 'tf4', 'short']);
  });

  it('builds AntiLatex exam-only HTML with display-style fractions and exact @page rules', () => {
    const wrong = getWrongReviewItems(SAMPLE_ITEMS);
    const html = buildAntiLatexPrintHtml({
      title: 'Đề kiểm tra Chương 3',
      studentName: 'Nguyễn Minh Anh',
      items: wrong,
      includeSolutions: false,
      origin: 'http://localhost:5173',
    });

    expect(html).toContain('Hướng tới kì thi THPTQG 2027');
    expect(html).toContain('margin: 20mm 15mm 20mm 20mm;');
    expect(html).toContain('content: "Trang " counter(page);');
    expect(html).toContain('\\dfrac{1}{2}');
    expect(html).toContain('Câu 1:');
    expect(html).toContain('Câu 2:');
    expect(html).toContain('Câu 3:');
    expect(html).toContain('src="http://localhost:5173/bank-images/chude15-hetruc/q35.jpeg"');
    expect(html).not.toContain('class="al-sol"');
  });

  it('builds pure AntiLatex solution HTML matching main_with_solutions.tex', () => {
    const wrong = getWrongReviewItems(SAMPLE_ITEMS);
    const html = buildAntiLatexPrintHtml({
      title: 'Đề kiểm tra Chương 3',
      studentName: 'Nguyễn Minh Anh',
      items: wrong,
      includeSolutions: true,
      origin: 'http://localhost:5173',
    });

    expect(html).toContain('class="al-sol"');
    expect(html).toContain('<div class="al-sol-title">Lời giải</div>');
    expect(html).toContain('Chọn <strong>C</strong>.');
    expect(html).toContain('<strong>Đáp án:</strong> a) Đúng, b) Sai, c) Đúng, d) Sai.');
    expect(html).toContain('<strong>Đáp số:</strong> $5$.');
    expect(html).toContain('Giải thích từng mệnh đề.');
  });

  it('builds verbatim AntiLatex .tex source with fouriernc and solution syntax', () => {
    const wrong = getWrongReviewItems(SAMPLE_ITEMS);
    const texExam = buildAntiLatexTexSource({
      title: 'Đề Chương 3',
      studentName: 'Minh Anh',
      items: wrong,
      includeSolutions: false,
    });
    const texSol = buildAntiLatexTexSource({
      title: 'Đề Chương 3',
      studentName: 'Minh Anh',
      items: wrong,
      includeSolutions: true,
    });

    expect(texExam).toContain('fouriernc');
    expect(texExam).toContain('\\lhead{Hướng tới kì thi THPTQG 2027}');
    expect(texExam).not.toContain('\\noindent\\textbf{Lời giải}\\\\');
    expect(texSol).toContain('\\noindent\\textbf{Lời giải}\\\\');
    expect(texSol).toContain('Chọn \\textbf{C}.');
    expect(texSol).toContain('\\textbf{Đáp số:} $5$.');
  });

  it('supports scope="all" for exporting full exam and full solutions', () => {
    const fullExam = buildAntiLatexCompilePayload({
      title: 'Đề Chương 3',
      items: SAMPLE_ITEMS,
      includeSolutions: false,
      scope: 'all',
    });
    const fullSol = buildAntiLatexCompilePayload({
      title: 'Đề Chương 3',
      items: SAMPLE_ITEMS,
      includeSolutions: true,
      scope: 'all',
    });

    expect(fullExam.fileName).toBe('De_Chuong_3_De.pdf');
    expect(fullExam.texSource).toContain('Đề bài');
    expect(fullExam.texSource).not.toContain('Lời giải');
    expect(fullSol.fileName).toBe('De_Chuong_3_Loi_giai.pdf');
    expect(fullSol.texSource).toContain('Đáp án và lời giải chi tiết');
    expect(fullSol.texSource).toContain('Chọn \\textbf{A}.');
  });
});
