// AR-6 localhost · the two spec defects (docs/TRANSCRIPT_INGESTION_SPEC.md §3)
// turned into assertions, plus the allowlist gate that keeps unvetted commentary
// out of the corpus. All offline: yt-dlp is stubbed through the _runner seam, so
// no binary and no network are touched.
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';

vi.hoisted(() => {
    process.env.SUPABASE_URL ??= 'http://localhost:54321';
    process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test-service-role';
});

const { youtubeRouter, cleanVtt, extractVideoId, isChannelAllowed, _runner } = await import('./youtube.js');

describe('cleanVtt', () => {
    it('strips inline word-timing tags and <c> spans', () => {
        const vtt = [
            'WEBVTT', 'Kind: captions', 'Language: en', '',
            '00:00:00.030 --> 00:00:02.969 align:start position:0%',
            'hello<00:00:00.539><c> everyone</c><00:00:01.000><c> welcome</c>',
        ].join('\n');
        const { text } = cleanVtt(vtt);
        expect(text).toBe('hello everyone welcome');
        expect(text).not.toMatch(/<|>/);
    });

    it('collapses rolling duplicate lines (the ~2x word-count defect)', () => {
        // Auto-captions re-emit the finalized line, then that line plus the next
        // words. Raw has the phrase 3x; cleaned must carry it once.
        const vtt = [
            'WEBVTT', '',
            '00:00:01.000 --> 00:00:02.000', 'record revenue net',
            '00:00:02.000 --> 00:00:03.000', 'record revenue net',
            '00:00:03.000 --> 00:00:05.000', 'record revenue net income up 34%',
        ].join('\n');
        const { text, cues } = cleanVtt(vtt);
        expect(text).toBe('record revenue net income up 34%');
        expect(cues).toHaveLength(1);
    });

    it('keeps the first start timestamp of a line so a citation can deep-link', () => {
        const vtt = [
            'WEBVTT', '',
            '00:01:11.500 --> 00:01:13.000', 'guidance for next quarter',
            '00:01:13.000 --> 00:01:15.000', 'guidance for next quarter remains strong',
        ].join('\n');
        const { cues } = cleanVtt(vtt);
        expect(cues).toHaveLength(1);
        expect(cues[0].start).toBe('00:01:11.500');
        expect(cues[0].text).toBe('guidance for next quarter remains strong');
    });

    it('drops WEBVTT / Kind / Language header noise', () => {
        const { text } = cleanVtt('WEBVTT\nKind: captions\nLanguage: en\n\n00:00:00.000 --> 00:00:01.000\nopening line');
        expect(text).toBe('opening line');
    });
});

describe('extractVideoId', () => {
    it.each([
        ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
        ['https://youtu.be/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
        ['https://www.youtube.com/shorts/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
        ['dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ])('parses %s', (input, id) => expect(extractVideoId(input)).toBe(id));

    it('returns null for a non-YouTube url', () => {
        expect(extractVideoId('https://example.com/video')).toBeNull();
    });
});

describe('isChannelAllowed', () => {
    it('is false by default (empty allowlist) and true only for listed ids', () => {
        expect(isChannelAllowed('UCxyz', new Set())).toBe(false);
        expect(isChannelAllowed('UCxyz', new Set(['UCxyz']))).toBe(true);
        expect(isChannelAllowed(undefined, new Set(['UCxyz']))).toBe(false);
    });
});

describe('POST /api/youtube/transcript', () => {
    let server: Server;
    let base: string;
    const post = (body: unknown) =>
        fetch(`${base}/api/youtube/transcript`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });

    beforeAll(async () => {
        const app = express();
        app.use(express.json());
        app.use('/api/youtube', youtubeRouter);
        await new Promise<void>((r) => { server = app.listen(0, () => r()); });
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });

    beforeEach(() => {
        process.env.DEV_AUTH_BYPASS = '1';
        process.env.YOUTUBE_ALLOWLIST = 'UCallowed';
        _runner.meta = vi.fn(async (id: string) => ({ videoId: id, channelId: 'UCallowed', channel: 'AMD IR', title: 'AMD Q4 Call' }));
        _runner.subs = vi.fn(async () => 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nrecord revenue net\n00:00:02.000 --> 00:00:04.000\nrecord revenue net up 34%');
    });

    it('400 on a url with no parseable video id', async () => {
        const res = await post({ url: 'https://example.com' });
        expect(res.status).toBe(400);
    });

    it('403 when the channel is not allowlisted, echoing channelId to vet', async () => {
        _runner.meta = vi.fn(async (id: string) => ({ videoId: id, channelId: 'UCrandom', channel: 'Some Explainer', title: 'hot take' }));
        const res = await post({ url: 'https://youtu.be/dQw4w9WgXcQ' });
        expect(res.status).toBe(403);
        const body = await res.json();
        expect(body.channelId).toBe('UCrandom');
        expect(_runner.subs).not.toHaveBeenCalled();
    });

    it('200 with cleaned transcript when the channel is allowlisted', async () => {
        const res = await post({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.provider).toBe('youtube');
        expect(body.channelId).toBe('UCallowed');
        expect(body.text).toBe('record revenue net up 34%');
        expect(body.cues[0].start).toBe('00:00:01.000');
    });
});
