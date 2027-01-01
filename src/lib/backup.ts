// ─── Daily backup ────────────────────────────────────────────────────────────
// Firestore's managed backups need a billing account, which this project does
// not have, so the data is exported to a PRIVATE Vercel Blob store: one gzipped
// JSON per day, kept for 30 days. scripts/restore-backup.mjs puts it back.

import { gzipSync } from 'zlib';
import { del, list, put } from '@vercel/blob';
import { getAdminDb } from './firebase-admin';

const COLLECTIONS = ['experiences', 'access_tokens', 'sales', 'contacts', 'discount_coupons', 'user_sessions', 'admins', 'events'];
const PREFIX = 'firestore/';
const KEEP_DAYS = 30;

export async function backupFirestore(): Promise<{ path: string; documents: number }> {
    const db = getAdminDb();
    const documents: Record<string, FirebaseFirestore.DocumentData> = {};
    for (const name of COLLECTIONS) {
        const snap = await db.collection(name).get();
        snap.docs.forEach(d => { documents[d.ref.path] = d.data(); });
        if (name === 'experiences') {
            for (const exp of snap.docs) {
                const [steps, scenes] = await Promise.all([exp.ref.collection('steps').get(), exp.ref.collection('scenes').get()]);
                [...steps.docs, ...scenes.docs].forEach(d => { documents[d.ref.path] = d.data(); });
            }
        }
    }

    const createdAt = new Date().toISOString();
    const path = `${PREFIX}${createdAt.slice(0, 10)}.json.gz`;
    await put(path, gzipSync(JSON.stringify({ created_at: createdAt, documents })), {
        access: 'private',
        contentType: 'application/gzip',
        allowOverwrite: true,
    });

    const cutoff = Date.now() - KEEP_DAYS * 86_400_000;
    const { blobs } = await list({ prefix: PREFIX });
    const old = blobs.filter(b => new Date(b.uploadedAt).getTime() < cutoff).map(b => b.url);
    if (old.length > 0) await del(old);

    return { path, documents: Object.keys(documents).length };
}
