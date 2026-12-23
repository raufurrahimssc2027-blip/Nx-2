import React, { useLayoutEffect, useRef } from 'react';
import katex from 'katex';
import 'katex/dist/contrib/mhchem';
import 'katex/dist/katex.min.css';
import { Calculator, CheckCircle2, FlaskConical, Info, ListChecks } from 'lucide-react';

interface MathFormattedTextProps {
  content: string;
  className?: string;
}

type BlockType = 'text' | 'FORMULA' | 'REACTION' | 'SOLUTION' | 'ANSWER' | 'NOTE';

interface ParsedSection {
  type: BlockType;
  body: string;
}

const SECTION_TAGS = ['FORMULA', 'REACTION', 'SOLUTION', 'ANSWER', 'NOTE'] as const;

const KatexNode: React.FC<{ latex: string; displayMode?: boolean; invertColor?: boolean }> = ({
  latex,
  displayMode = false,
  invertColor = false,
}) => {
  const containerRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    try {
      katex.render(latex, el, {
        displayMode,
        throwOnError: false,
        trust: false,
        strict: false,
      });
    } catch {
      el.textContent = cleanFallbackMathText(latex);
    }
  }, [latex, displayMode]);

  if (displayMode) {
    return (
      <span
        ref={containerRef}
        className={`block max-w-full overflow-x-auto overflow-y-hidden py-1 no-scrollbar ${
          invertColor ? 'text-white' : 'text-[var(--text-primary)]'
        }`}
      />
    );
  }

  return (
    <span
      ref={containerRef}
      className={`inline-block align-middle max-w-full overflow-x-auto no-scrollbar ${
        invertColor ? 'text-white' : 'text-[var(--text-primary)]'
      }`}
    />
  );
};

function cleanFallbackMathText(raw: string): string {
  return raw
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/\\mathrm\{([^}]*)\}/g, '$1')
    .replace(/\\mathbf\{([^}]*)\}/g, '$1')
    .replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, '($1)/($2)')
    .replace(/\\ce\{([^}]*)\}/g, '$1')
    .replace(/\\rightarrow|\\to/g, '→')
    .replace(/\\leftarrow/g, '←')
    .replace(/\\rightleftharpoons/g, '⇌')
    .replace(/\\Rightarrow/g, '⇒')
    .replace(/\\times/g, '×')
    .replace(/\\cdot/g, '·')
    .replace(/\\div/g, '÷')
    .replace(/\\pm/g, '±')
    .replace(/\\approx/g, '≈')
    .replace(/\\neq/g, '≠')
    .replace(/\\leq|\\le/g, '≤')
    .replace(/\\geq|\\ge/g, '≥')
    .replace(/\\infty/g, '∞')
    .replace(/\\Delta/g, 'Δ')
    .replace(/\\theta/g, 'θ')
    .replace(/\\pi/g, 'π')
    .replace(/\\alpha/g, 'α')
    .replace(/\\beta/g, 'β')
    .replace(/\\gamma/g, 'γ')
    .replace(/\\lambda/g, 'λ')
    .replace(/\\mu/g, 'μ')
    .replace(/\\omega/g, 'ω')
    .replace(/\\sigma/g, 'σ');
}

/**
 * Normalizes line breaks, removes markdown code fences, and protects stray bare LaTeX
 * outside $...$ so raw backslash syntax never leaks into the UI.
 */
function preprocessContent(raw: string): string {
  let text = raw
    .replace(/\r\n/g, '\n')
    .replace(/^```[a-zA-Z0-9_-]*\n?/gm, '')
    .replace(/```$/gm, '');

  // Convert \[ ... \] to $$ ... $$ and \( ... \) to $ ... $
  text = text.replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner) => `\n$$${inner.trim()}$$\n`);
  text = text.replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner) => `$${inner.trim()}$`);

  // Split around existing $$...$$ and $...$ so we only sanitize outside math delimiters
  const mathSegmentRegex = /(\$\$[\s\S]*?\$\$|\$[^$\n]+?\$)/g;
  const parts = text.split(mathSegmentRegex);

  return parts
    .map((segment) => {
      if (
        (segment.startsWith('$$') && segment.endsWith('$$')) ||
        (segment.startsWith('$') && segment.endsWith('$'))
      ) {
        return segment;
      }

      // Wrap standalone \ce{...} or \frac{...}{...} in $...$ so KaTeX renders them cleanly
      let s = segment
        .replace(/\\ce\{([^{}]+(?:\{[^{}]*\}[^{}]*)*)\}/g, (_m, inner) => `$\\ce{${inner}}$`)
        .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, (_m, num, den) => `$\\frac{${num}}{${den}}$`)
        .replace(/\\sqrt\{([^{}]+)\}/g, (_m, inner) => `$\\sqrt{${inner}}$`);

      // Clean any remaining stray backslash symbols outside math blocks
      s = cleanFallbackMathText(s);
      return s;
    })
    .join('');
}

