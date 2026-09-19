// RE-3 · Edit mode: every block of report.markdown as a card with a toolbar.
// Holds no document state of its own — it reads `markdown` and reports each change
// as a whole new markdown string, so the screen, the PDF and undo stay one thing.
//
// RE-4 · AI actions: one /api/llm/chat call per click. A reply reaches the user
// only as a proposal they accept, and only if citationGuard passes it; otherwise
// it is shown as rejected with the reason, and the block is left as it was.
import { useState, type ReactNode } from 'react';
import {
    Pencil, ArrowUp, ArrowDown, Plus, Trash2,
    Wand2, Minimize2, Maximize2, Feather, MessageSquare, Loader2,
} from 'lucide-react';
import { splitBlocks, replaceBlock, deleteBlock, moveBlock, insertBlockAfter, type BlockType } from '../../services/reportBlocks';
import { citationGuard } from '../../services/editorGuards';
import { blockPrompt, EDITOR_MODEL, EDITOR_MAX_TOKENS, type BlockAction } from '../../services/editorAi';
import { llmChat } from '../../services/selfImprovementHarness';

interface Props {
    markdown: string;
    onChange: (markdown: string) => void;
    render: (markdown: string) => ReactNode;
}

// A block needs a non-blank body to exist. A zero-width space opens as an empty
// textarea, and leaving it empty deletes the block instead of shipping filler text.
const NEW_BLOCK = '\u200b';

const AI_TOOLS: { action: BlockAction; label: string; Icon: typeof Wand2 }[] = [
    { action: 'rewrite', label: 'Rewrite', Icon: Wand2 },
    { action: 'shorten', label: 'Shorten', Icon: Minimize2 },
    { action: 'expand', label: 'Expand', Icon: Maximize2 },
    { action: 'simplify', label: 'Simplify', Icon: Feather },
    { action: 'ask', label: 'Ask AI', Icon: MessageSquare },
];
const AI_BLOCKS: BlockType[] = ['paragraph', 'list', 'quote', 'heading', 'table'];

type AiState =
    | { i: number; before: string; status: 'asking' }
    | { i: number; before: string; status: 'running' }
    | { i: number; before: string; status: 'proposal'; after: string }
    | { i: number; before: string; status: 'rejected' | 'failed'; reason: string };

const btn = 'px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors';

