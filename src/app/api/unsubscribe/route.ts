import { NextRequest, NextResponse } from 'next/server';
import { unsubscribe } from '@/lib/contacts';
import { limited } from '@/lib/rate-limit';
import { clientIp, fail, normalizeEmail, readJson } from '@/lib/request';

// ─── /api/unsubscribe ────────────────────────────────────────────────────────
// POST: marks the contact as unsubscribed. Two callers:
//   - Gmail/Outlook one-click (RFC 8058): ?email=… with a form body.
//   - The /unsubscribe page: JSON { email }.
// GET changes nothing (link scanners and prefetchers open every URL in an
// email): it takes the person to the confirmation page.

export async function POST(req: NextRequest) {
    const tooMany = await limited({ name: 'unsubscribe', key: clientIp(req), max: 60, windowSec: 600 });
    if (tooMany) return tooMany;

    const fromUrl = req.nextUrl.searchParams.get('email');
    const email = normalizeEmail(fromUrl ?? (await readJson(req, 1_024))?.email);
    if (!email) return fail(400, 'A valid email is required');

    try {
        await unsubscribe(email);
        return NextResponse.json({ ok: true });
    } catch (err) {
        console.error('[unsubscribe]', err);
        return fail(500, 'Something went wrong');
    }
}

export async function GET(req: NextRequest) {
    const email = normalizeEmail(req.nextUrl.searchParams.get('email'));
    return NextResponse.redirect(`https://storyhunt.city/unsubscribe${email ? `?email=${encodeURIComponent(email)}` : ''}`, 302);
}
