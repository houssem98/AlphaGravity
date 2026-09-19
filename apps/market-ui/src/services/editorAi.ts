// AI actions on one report block (RE-4). Pure: builds the prompt and prices the
// call; the call itself goes through the shared /api/llm/chat client and every
// reply passes citationGuard before the user sees it.
import { citationMarkers } from './editorGuards';

export type BlockAction = 'rewrite' | 'shorten' | 'expand' | 'simplify' | 'ask';

// A completion model, not the reasoning one: deepseek-v4-flash can spend the
// whole token budget on reasoning and return nothing.
export const EDITOR_MODEL = 'deepseek-chat';
export const EDITOR_MAX_TOKENS = 1500;

const TASK: Record<Exclude<BlockAction, 'ask'>, string> = {
    rewrite: 'Rewrite it for clarity and flow, keeping its meaning.',
    shorten: 'Shorten it to about half its length, keeping its most important claims.',
    expand: 'Expand it by explaining the reasoning it already contains. Add no new facts.',
    simplify: 'Rewrite it in plain language a non-specialist can follow.',
};

export function blockPrompt(action: BlockAction, text: string, instruction = ''): string {
    const markers = [...new Set(citationMarkers(text))];
    const task = action === 'ask' ? `Follow the editor's instruction: ${instruction.trim()}` : TASK[action];
    return [
        'You edit one block of a financial research report written in markdown.',
        task,
        'Rules:',
        markers.length
            ? `- Keep every citation marker exactly as written, each as many times as it appears now: ${markers.join(' ')}. Do not add, drop, merge or renumber markers.`
            : '- Add no citation markers or links.',
        '- Use no number that is not already in the block, and state no new fact.',
        '- Keep the block\'s markdown shape: a list stays a list, a heading stays a heading.',
        '- Reply with the edited block only: no preamble, no quotes, no code fence, no HTML.',
        '',
        'BLOCK:',
        text,
    ].join('\n');
}

// DeepSeek list prices per million tokens, upper bound (cache-miss input, and the
// higher of the published output rates). Tokens estimated at 4 chars each.
const USD_PER_M_IN = 0.28;
const USD_PER_M_OUT = 1.10;

export const estimateUsd = (promptChars: number, replyChars: number) =>
    (promptChars / 4) * USD_PER_M_IN / 1e6 + (replyChars / 4) * USD_PER_M_OUT / 1e6;

export function chartPrompt(section: string): string {
    return [
        'You turn numbers already stated in one section of a financial research report into one markdown table for a bar chart.',
        'Rules:',
        '- Use only numbers that appear in the section, copied exactly as written: same digits, same $, %, B, M or bps.',
        '- One comparison of like quantities in a single unit: a label column and one value column, 2 to 8 rows.',
        '- Labels are at most four words and contain no number that is not in the section.',
        '- No citations, notes, caption, code fence or HTML. Reply with the table only.',
        '- If the section has no two comparable numbers, reply exactly: NONE',
        '',
        'SECTION:',
        section,
    ].join('\n');
}

export function diagramPrompt(section: string): string {
    return [
        'You turn one section of a financial research report into one diagram, given as JSON.',
        'Pick the type that fits the section: "timeline" (dated events in order), "process" (ordered steps),',
        '"comparison" (entities side by side) or "key-figures" (the section\'s headline numbers).',
        'Reply with JSON only, in exactly this shape:',
        '{"type": "timeline", "title": "…", "items": [{"label": "…", "value": "…", "detail": "…"}]}',
        'Rules:',
        '- 2 to 8 items. "value" and "detail" are optional strings. No other keys.',
        '- Every number must appear in the section exactly as written. State no new fact.',
        '- Plain text only: no markdown, no HTML, no citation markers.',
        '',
        'SECTION:',
        section,
    ].join('\n');
}