export default function BlockEditor({ markdown, onChange, render }: Props) {
    const [editing, setEditing] = useState<number | null>(null);
    const [ai, setAi] = useState<AiState | null>(null);
    const [instruction, setInstruction] = useState('');
    const blocks = splitBlocks(markdown);

    const run = async (i: number, action: BlockAction, before: string, ask = '') => {
        setAi({ i, before, status: 'running' });
        let next: AiState;
        try {
            const after = (await llmChat(blockPrompt(action, before, ask), EDITOR_MODEL, EDITOR_MAX_TOKENS)).trim();
            const verdict = citationGuard(before, after);
            next = verdict.ok ? { i, before, status: 'proposal', after } : { i, before, status: 'rejected', reason: verdict.reason };
        } catch (e) {
            next = { i, before, status: 'failed', reason: e instanceof Error ? e.message : String(e) };
        }
        // A later click on another block owns the panel now; drop this stale reply.
        setAi(cur => (cur?.i === i && cur.before === before && cur.status === 'running' ? next : cur));
    };

    const accept = () => {
        if (ai?.status !== 'proposal') return;
        if (splitBlocks(markdown)[ai.i]?.text !== ai.before) {
            setAi({ i: ai.i, before: ai.before, status: 'failed', reason: 'the block changed while the AI was working' });
            return;
        }
        onChange(replaceBlock(markdown, ai.i, ai.after));
        setAi(null);
    };

    const tools = (i: number, text: string, type: BlockType) => [
        { label: 'Edit block', Icon: Pencil, fn: () => setEditing(i) },
        { label: 'Move up', Icon: ArrowUp, fn: () => onChange(moveBlock(markdown, i, -1)) },
        { label: 'Move down', Icon: ArrowDown, fn: () => onChange(moveBlock(markdown, i, 1)) },
        { label: 'Add block below', Icon: Plus, fn: () => { onChange(insertBlockAfter(markdown, i, NEW_BLOCK)); setEditing(i + 1); } },
        { label: 'Delete block', Icon: Trash2, fn: () => onChange(deleteBlock(markdown, i)) },
        ...(AI_BLOCKS.includes(type) ? AI_TOOLS.map(({ action, label, Icon }) => ({
            label, Icon,
            fn: () => (action === 'ask' ? setAi({ i, before: text, status: 'asking' }) : run(i, action, text)),
        })) : []),
    ];

    const panel = (i: number) => {
        if (ai?.i !== i) return null;
        const box = 'mt-2 mb-3 rounded-xl p-3 text-[13px]';
        if (ai.status === 'asking') {
            return (
                <form className={`${box} flex gap-2`} style={{ background: '#0B0E1A', border: '1px solid rgba(61,127,246,0.3)' }}
                    onSubmit={e => { e.preventDefault(); if (instruction.trim()) run(i, 'ask', ai.before, instruction); }}>
                    <input autoFocus aria-label="Instruction for the AI" value={instruction} onChange={e => setInstruction(e.target.value)}
                        placeholder="Tell the AI what to change in this block…"
                        className="flex-1 bg-transparent outline-none text-[13px]" style={{ color: '#C8D4EC' }} />
                    <button type="submit" className={btn} style={{ background: '#1E3A8A', color: '#fff' }}>Ask</button>
                    <button type="button" className={btn} style={{ color: '#6D7A94' }} onClick={() => setAi(null)}>Cancel</button>
                </form>
            );
        }
        if (ai.status === 'running') {
            return (
                <div className={`${box} flex items-center gap-2`} style={{ color: '#6D7A94' }}>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Asking the AI…
                </div>
            );
        }
        if (ai.status === 'proposal') {
            return (
                <div className={box} style={{ background: '#0B0E1A', border: '1px solid rgba(16,185,129,0.3)' }}>
                    <div className="grid gap-3 md:grid-cols-2">
                        {[['Before', ai.before], ['After', ai.after]].map(([label, md]) => (
                            <div key={label} className="min-w-0">
                                <p className="text-[10px] uppercase tracking-widest font-bold mb-1" style={{ color: '#3D4861' }}>{label}</p>
                                {render(md)}
                            </div>
                        ))}
                    </div>
                    <div className="flex gap-2 justify-end">
                        <button type="button" className={btn} style={{ color: '#6D7A94' }} onClick={() => setAi(null)}>Reject</button>
                        <button type="button" className={btn} style={{ background: '#047857', color: '#fff' }} onClick={accept}>Accept</button>
                    </div>
                </div>
            );
        }
        return (
            <div className={`${box} flex items-start justify-between gap-3`}
                style={{ background: 'rgba(239,68,68,0.06)', border: '1px solid rgba(239,68,68,0.3)', color: '#FCA5A5' }}>
                <span>
                    {ai.status === 'rejected' ? 'Rejected' : 'AI request failed'} — {ai.reason}. The block is unchanged.
                </span>
                <button type="button" className={btn} style={{ color: '#6D7A94' }} onClick={() => setAi(null)}>Dismiss</button>
            </div>
        );
    };

    return (
        <div>
            {blocks.map((b, i) => b.type === 'blank' ? null : (
                <div key={i}
                    className="group relative -mx-3 px-3 py-0.5 rounded-lg transition-colors hover:bg-white/[0.02]"
                    style={{ boxShadow: editing === i ? 'inset 0 0 0 1px rgba(61,127,246,0.45)' : undefined }}>
                    <div className="absolute right-1 -top-3 z-10 flex gap-0.5 rounded-md p-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100"
                        style={{ background: '#0E1120', border: '1px solid rgba(255,255,255,0.08)' }}>
                        {tools(i, b.text, b.type).map(({ label, Icon, fn }) => (
                            <button key={label} type="button" aria-label={label} title={label} onClick={fn}
                                disabled={ai?.status === 'running'}
                                className="w-7 h-7 flex items-center justify-center rounded transition-colors hover:bg-white/[0.06] disabled:opacity-30"
                                style={{ color: '#6D7A94' }}>
                                <Icon className="w-3.5 h-3.5" />
                            </button>
                        ))}
                    </div>
                    {editing === i ? (
                        <textarea
                            autoFocus
                            defaultValue={b.text === NEW_BLOCK ? '' : b.text}
                            placeholder="Write markdown…"
                            rows={Math.max(3, b.text.split('\n').length + 1)}
                            onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.blur(); }}
                            onBlur={e => { onChange(replaceBlock(markdown, i, e.target.value)); setEditing(null); }}
                            className="w-full my-2 p-3 rounded-lg text-[13.5px] leading-[1.7] font-mono resize-y outline-none"
                            style={{ background: '#0B0E1A', color: '#C8D4EC', border: '1px solid rgba(61,127,246,0.35)' }}
                        />
                    ) : render(b.text)}
                    {panel(i)}
                </div>
            ))}
        </div>
    );
}
