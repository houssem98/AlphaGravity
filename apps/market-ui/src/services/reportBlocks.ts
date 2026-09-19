// RE-2 · A report's markdown as an ordered list of editable blocks.
//
// Lossless by construction: every byte of the input lands in exactly one block's
// `text` or `sep`, in order, so joinBlocks(splitBlocks(md)) === md and the editor
// stays a view over report.markdown. `sep` keeps the line ending and the blank
// lines that follow a block, so replacing a block's text never touches its
// neighbours. pdfMarkdown.parseMarkdown is not reused: it trims and drops blank
// lines, which is right for rendering and wrong for a round-trip.

export type BlockType =
    | 'heading' | 'paragraph' | 'list' | 'table' | 'quote' | 'diagram' | 'code' | 'rule' | 'blank';

export interface Block {
    type: BlockType;
    text: string;   // raw markdown, without its final line ending
    sep: string;    // that line ending plus any blank lines after it
}

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/;
const HEADING = /^#{1,6}\s/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const TABLE = /^\s*\|/;
const QUOTE = /^ {0,3}>/;
const LIST = /^ {0,3}(?:[-*+]|\d{1,9}[.)])\s/;

const isBlank = (line: string) => line.trim() === '';
const bodyOf = (line: string) => line.replace(/\r?\n$/, '');
const interrupts = (line: string) => HEADING.test(line) || FENCE.test(line) || RULE.test(line);

export function splitBlocks(markdown: string): Block[] {
    const lines = markdown.match(/[^\n]*\n|[^\n]+$/g) ?? [];
    const blocks: Block[] = [];
    let i = 0;

    const blankRun = () => {
        let run = '';
        while (i < lines.length && isBlank(lines[i])) run += lines[i++];
        return run;
    };
    const continueWhile = (keep: (line: string) => boolean) => {
        while (i < lines.length && !isBlank(lines[i]) && keep(bodyOf(lines[i]))) i++;
    };

    const lead = blankRun();
    if (lead) blocks.push({ type: 'blank', text: '', sep: lead });

    while (i < lines.length) {
        const start = i;
        const first = bodyOf(lines[i++]);
        const fence = first.match(FENCE);
        let type: BlockType;

        if (fence) {
            type = fence[2] === 'diagram' ? 'diagram' : 'code';
            const close = new RegExp(`^ {0,3}\\${fence[1][0]}{${fence[1].length},}\\s*$`);
            while (i < lines.length && !close.test(bodyOf(lines[i]))) i++;
            if (i < lines.length) i++;
        } else if (HEADING.test(first)) {
            type = 'heading';
        } else if (RULE.test(first)) {
            type = 'rule';
        } else if (TABLE.test(first)) {
            type = 'table';
            continueWhile(l => TABLE.test(l));
        } else if (QUOTE.test(first)) {
            type = 'quote';
            continueWhile(l => !interrupts(l));
        } else if (LIST.test(first)) {
            type = 'list';
            continueWhile(l => !interrupts(l) && !TABLE.test(l) && !QUOTE.test(l));
        } else {
            type = 'paragraph';
            continueWhile(l => !interrupts(l) && !TABLE.test(l) && !QUOTE.test(l) && !LIST.test(l));
        }

        const raw = lines.slice(start, i).join('');
        const ending = raw.match(/\r?\n$/)?.[0] ?? '';
        blocks.push({ type, text: raw.slice(0, raw.length - ending.length), sep: ending + blankRun() });
    }
    return blocks;
}

export function joinBlocks(blocks: Block[]): string {
    return blocks.map(b => b.text + b.sep).join('');
}

// ─── Edits: markdown in, markdown out; `i` indexes splitBlocks(md) ──────────

const eolOf = (md: string) => (md.includes('\r\n') ? '\r\n' : '\n');
// A separator that only ends a line glues two blocks into one once they become
// neighbours (a paragraph after a list turns into a list item), so any separator
// an edit touches must hold a blank line.
const withBreak = (sep: string, eol: string) => ((sep.match(/\n/g)?.length ?? 0) >= 2 ? sep : eol + eol);

export function replaceBlock(md: string, i: number, text: string): string {
    const eol = eolOf(md);
    // A textarea hands back LF only; keep the document's own line endings.
    const clean = text.replace(/\r\n/g, '\n').replace(/\n+$/, '').replace(/\n/g, eol);
    if (!clean.trim()) return deleteBlock(md, i);
    const blocks = splitBlocks(md);
    blocks[i] = { ...blocks[i], text: clean };
    return joinBlocks(blocks);
}

export function deleteBlock(md: string, i: number): string {
    const blocks = splitBlocks(md);
    const [gone] = blocks.splice(i, 1);
    if (i > 0 && i === blocks.length) blocks[i - 1] = { ...blocks[i - 1], sep: gone.sep };
    else if (i > 0) blocks[i - 1] = { ...blocks[i - 1], sep: withBreak(blocks[i - 1].sep, eolOf(md)) };
    return joinBlocks(blocks);
}

export function moveBlock(md: string, i: number, dir: -1 | 1): string {
    const blocks = splitBlocks(md);
    const j = i + dir;
    if (j < 0 || j >= blocks.length || blocks[j].type === 'blank') return md;
    const eol = eolOf(md);
    // Separators stay in place (the last one is the document's ending); contents swap.
    const [a, b] = [blocks[i], blocks[j]];
    blocks[i] = { type: b.type, text: b.text, sep: a.sep };
    blocks[j] = { type: a.type, text: a.text, sep: b.sep };
    const lo = Math.min(i, j);
    for (const k of [lo - 1, lo, lo + 1]) {
        if (k >= 0 && k < blocks.length - 1) blocks[k] = { ...blocks[k], sep: withBreak(blocks[k].sep, eol) };
    }
    return joinBlocks(blocks);
}

export function insertBlockAfter(md: string, i: number, text: string): string {
    const blocks = splitBlocks(md);
    const eol = eolOf(md);
    const prev = blocks[i];
    const last = i === blocks.length - 1;
    const clean = text.replace(/\r\n/g, '\n').replace(/\n/g, eol);
    blocks.splice(i + 1, 0, { type: 'paragraph', text: clean, sep: last ? prev.sep : withBreak(prev.sep, eol) });
    blocks[i] = { ...prev, sep: withBreak(prev.sep, eol) };
    return joinBlocks(blocks);
}

// A heading's section: the heading and every block up to the next heading.
export function sectionAt(blocks: Block[], i: number): { text: string; last: number } {
    let last = i;
    while (last + 1 < blocks.length && blocks[last + 1].type !== 'heading') last++;
    return { text: joinBlocks(blocks.slice(i, last + 1)).trimEnd(), last };
}

// ─── Undo / redo over whole markdown snapshots ──────────────────────────────

export interface History { past: string[]; present: string; future: string[] }

const HISTORY_CAP = 100;

export const startHistory = (md: string): History => ({ past: [], present: md, future: [] });

export const recordEdit = (h: History, md: string): History =>
    md === h.present ? h : { past: [...h.past, h.present].slice(-HISTORY_CAP), present: md, future: [] };

export const undoEdit = (h: History): History =>
    h.past.length === 0 ? h : { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] };

export const redoEdit = (h: History): History =>
    h.future.length === 0 ? h : { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) };
