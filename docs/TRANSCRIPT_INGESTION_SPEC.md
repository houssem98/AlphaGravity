# Transcript ingestion — spec and evidence

**Status: specified, not built.** Two blockers are the user's to clear (§5), so AR-6
deliberately ends here. Written for whoever implements it later; everything below
was measured on 2026-09-18, not assumed.

## 1. What this would add

Earnings calls, analyst days and CEO interviews exist on YouTube with captions.
Today the corpus holds filings only (gap G3 in `docs/AGENT_REACH_ROADMAP.md`), so
management's spoken guidance — the part that moves a stock the day it is said — is
absent from retrieval.

## 2. Measured, on this machine

Keyless throughout: `yt-dlp` needs no API key, and `ytsearch` works without one.

| Video | Duration | Fetch | Subtitle file | Words |
|---|---|---|---|---|
| AMD Q4 FY25 earnings call (Benzinga) | 3,815s | **8s** | 470,210 B | ~26,574 |
| "Presentation: Nvidia Q3 FY2026" (Inside The Wall) | 205s | **6s** | 26,310 B | ~1,265 |
| "Ep34. Microsoft's AI Ascendancy" (GenDive Media) | 1,120s | **5s** | 182,404 B | ~9,848 |

Figures survive the captions: the AMD file carries **159** `billion`/`million`
mentions and 4,234 decimal numbers, including `quarter revenue grew 34%
year-over-year` and `record revenue, net`.

## 3. The two defects this prototype found

**Search returns commentary, not the call.** Only **1 of 3** results was an actual
earnings call, and even that one was Benzinga's rebroadcast rather than the
issuer's own stream. The other two were third-party explainer channels. Ingesting
search results directly would put a YouTuber's summary into the corpus wearing the
same citation as an issuer's own words — worse than having no transcripts, because
it is wrong with provenance attached. **Mitigation: an allowlist of issuer and
recognised-wire channel IDs, and every chunk tagged with `channel_id`, never a
bare "YouTube" source.**

**Auto-captions need cleaning before indexing.** The VTT is not prose: it carries
inline timing tags (`<00:07:43.759><c>for</c>`) and repeats each line as the
rolling caption advances, so the raw file roughly doubles the real word count.
Strip tags, de-duplicate consecutive overlapping lines, keep one timestamp per
cue so a citation can deep-link to `?t=`.

## 4. Design

```
allowlist(channel_id)                    # §3, non-negotiable
  → yt-dlp --write-auto-sub --skip-download --sub-format vtt
  → clean_vtt()                          # strip tags, dedupe, keep cue starts
  → chunker (existing)                   # prefix ticker + company + call date
  → indexing/ (existing vector + keyword writers)
```

It reuses the ingestion pipeline unchanged; only the source adapter and
`clean_vtt()` are new. Chunk metadata adds `channel_id`, `video_id`, `cue_start`
so a citation resolves to a timestamped URL.

**Where it runs:** a gravity-api worker on Fly. Not Vercel — `yt-dlp` is a binary
and a long call takes minutes, which no serverless function should hold.

## 5. Blockers — both user-only

- **E-D, deploy.** Fly's builder returns `ensure depot builder failed (status
  403): Your account has overdue invoices`. Nothing ships until that is settled.
- **E-P, residential proxy.** agent-reach's own `docs/install.md:193` tells server
  users to buy one (~$1/month) when the datacenter IP is rate-limited. Every fetch
  above ran from a residential connection; **none of this is evidence that it works
  from Fly**, and claiming otherwise would be the easiest mistake in this document.

## 6. What to do first when unblocked

1. Build the channel allowlist and verify it against a known issuer call.
2. Implement `clean_vtt()` with tests over the three files this prototype pulled.
3. Only then wire the ingestion adapter, and measure fetch success from Fly's IP
   **before** deciding whether the proxy is actually needed.
