// Puts data back from a daily backup (see src/lib/backup.ts).
//
// 1. Download the file: Vercel → Storage → the private blob store → firestore/AAAA-MM-DD.json.gz
// 2. See what would change:   node scripts/restore-backup.mjs file.json.gz experiences
// 3. Do it:                   node scripts/restore-backup.mjs file.json.gz experiences --write
//
// The second argument is a collection or a path prefix (experiences/abc123).
// It overwrites the documents in the backup; it does not delete newer ones.
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { db } from './_admin.mjs';

const [file, prefix, flag] = process.argv.slice(2);
if (!file || !prefix) {
    console.error('Usage: node scripts/restore-backup.mjs <file.json.gz> <collection or path> [--write]');
    process.exit(1);
}
const backup = JSON.parse(gunzipSync(fs.readFileSync(file)).toString('utf8'));
const entries = Object.entries(backup.documents).filter(([p]) => p === prefix || p.startsWith(`${prefix}/`));
console.log(`Backup from ${backup.created_at}: ${entries.length} documents under "${prefix}".`);

// Firestore dates were stored as { _seconds, _nanoseconds }.
const revive = value => {
    if (Array.isArray(value)) return value.map(revive);
    if (!value || typeof value !== 'object') return value;
    if (typeof value._seconds === 'number') return new Date(value._seconds * 1000 + Math.round((value._nanoseconds ?? 0) / 1e6));
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, revive(v)]));
};

if (flag !== '--write') {
    for (const [p] of entries.slice(0, 50)) console.log(`  ${p}`);
    console.log('Nothing was written. Add --write to restore.');
} else {
    for (let i = 0; i < entries.length; i += 400) {
        const batch = db.batch();
        for (const [p, data] of entries.slice(i, i + 400)) batch.set(db.doc(p), revive(data));
        await batch.commit();
    }
    console.log(`Restored ${entries.length} documents.`);
}
