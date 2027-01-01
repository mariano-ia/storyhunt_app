// ─── Request helpers shared by the public API routes ─────────────────────────
import { NextResponse } from 'next/server';

export const EMAIL_RE = /^[^\s@<>"'`(),;:\\[\]]{1,64}@[a-z0-9](?:[a-z0-9.-]{0,250}[a-z0-9])?\.[a-z]{2,24}$/i;
export const DOC_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Lowercased, trimmed email — or '' when it is not a plausible address. */
export function normalizeEmail(raw: unknown): string {
    if (typeof raw !== 'string') return '';
    const email = raw.trim().toLowerCase();
    return email.length <= 254 && EMAIL_RE.test(email) ? email : '';
}

/** Trimmed string capped at `max` chars. Anything that is not a string becomes ''. */
export function cleanText(raw: unknown, max: number): string {
    return typeof raw === 'string' ? raw.trim().slice(0, max) : '';
}

/** Client IP. Vercel overwrites x-forwarded-for at the edge, so it can't be spoofed. */
export function clientIp(req: Request): string {
    return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
}

/** Parses a JSON object body with a size cap. Returns null when invalid or too large. */
export async function readJson(req: Request, maxBytes = 16_384): Promise<Record<string, unknown> | null> {
    try {
        const raw = await req.text();
        if (raw.length > maxBytes) return null;
        const body: unknown = JSON.parse(raw);
        return body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null;
    } catch {
        return null;
    }
}

export function fail(status: number, error: string, code?: string) {
    return NextResponse.json({ error, ...(code ? { code } : {}) }, { status, headers: { 'Cache-Control': 'no-store' } });
}
