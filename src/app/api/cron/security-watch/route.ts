import { NextResponse } from 'next/server';
import { getAdminAuth, getAdminDb } from '@/lib/firebase-admin';
import { backupFirestore } from '@/lib/backup';
import { rejectUnlessCron } from '@/lib/cron-auth';
import { logCronRun } from '@/lib/cron-log';
import { escapeHtml } from '@/lib/html';
import { alertAdmins } from '@/lib/mailer';

// ─── GET /api/cron/security-watch ────────────────────────────────────────────
// Once a day:
//   1. Compares what sells, what discounts and who has access against what it
//      saw the day before, and emails the admins if anything changed. This is
//      what was missing in November 2026, when an intruder published fake
//      products and coupons and nobody found out for weeks.
//   2. Flags an unusual number of free sales.
//   3. Backs up the database.
//   4. Deletes expired rate-limit counters.
// It never writes to customers and never changes products, coupons or users.

export const maxDuration = 120;

const FREE_SALES_ALERT = 15;
const AI_KEY = 'Clave de OpenAI';

type Snapshot = Record<string, string>; // "Experiencia · abc123" → readable description

async function takeSnapshot(): Promise<Snapshot> {
    const db = getAdminDb();
    const [experiences, coupons, admins, users] = await Promise.all([
        db.collection('experiences').get(),
        db.collection('discount_coupons').get(),
        db.collection('admins').get(),
        getAdminAuth().listUsers(1000),
    ]);
    const snapshot: Snapshot = {};
    experiences.forEach(d => {
        const e = d.data();
        snapshot[`Experiencia ${d.id}`] = `"${e.name}" — ${e.status}, modo ${e.mode}, USD ${e.price ?? 'sin precio'}, /${e.slug ?? ''}`;
    });
    coupons.forEach(d => {
        const c = d.data();
        // Usage is left out on purpose: it changes with every sale.
        const discount = c.discount_type === 'percent' ? `${c.discount_value}%` : `USD ${c.discount_value}`;
        const enabled = c.status === 'disabled' ? 'desactivado' : 'habilitado';
        snapshot[`Cupón ${d.id}`] = `${c.code} — ${discount}, máximo ${c.max_redemptions} usos, hasta ${String(c.valid_until).slice(0, 10)}, ${enabled}`;
    });
    admins.forEach(d => { snapshot[`Administrador ${d.id}`] = String(d.data().email); });
    users.users.forEach(u => {
        snapshot[`Cuenta de acceso ${u.uid}`] = `${u.email ?? 'sin email'}${u.disabled ? ' (deshabilitada)' : ''}`;
    });
    // An expired or revoked key goes unnoticed: the walk keeps working, but the
    // narrator answers with fixed phrases.
    const ai = await fetch('https://api.openai.com/v1/models', {
        headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY ?? ''}` },
        signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    if (ai && (ai.ok || ai.status === 401)) snapshot[AI_KEY] = ai.ok ? 'funciona' : 'NO funciona';
    return snapshot;
}

function diff(before: Snapshot, after: Snapshot): string[] {
    const changes: string[] = [];
    for (const [key, value] of Object.entries(after)) {
        if (!(key in before)) changes.push(`NUEVO · ${key}: ${value}`);
        else if (before[key] !== value) changes.push(`CAMBIÓ · ${key}: ${before[key]} → ${value}`);
    }
    for (const [key, value] of Object.entries(before)) {
        if (!(key in after)) changes.push(`BORRADO · ${key}: ${value}`);
    }
    return changes;
}

async function deleteExpiredCounters(): Promise<number> {
    const db = getAdminDb();
    const expired = await db.collection('rate_limits').where('expires_at', '<', new Date().toISOString()).limit(400).get();
    if (expired.empty) return 0;
    const batch = db.batch();
    expired.docs.forEach(d => batch.delete(d.ref));
    await batch.commit();
    return expired.size;
}

export async function GET(request: Request) {
    const rejected = rejectUnlessCron(request);
    if (rejected) return rejected;

    const startedAt = new Date().toISOString();
    const problems: string[] = [];
    const db = getAdminDb();

    // Each part runs even if another one fails; every failure is reported.
    let changes: string[] = [];
    let after: Snapshot | null = null;
    const stateRef = db.collection('security_state').doc('baseline');
    try {
        after = await takeSnapshot();
        const before = (await stateRef.get()).data()?.snapshot as Snapshot | undefined;
        if (before) {
            // OpenAI unreachable right now is not news: keep what was known.
            if (before[AI_KEY] && !after[AI_KEY]) after[AI_KEY] = before[AI_KEY];
            changes = diff(before, after);
        }
    } catch (err) {
        console.error('[security-watch] snapshot failed:', err);
        problems.push('No se pudo comparar productos, cupones y accesos.');
    }

    try {
        const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
        const sales = await db.collection('sales').where('created_at', '>=', dayAgo).get();
        const free = sales.docs.filter(d => !(d.data().amount > 0));
        if (free.length >= FREE_SALES_ALERT) {
            const codes = [...new Set(free.map(d => d.data().coupon_code || 'sin cupón'))].join(', ');
            problems.push(`${free.length} accesos gratis en 24 horas (${codes}). Si no hay una promo en marcha, desactivá el cupón.`);
        }
    } catch (err) {
        console.error('[security-watch] sales check failed:', err);
        problems.push('No se pudieron revisar las ventas.');
    }

    let backup: { path: string; documents: number } | null = null;
    try {
        backup = await backupFirestore();
    } catch (err) {
        console.error('[security-watch] backup failed:', err);
        problems.push('Falló el backup de la base de datos.');
    }

    const cleaned = await deleteExpiredCounters().catch(() => -1);

    let alerted = true;
    if (changes.length > 0 || problems.length > 0) {
        const items = (rows: string[]) => `<ul>${rows.map(r => `<li style="margin-bottom:8px">${escapeHtml(r)}</li>`).join('')}</ul>`;
        alerted = await alertAdmins(
            `[StoryHunt] ${changes.length > 0 ? `${changes.length} cambio(s) para revisar` : 'Aviso de seguridad'}`,
            `<div style="font-family:sans-serif;max-width:640px;line-height:1.5">
                ${changes.length > 0 ? `<p>Desde ayer cambió esto. Si fuiste vos, no hace falta hacer nada. <strong>Si no lo reconocés, entrá al panel y cambiá tu contraseña.</strong></p>${items(changes)}` : ''}
                ${problems.length > 0 ? `<p>Para mirar:</p>${items(problems)}` : ''}
                <p><a href="https://storyhunt-app.vercel.app/dashboard">Abrir el panel</a></p>
            </div>`,
        );
    }
    // The new baseline is saved only if the changes were delivered: otherwise
    // tomorrow's run reports them again.
    if (after && alerted) await stateRef.set({ snapshot: after, updated_at: startedAt });

    const ok = problems.length === 0 && alerted;
    await logCronRun('security-watch', startedAt, ok, {
        changes: changes.length, problems: problems.length, backup_documents: backup?.documents ?? 0, cleaned,
    });
    return NextResponse.json({ ok, changes: changes.length, problems: problems.length, backup, cleaned, alerted }, { status: ok ? 200 : 500 });
}
