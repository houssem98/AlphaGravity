// YouTube transcript — keyless (yt-dlp binary + auto-captions), allowlist-gated.
//
// Ports AR-6 (docs/TRANSCRIPT_INGESTION_SPEC.md) for LOCALHOST. The spec parked
// the Fly deploy on E-D/E-P; neither applies when this runs on the dev machine,
// where §2 already measured yt-dlp pulling real earnings-call captions keyless.
//
// Two defects the spec's prototype found are enforced here, not left to callers:
//   §3 defect 1 — search returns commentary, not the call. An allowlist of
//     issuer / recognised-wire channel IDs gates every fetch; a non-listed
//     channel is refused with its channel_id so the operator can vet and add it.
//     Nothing is ever filed under a bare "YouTube" source.
//   §3 defect 2 — auto-caption VTT is not prose: inline timing tags and each
//     line repeated as the rolling caption advances roughly double the word
//     count. cleanVtt() strips tags and collapses the rolling repeats, keeping
//     one start timestamp per line so a citation can deep-link to ?t=.
import { Response } from 'express';
import { Router } from 'express';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, readdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { authMiddleware, type AuthRequest } from '../middleware/auth.js';
import { meter } from './gravity.js';

const execFileP = promisify(execFile);
const YTDLP = process.env.YT_DLP_PATH || 'yt-dlp';

const router = Router();
// Same reason as firecrawl.ts: index.ts installs no global auth, and an
// unauthed route lets an anonymous caller burn this host's CPU/network on
// arbitrary yt-dlp invocations. Authed + metered, like its siblings.
router.use(authMiddleware);

function meterViewer(req: AuthRequest, res: Response): boolean {
    const full = meter(`youtube:${req.user?.id ?? 'unknown'}`);
    if (full) {
        res.status(429).json({ error: `YouTube rate limit reached for this ${full.window}.`, retryAfter: full.retryAfter });
        return false;
    }
    return true;
}

// ── allowlist (spec §3, non-negotiable) ──────────────────────────────────────
// Empty by default: the pipeline must not ingest a channel no one vetted. Fill
// via YOUTUBE_ALLOWLIST (comma-separated UC… channel IDs) for local runs.
const DEFAULT_ALLOW: string[] = [];
function allowlist(): Set<string> {
    const env = (process.env.YOUTUBE_ALLOWLIST || '').split(',').map((s) => s.trim()).filter(Boolean);
    return new Set([...DEFAULT_ALLOW, ...env]);
}
export function isChannelAllowed(channelId: string | undefined, list = allowlist()): boolean {
    return !!channelId && list.has(channelId);
}

// ── video id ──────────────────────────────────────────────────────────────────
export function extractVideoId(input: string): string | null {
    if (/^[\w-]{11}$/.test(input)) return input;
    try {
        const u = new URL(input);
        if (u.hostname.replace(/^www\./, '') === 'youtu.be') return u.pathname.slice(1, 12) || null;
        const v = u.searchParams.get('v');
        if (v && /^[\w-]{11}$/.test(v)) return v;
        const m = u.pathname.match(/\/(?:embed|shorts|v)\/([\w-]{11})/);
        if (m) return m[1];
    } catch { /* not a URL */ }
    return null;
}

// ── clean_vtt (spec §3 defect 2) ──────────────────────────────────────────────
export interface Cue { start: string; text: string; }