function parseStructuredSections(text: string): ParsedSection[] {
  const sections: ParsedSection[] = [];
  const tagPattern = new RegExp(
    `\\[(${SECTION_TAGS.join('|')})\\]([\\s\\S]*?)(?:\\[\\/\\1\\]|$)`,
    'g'
  );

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tagPattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      const before = text.slice(lastIndex, match.index).trim();
      if (before) {
        sections.push({ type: 'text', body: before });
      }
    }

    const type = match[1] as Exclude<BlockType, 'text'>;
    const body = (match[2] || '').trim();
    if (body) {
      sections.push({ type, body });
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    const tail = text.slice(lastIndex).trim();
    if (tail) {
      sections.push({ type: 'text', body: tail });
    }
  }

  return sections.length > 0 ? sections : [{ type: 'text', body: text }];
}

function renderInlineSegments(text: string, invertColor: boolean): React.ReactNode {
  if (!text) return null;

  // First split by inline math $...$
  const mathParts = text.split(/(\$[^$\n]+?\$)/g).filter(Boolean);

  return (
    <>
      {mathParts.map((segment, idx) => {
        if (segment.startsWith('$') && segment.endsWith('$') && segment.length >= 2) {
          const latex = segment.slice(1, -1).trim();
          if (latex) {
            return <KatexNode key={`m-${idx}`} latex={latex} displayMode={false} invertColor={invertColor} />;
          }
        }

        // Handle **bold**, *italic*, `code`, and strip stray unclosed **
        const mdParts = segment.split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`)/g).filter(Boolean);
        return (
          <React.Fragment key={`seg-${idx}`}>
            {mdParts.map((part, pIdx) => {
              if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
                return (
                  <strong key={`b-${pIdx}`} className="font-bold">
                    {part.slice(2, -2)}
                  </strong>
                );
              }
              if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
                return (
                  <em key={`i-${pIdx}`} className="italic opacity-90">
                    {part.slice(1, -1)}
                  </em>
                );
              }
              if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
                return (
                  <code
                    key={`c-${pIdx}`}
                    className={`px-1 py-0.5 rounded font-mono text-[12px] ${
                      invertColor ? 'bg-white/15' : 'bg-[var(--surface-secondary)]'
                    }`}
                  >
                    {part.slice(1, -1)}
                  </code>
                );
              }

              // Clean stray unmatched ** markers
              const sanitizedPlain = part.replace(/\*\*/g, '');
              return <React.Fragment key={`p-${pIdx}`}>{sanitizedPlain}</React.Fragment>;
            })}
          </React.Fragment>
        );
      })}
    </>
  );
}

function renderMarkdownBody(body: string, invertColor: boolean): React.ReactNode {
  // Extract block math $$...$$ cleanly across lines before line-by-line markdown parsing
  const displayChunks = body.split(/(\$\$[\s\S]*?\$\$)/g).filter(Boolean);

  return displayChunks.map((chunk, chunkIdx) => {
    if (chunk.startsWith('$$') && chunk.endsWith('$$') && chunk.length > 4) {
      const latex = chunk.slice(2, -2).trim();
      return (
        <div key={`disp-${chunkIdx}`} className="my-2 max-w-full overflow-x-auto no-scrollbar">
          <KatexNode latex={latex} displayMode={true} invertColor={invertColor} />
        </div>
      );
    }

    const lines = chunk.split('\n');
    const nodes: React.ReactNode[] = [];
    let bulletBuffer: string[] = [];

    const flushBullets = (key: string) => {
      if (bulletBuffer.length === 0) return;
      nodes.push(
        <ul key={key} className="my-1.5 ml-4 space-y-1 list-disc font-mixed">
          {bulletBuffer.map((item, idx) => (
            <li key={`li-${idx}`} className="leading-relaxed">
              {renderInlineSegments(item, invertColor)}
            </li>
          ))}
        </ul>
      );
      bulletBuffer = [];
    };

    lines.forEach((line, lineIdx) => {
      const trimmed = line.trim();
      if (!trimmed) {
        flushBullets(`ul-${chunkIdx}-${lineIdx}`);
        return;
      }

      if (trimmed === '---' || trimmed === '***' || trimmed === '___') {
        flushBullets(`ul-${chunkIdx}-${lineIdx}`);
        nodes.push(
          <hr
            key={`hr-${chunkIdx}-${lineIdx}`}
            className="my-2.5 border-t border-[var(--border-color)] opacity-40"
          />
        );
        return;
      }

      const headingMatch = trimmed.match(/^(#{1,6})\s+(.*)$/);
      if (headingMatch) {
        flushBullets(`ul-${chunkIdx}-${lineIdx}`);
        const level = headingMatch[1].length;
        const sizeClass =
          level <= 2
            ? 'text-[14px] sm:text-[15px] font-bold mt-2.5 mb-1'
            : 'text-[13px] sm:text-[14px] font-bold mt-2 mb-1';
        nodes.push(
          <div key={`h-${chunkIdx}-${lineIdx}`} className={sizeClass}>
            {renderInlineSegments(headingMatch[2], invertColor)}
          </div>
        );
        return;
      }

      const bulletMatch = trimmed.match(/^[-*•]\s+(.*)$/);
      if (bulletMatch) {
        bulletBuffer.push(bulletMatch[1]);
        return;
      }

      const numMatch = trimmed.match(/^(\d+[.)])\s+(.*)$/);
      if (numMatch) {
        flushBullets(`ul-${chunkIdx}-${lineIdx}`);
        nodes.push(
          <div key={`num-${chunkIdx}-${lineIdx}`} className="my-1 flex items-start gap-2 font-mixed">
            <span
              className={`font-bold flex-shrink-0 ${
                invertColor ? 'text-white' : 'text-[var(--brand-primary)]'
              }`}
            >
              {numMatch[1]}
            </span>
            <div className="flex-1 leading-relaxed min-w-0">
              {renderInlineSegments(numMatch[2], invertColor)}
            </div>
          </div>
        );
        return;
      }

      flushBullets(`ul-${chunkIdx}-${lineIdx}`);
      nodes.push(
        <p key={`p-${chunkIdx}-${lineIdx}`} className="mb-1.5 leading-relaxed font-mixed last:mb-0">
          {renderInlineSegments(trimmed, invertColor)}
        </p>
      );
    });

    flushBullets(`ul-${chunkIdx}-end`);

    return <React.Fragment key={`chunk-${chunkIdx}`}>{nodes}</React.Fragment>;
  });
}

function stripOptionalHeaderLine(body: string, prefixes: string[]): { title?: string; rest: string } {
  const lines = body.split('\n');
  if (lines.length === 0) return { rest: body };
  const firstLine = lines[0].replace(/[*#]/g, '').trim();
  const matched = prefixes.some((p) => firstLine.toLowerCase().startsWith(p.toLowerCase()));
  if (matched) {
    return {
      title: firstLine,
      rest: lines.slice(1).join('\n').trim(),
    };
  }
  return { rest: body };
}

export const MathFormattedText: React.FC<MathFormattedTextProps> = ({ content, className = '' }) => {
  if (!content) return null;

  const invertColor = className.includes('!text-white');
  const preprocessed = preprocessContent(content);
  const sections = parseStructuredSections(preprocessed);

  return (
    <div
      className={`text-[13.5px] sm:text-[14.5px] leading-relaxed max-w-full font-mixed text-[var(--text-primary)] space-y-2.5 ${className}`}
      style={{ wordBreak: 'normal', overflowWrap: 'break-word' }}
    >
      {sections.map((section, idx) => {
        if (section.type === 'FORMULA') {
          const { title, rest } = stripOptionalHeaderLine(section.body, ['সূত্র', 'formula']);
          return (
            <div
              key={`sec-${idx}`}
              className="rounded-xl border border-blue-500/25 bg-blue-500/[0.06] dark:bg-blue-400/[0.08] p-2.5 sm:p-3 space-y-1.5 max-w-full overflow-hidden"
            >
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-blue-700 dark:text-blue-300">
                <Calculator className="w-3.5 h-3.5 flex-shrink-0" />
                <span>{title || 'সূত্র (Formula)'}</span>
              </div>
              <div className="text-[var(--text-primary)]">{renderMarkdownBody(rest || section.body, invertColor)}</div>
            </div>
          );
        }

        if (section.type === 'REACTION') {
          const { title, rest } = stripOptionalHeaderLine(section.body, [
            'রাসায়নিক বিক্রিয়া',
            'রাসায়নিক বিক্রিয়া',
            'reaction',
          ]);
          return (
            <div
              key={`sec-${idx}`}
              className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] dark:bg-emerald-400/[0.08] p-2.5 sm:p-3 space-y-1.5 max-w-full overflow-hidden"
            >
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                <FlaskConical className="w-3.5 h-3.5 flex-shrink-0" />
                <span>{title || 'রাসায়নিক বিক্রিয়া (Reaction)'}</span>
              </div>
              <div className="text-[var(--text-primary)]">{renderMarkdownBody(rest || section.body, invertColor)}</div>
            </div>
          );
        }

        if (section.type === 'SOLUTION') {
          const { title, rest } = stripOptionalHeaderLine(section.body, [
            'ধাপে ধাপে সমাধান',
            'সমাধান',
            'step-by-step',
            'solution',
          ]);
          return (
            <div
              key={`sec-${idx}`}
              className="rounded-xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/65 p-2.5 sm:p-3 space-y-1.5 max-w-full overflow-hidden"
            >
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-[var(--text-heading)]">
                <ListChecks className="w-3.5 h-3.5 text-[var(--brand-primary)] flex-shrink-0" />
                <span>{title || 'ধাপে ধাপে সমাধান'}</span>
              </div>
              <div className="text-[var(--text-primary)]">{renderMarkdownBody(rest || section.body, invertColor)}</div>
            </div>
          );
        }

        if (section.type === 'ANSWER') {
          return (
            <div
              key={`sec-${idx}`}
              className="rounded-xl border border-indigo-500/30 bg-indigo-500/[0.09] dark:bg-indigo-400/[0.12] px-3 py-2 flex items-start gap-2 max-w-full overflow-hidden"
            >
              <CheckCircle2 className="w-4 h-4 text-indigo-600 dark:text-indigo-300 mt-0.5 flex-shrink-0" />
              <div className="flex-1 min-w-0 font-medium text-[var(--text-heading)]">
                {renderMarkdownBody(section.body, invertColor)}
              </div>
            </div>
          );
        }

        if (section.type === 'NOTE') {
          const { title, rest } = stripOptionalHeaderLine(section.body, [
            'গুরুত্বপূর্ণ তথ্য',
            'নোট',
            'note',
          ]);
          return (
            <div
              key={`sec-${idx}`}
              className="rounded-xl border border-amber-500/25 bg-amber-500/[0.06] dark:bg-amber-400/[0.08] p-2.5 sm:p-3 space-y-1 max-w-full overflow-hidden"
            >
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                <Info className="w-3.5 h-3.5 flex-shrink-0" />
                <span>{title || 'গুরুত্বপূর্ণ তথ্য'}</span>
              </div>
              <div className="text-[var(--text-primary)]">{renderMarkdownBody(rest || section.body, invertColor)}</div>
            </div>
          );
        }

        return (
          <div key={`sec-${idx}`} className="max-w-full">
            {renderMarkdownBody(section.body, invertColor)}
          </div>
        );
      })}
    </div>
  );
};

// Export alias for AIRenderer for absolute compatibility across imports
export const AIRenderer = MathFormattedText;
