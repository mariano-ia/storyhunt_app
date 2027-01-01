// ─── Rate limiting ───────────────────────────────────────────────────────────
//
// Three layers, cheapest first:
//   1. Vercel Firewall rule on /api/* (edge, per IP) — absorbs floods.
//   2. In-memory window per function instance — free, best effort.
//   3. `durable: true` → counter in Firestore, shared by every instance. Used
//      only where a request costs money or reputation (AI calls, emails,
//      checkout), because each check is a read + a write.
//
// Keys are hashed, so no IP or email is stored in clear.

import crypto from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { getAdminDb } from './firebase-admin';
import { fail } from './request';

export interface Limit {
    name: string;
    key: string;
    max: number;
    windowSec: number;
    durable?: boolean;
}

const memory = new Map<string, { count: number; resetAt: number }>();

function allowInMemory(id: string, max: number, windowSec: number): boolean {
    const now = Date.now();
    if (memory.size > 5000) {
        for (const [k, v] of memory) if (v.resetAt <= now) memory.delete(k);
        if (memory.size > 5000) memory.clear();
    }
    const hit = memory.get(id);
    if (!hit || hit.resetAt <= now) {
        memory.set(id, { count: 1, resetAt: now + windowSec * 1000 });
        return true;
    }
    hit.count++;
    return hit.count <= max;
}

export async function allow(limit: Limit): Promise<boolean> {
    const windowId = Math.floor(Date.now() / 1000 / limit.windowSec);
    const hash = crypto.createHash('sha256').update(`${limit.name}:${limit.key}`).digest('hex').slice(0, 24);
    const id = `${limit.name}_${hash}_${windowId}`;

    if (!allowInMemory(id, limit.max, limit.windowSec)) return false;
    if (!limit.durable) return true;

    try {
        const ref = getAdminDb().collection('rate_limits').doc(id);
        const snap = await ref.get();
        if ((snap.data()?.count ?? 0) >= limit.max) return false;
        await ref.set({
            count: FieldValue.increment(1),
            // Removed by the daily security-watch cron once expired.
            expires_at: new Date((windowId + 2) * limit.windowSec * 1000).toISOString(),
        }, { merge: true });
        return true;
    } catch (err) {
        // These guard money and reputation: when in doubt, block.
        console.error(`[rate-limit] ${limit.name} check failed:`, err);
        return false;
    }
}

/** Returns a 429 response if any of the limits is exceeded, otherwise null. */
export async function limited(...limits: Limit[]) {
    for (const limit of limits) {
        if (!(await allow(limit))) {
            console.warn(`[rate-limit] blocked by ${limit.name}`);
            return fail(429, 'Too many requests. Please try again in a few minutes.', 'rate_limited');
        }
    }
    return null;
}