export function cleanVtt(vtt: string): { text: string; cues: Cue[] } {
    const stripTags = (s: string) =>
        s.replace(/<\d{2}:\d{2}:\d{2}\.\d{3}>/g, '') // inline word timings
            .replace(/<\/?c[^>]*>/g, '')             // <c>…</c> karaoke spans
            .replace(/&nbsp;/gi, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    const TS = /^(\d{2}:\d{2}:\d{2}\.\d{3})\s+-->/;
    const cues: Cue[] = [];
    let curStart = '';
    for (const raw of vtt.replace(/\r/g, '').split('\n')) {
        const m = raw.match(TS);
        if (m) { curStart = m[1]; continue; }
        const line = stripTags(raw);
        if (!line) continue;
        if (/^(WEBVTT|Kind:|Language:|NOTE\b)/.test(line)) continue;
        const prev = cues[cues.length - 1];
        if (prev) {
            // Rolling captions re-emit the finalized line, then the same line
            // plus the next words. Collapse both directions: an extension
            // replaces the shorter line in place; a shorter/equal repeat drops.
            if (line.startsWith(prev.text)) { prev.text = line; continue; }
            if (prev.text.startsWith(line)) continue;
        }
        cues.push({ start: curStart, text: line });
    }
    return { text: cues.map((c) => c.text).join(' '), cues };
}

// ── yt-dlp runners (injectable seam so tests need no binary/network) ──────────
interface Meta { videoId: string; channelId?: string; channel?: string; title?: string; durationSec?: number; }

async function ytMeta(videoId: string): Promise<Meta> {
    const { stdout } = await execFileP(
        YTDLP,
        ['-J', '--skip-download', '--no-warnings', `https://www.youtube.com/watch?v=${videoId}`],
        { timeout: 60_000, maxBuffer: 64 * 1024 * 1024 },
    );
    const j = JSON.parse(stdout);
    return { videoId: j.id ?? videoId, channelId: j.channel_id, channel: j.channel ?? j.uploader, title: j.title, durationSec: j.duration };
}

async function ytSubs(videoId: string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'ytsub-'));
    try {
        await execFileP(
            YTDLP,
            ['--write-auto-subs', '--write-subs', '--sub-langs', 'en.*,en', '--skip-download',
                '--sub-format', 'vtt', '--no-warnings', '-o', join(dir, '%(id)s.%(ext)s'),
                `https://www.youtube.com/watch?v=${videoId}`],
            { timeout: 120_000, maxBuffer: 64 * 1024 * 1024 },
        );
        const vtt = (await readdir(dir)).find((f) => f.endsWith('.vtt'));
        if (!vtt) throw new Error('no captions available for this video');
        return await readFile(join(dir, vtt), 'utf8');
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
}

// Overridable in tests.
export const _runner = { meta: ytMeta, subs: ytSubs };

interface CacheEntry { data: any; timestamp: number; }
const cache = new Map<string, CacheEntry>();
const TTL_MS = 30 * 60 * 1000;

// POST /api/youtube/transcript { url }  (url = watch URL, youtu.be, or 11-char id)
// → { provider:'youtube', videoId, channelId, channel, title, durationSec, text, cues, url }
// 403 when the channel is not allowlisted — the body carries channelId so it can be vetted and added.
router.post('/transcript', async (req: AuthRequest, res: Response) => {
    if (!meterViewer(req, res)) return;
    const { url } = req.body ?? {};
    if (!url || typeof url !== 'string') return res.status(400).json({ error: 'url is required' });
    const videoId = extractVideoId(url);
    if (!videoId) return res.status(400).json({ error: 'could not parse a YouTube video id from url' });

    const cached = cache.get(videoId);
    if (cached && Date.now() - cached.timestamp < TTL_MS) return res.json({ ...cached.data, cached: true });

    let meta: Meta;
    try {
        meta = await _runner.meta(videoId);
    } catch (err: any) {
        return res.status(502).json({ error: `yt-dlp metadata failed: ${err?.message ?? err}` });
    }

    if (!isChannelAllowed(meta.channelId)) {
        return res.status(403).json({
            error: 'channel not on the YouTube allowlist (spec §3): refusing to ingest unvetted commentary as a source',
            channelId: meta.channelId ?? null,
            channel: meta.channel ?? null,
            title: meta.title ?? null,
            hint: 'vet this channel, then add its channelId to YOUTUBE_ALLOWLIST',
        });
    }

    let cleaned: { text: string; cues: Cue[] };
    try {
        cleaned = cleanVtt(await _runner.subs(videoId));
    } catch (err: any) {
        return res.status(502).json({ error: `yt-dlp captions failed: ${err?.message ?? err}` });
    }

    const data = {
        provider: 'youtube' as const,
        videoId,
        channelId: meta.channelId,
        channel: meta.channel,
        title: meta.title,
        durationSec: meta.durationSec,
        url: `https://www.youtube.com/watch?v=${videoId}`,
        text: cleaned.text,
        cues: cleaned.cues,
    };
    cache.set(videoId, { data, timestamp: Date.now() });
    if (cache.size > 100) { const k = cache.keys().next().value; if (k) cache.delete(k); }
    res.json({ ...data, cached: false });
});

export { router as youtubeRouter };
