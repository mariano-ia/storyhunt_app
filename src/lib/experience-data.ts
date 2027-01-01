// ─── Server-side experience reads (Admin SDK) ────────────────────────────────
//
// Firestore rules no longer allow anonymous reads of `experiences`: the story
// IS the product, so it only leaves the server through /api/play/[id]/start,
// after the access token was checked. API routes must read through here — the
// client SDK in lib/firestore.ts works only in the dashboard, signed in.

import { getAdminDb } from './firebase-admin';
import type { Experience, Scene, Step } from './types';

export interface ExperienceBundle {
    experience: Experience;
    steps: Step[];
    scenes: Scene[];
}

const BUNDLE_TTL_MS = 60_000;
const bundles = new Map<string, { at: number; bundle: ExperienceBundle }>();

export async function getExperienceDoc(id: string): Promise<Experience | null> {
    const snap = await getAdminDb().collection('experiences').doc(id).get();
    return snap.exists ? { ...snap.data(), id: snap.id } as Experience : null;
}

export async function listExperiences(): Promise<Experience[]> {
    const snap = await getAdminDb().collection('experiences').get();
    return snap.docs.map(d => ({ ...d.data(), id: d.id }) as Experience);
}

export async function getExperienceIdBySlug(slug: string): Promise<string | null> {
    const snap = await getAdminDb().collection('experiences').where('slug', '==', slug).limit(1).get();
    return snap.empty ? null : snap.docs[0].id;
}

/** Experience + steps + scenes. Cached for a minute; pass `fresh` for the editor preview. */
export async function getExperienceBundle(id: string, fresh = false): Promise<ExperienceBundle | null> {
    const cached = bundles.get(id);
    if (!fresh && cached && Date.now() - cached.at < BUNDLE_TTL_MS) return cached.bundle;

    const ref = getAdminDb().collection('experiences').doc(id);
    const [exp, steps, scenes] = await Promise.all([
        ref.get(),
        ref.collection('steps').orderBy('order', 'asc').get(),
        ref.collection('scenes').orderBy('order', 'asc').get(),
    ]);
    if (!exp.exists) return null;

    const bundle: ExperienceBundle = {
        experience: { ...exp.data(), id: exp.id } as Experience,
        steps: steps.docs.map(d => ({ ...d.data(), id: d.id }) as Step),
        scenes: scenes.docs.map(d => ({ ...d.data(), id: d.id }) as Scene),
    };
    bundles.set(id, { at: Date.now(), bundle });
    return bundle;
}

/** Only what the player needs. Narrator prompt, LLM key and internal ids stay on the server. */
export function toPlayerPayload({ experience, steps, scenes }: ExperienceBundle) {
    return {
        experience: {
            id: experience.id,
            name: experience.name,
            slug: experience.slug,
            mode: experience.mode,
            narrator_avatar: experience.narrator_avatar || '',
            starting_point: experience.starting_point || '',
        },
        steps: steps.map(s => ({
            id: s.id,
            scene_id: s.scene_id,
            order: s.order,
            step_type: s.step_type,
            message_to_send: s.message_to_send,
            message_to_send_en: s.message_to_send_en,
            requires_response: s.requires_response,
            delay_seconds: s.delay_seconds,
            media_url: s.media_url,
            media_type: s.media_type,
            interrupted_typing: s.interrupted_typing,
            glitch_effect: s.glitch_effect,
            next_step_id: s.next_step_id,
        })),
        scenes: scenes.map(s => ({ id: s.id, name: s.name, order: s.order, next_scene_id: s.next_scene_id })),
    };
}
