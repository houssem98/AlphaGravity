// RE-6 · On-screen renderer for a fenced `diagram` block. The block is JSON
// read against a fixed schema; every string is drawn as text by our own
// components, so nothing a model wrote can become markup.
import { readDiagram, type Diagram } from '../../services/editorGuards';

const ink = { title: '#E8EDF5', label: '#C8D4EC', value: '#3D7FF6', detail: '#6D7A94', line: 'rgba(61,127,246,0.35)' };

function Body({ d }: { d: Diagram }) {
    if (d.type === 'key-figures') {
        return (
            <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}>
                {d.items.map((it, i) => (
                    <div key={i} className="rounded-xl p-4" style={{ background: 'rgba(61,127,246,0.06)', border: '1px solid rgba(61,127,246,0.18)' }}>
                        {it.value && <div className="text-[22px] font-bold tabular-nums" style={{ color: ink.value }}>{it.value}</div>}
                        <div className="text-[12px] font-semibold mt-1" style={{ color: ink.label }}>{it.label}</div>
                        {it.detail && <div className="text-[11px] mt-1" style={{ color: ink.detail }}>{it.detail}</div>}
                    </div>
                ))}
            </div>
        );
    }
    if (d.type === 'comparison') {
        return (
            <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${Math.min(d.items.length, 4)}, minmax(0, 1fr))` }}>
                {d.items.map((it, i) => (
                    <div key={i} className="rounded-xl p-4" style={{ border: '1px solid rgba(255,255,255,0.08)' }}>
                        <div className="text-[13px] font-bold" style={{ color: ink.label }}>{it.label}</div>
                        {it.value && <div className="text-[18px] font-bold mt-1 tabular-nums" style={{ color: ink.value }}>{it.value}</div>}
                        {it.detail && <div className="text-[12px] mt-2 leading-relaxed" style={{ color: ink.detail }}>{it.detail}</div>}
                    </div>
                ))}
            </div>
        );
    }
    // timeline and process: an ordered rail; process numbers its steps.
    return (
        <ol className="relative ml-2 pl-6 space-y-4" style={{ borderLeft: `2px solid ${ink.line}` }}>
            {d.items.map((it, i) => (
                <li key={i} className="relative">
                    <span className="absolute -left-[33px] top-0 w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold"
                        style={{ background: '#0E1120', border: `2px solid ${ink.value}`, color: ink.value }}>
                        {d.type === 'process' ? i + 1 : ''}
                    </span>
                    <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="text-[13px] font-semibold" style={{ color: ink.label }}>{it.label}</span>
                        {it.value && <span className="text-[13px] font-bold tabular-nums" style={{ color: ink.value }}>{it.value}</span>}
                    </div>
                    {it.detail && <div className="text-[12px] mt-0.5" style={{ color: ink.detail }}>{it.detail}</div>}
                </li>
            ))}
        </ol>
    );
}

export default function DiagramView({ source }: { source: string }) {
    const read = readDiagram(source.trim());
    if (!read.ok) {
        return (
            <p className="my-4 text-[12px]" style={{ color: '#F87171' }}>
                This diagram could not be read ({read.reason}).
            </p>
        );
    }
    return (
        <figure className="my-6 rounded-2xl p-5" style={{ background: 'rgba(255,255,255,0.015)', border: '1px solid rgba(255,255,255,0.06)' }}>
            <figcaption className="text-[11px] font-bold uppercase tracking-widest mb-4" style={{ color: ink.title }}>
                {read.diagram.title}
            </figcaption>
            <Body d={read.diagram} />
        </figure>
    );
}
