// ─── Signup bot filter ───────────────────────────────────────────────────────
// Two checks that real visitors always pass. They hold no list of domains or
// names to maintain. A bot that drives a real browser and types a working
// address still gets through: the rate limits are what contains that one.

import { Resolver } from 'node:dns/promises';

const LOOKUP_MS = 4_000;

/** Browsers send Origin on every form or fetch POST; simple scripts send neither header. */
export function looksLikeBrowser(req: Request): boolean {
    return req.headers.has('origin') || req.headers.has('sec-fetch-site');
}

// Codes that mean "the DNS answered, and there is nothing here".
const NOTHING_THERE = new Set(['ENOTFOUND', 'ENODATA', 'EBADNAME']);
const isNothing = (err: unknown) => NOTHING_THERE.has((err as NodeJS.ErrnoException)?.code ?? '');

/** Does this domain take mail? 'unknown' when the DNS fails or is too slow to say. */
async function lookUp(domain: string, maxMs: number): Promise<'yes' | 'no' | 'unknown'> {
    const resolver = new Resolver({ timeout: 1_500, tries: 2 });
    // Cancelling makes the pending lookup fail with ECANCELLED, hence 'unknown'.
    const timer = setTimeout(() => resolver.cancel(), maxMs);
    try {
        try {
            // A single empty record means "this domain takes no mail" (RFC 7505).
            const servers = await resolver.resolveMx(domain);
            return servers.some(mx => mx.exchange !== '' && mx.exchange !== '.') ? 'yes' : 'no';
        } catch (err) {
            if (!isNothing(err)) return 'unknown';
        }
        // Without MX records, mail goes to the address of the domain itself (RFC 5321).
        const found = await Promise.allSettled([resolver.resolve4(domain), resolver.resolve6(domain)]);
        if (found.some(r => r.status === 'fulfilled')) return 'yes';
        return found.every(r => r.status === 'rejected' && isNothing(r.reason)) ? 'no' : 'unknown';
    } finally {
        clearTimeout(timer);
    }
}

/**
 * False when the domain of this address can't get mail: it does not exist, it
 * refuses mail, or its DNS is broken (what a suspended spam domain looks like).
 * If gmail.com can't be looked up either, the problem is ours and everyone gets
 * through: better to let a bot in than to lose a customer.
 */
export async function canReceiveMail(email: string): Promise<boolean> {
    const answer = await lookUp(email.slice(email.lastIndexOf('@') + 1), LOOKUP_MS);
    if (answer !== 'unknown') return answer === 'yes';
    return (await lookUp('gmail.com', LOOKUP_MS / 2)) !== 'yes';
}
