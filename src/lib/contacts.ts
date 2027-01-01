// ─── Contacts (server) ───────────────────────────────────────────────────────

import crypto from 'crypto';
import { getAdminDb } from './firebase-admin';

const contactId = (email: string) => crypto.createHash('sha256').update(email).digest('hex').slice(0, 32);

/**
 * Returns the contact for this (already normalized) email, creating it when it
 * does not exist. The id derives from the email, so two simultaneous requests
 * can't create the same person twice.
 */
export async function findOrCreateContact(email: string, fields: Record<string, unknown>) {
    const contacts = getAdminDb().collection('contacts');
    const existing = await contacts.where('email', '==', email).get();
    if (!existing.empty) return { created: false, docs: existing.docs };

    const ref = contacts.doc(contactId(email));
    let created = true;
    try {
        await ref.create({ email, status: 'new', created_at: new Date().toISOString(), ...fields });
    } catch {
        created = false; // someone else created it a moment ago
    }
    return { created, docs: [await ref.get()] };
}

export async function isUnsubscribed(email: string): Promise<boolean> {
    const snap = await getAdminDb().collection('contacts').where('email', '==', email.toLowerCase()).get();
    return snap.docs.some(d => d.data().unsubscribed === true);
}

export async function unsubscribe(email: string): Promise<void> {
    const now = new Date().toISOString();
    // Creates the row when missing, so later signups with this address stay silent.
    const { docs } = await findOrCreateContact(email, { source: 'unsubscribe' });
    await Promise.all(docs.map(d => d.ref.update({ unsubscribed: true, unsubscribed_at: now })));
}
