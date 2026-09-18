// RE-3 · Edit mode: every block of report.markdown as a card with a toolbar.
// Holds no document state of its own — it reads `markdown` and reports each change
// as a whole new markdown string, so the screen, the PDF and undo stay one thing.
import { useState, type ReactNode } from 'react';
import { Pencil, ArrowUp, ArrowDown, Plus, Trash2 } from 'lucide-react';
import { splitBlocks, replaceBlock, deleteBlock, moveBlock, insertBlockAfter } from '../../services/reportBlocks';

interface Props {
    markdown: string;
    onChange: (markdown: string) => void;
    render: (markdown: string) => ReactNode;
}

// A block needs a non-blank body to exist. A zero-width space opens as an empty
// textarea, and leaving it empty deletes the block instead of shipping filler text.
const NEW_BLOCK = '​';

export default function BlockEditor({ markdown, onChange, render }: Props) {
    const [editing, setEditing] = useState<number | null>(null);
    const blocks = splitBlocks(markdown);

    const tools = (i: number) => [
        { label: 'Edit block', Icon: Pencil, fn: () => setEditing(i) },
        { label: 'Move up', Icon: ArrowUp, fn: () => onChange(moveBlock(markdown, i, -1)) },
        { label: 'Move down', Icon: ArrowDown, fn: () => onChange(moveBlock(markdown, i, 1)) },
        { label: 'Add block below', Icon: Plus, fn: () => { onChange(insertBlockAfter(markdown, i, NEW_BLOCK)); setEditing(i + 1); } },
        { label: 'Delete block', Icon: Trash2, fn: () => onChange(deleteBlock(markdown, i)) },
    ];

    return (
        <div>
            {blocks.map((b, i) => b.type === 'blank' ? null : (
                <div key={i}
                    className="group relative -mx-3 px-3 py-0.5 rounded-lg transition-colors hover:bg-white/[0.02]"
                    style={{ boxShadow: editing === i ? 'inset 0 0 0 1px rgba(61,127,246,0.45)' : undefined }}>
                    <div className="absolute right-1 -top-3 z-10 flex gap-0.5 rounded-md p-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100"
                        style={{ background: '#0E1120', border: '1px solid rgba(255,255,255,0.08)' }}>
                        {tools(i).map(({ label, Icon, fn }) => (
                            <button key={label} type="button" aria-label={label} title={label} onClick={fn}
                                className="w-7 h-7 flex items-center justify-center rounded transition-colors hover:bg-white/[0.06]"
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
                </div>
            ))}
        </div>
    );
}
