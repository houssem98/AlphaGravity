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
