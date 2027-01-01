import { NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { listExperiences } from '@/lib/experience-data';

// ─── GET /api/public/experiences ─────────────────────────────────────────────
// Published and coming_soon experiences, web info only (never the story).
// No auth — consumed by StoryHuntWeb to render the cards.
// Order: published first (best sellers first), then coming_soon.
// Cached, so a change in the dashboard takes a couple of minutes to show up.

const TTL_MS = 60_000;
let cache: { at: number; data: unknown[] } | null = null;

async function countSales(experienceId: string): Promise<number> {
    try {
        const snap = await getAdminDb().collection('sales').where('experience_id', '==', experienceId).count().get();
        return snap.data().count;
    } catch (err) {
        console.error('[public/experiences] sales count failed', err);
        return 0;
    }
}

async function load() {
    const visible = (await listExperiences()).filter(e => e.status === 'published' || e.status === 'coming_soon');
    const sales = await Promise.all(visible.map(e => (e.status === 'published' ? countSales(e.id) : -1)));

    return visible
        .map((exp, i) => ({
            sold: sales[i],
            card: {
                id: exp.id,
                name: exp.name,
                slug: exp.slug,
                status: exp.status,
                web_tagline: exp.web_tagline || '',
                web_description: exp.web_description || exp.description,
                web_image: exp.web_image || '',
                price: exp.price || 0,
                distance: exp.distance || '',
                duration: exp.duration || '',
                difficulty: exp.difficulty || '',
                location: exp.location || '',
                starting_point: exp.starting_point || '',
                narrator_avatar: exp.narrator_avatar || '',
            },
        }))
        .sort((a, b) => b.sold - a.sold)
        .map(e => e.card);
}

export async function GET() {
    try {
        if (!cache || Date.now() - cache.at > TTL_MS) cache = { at: Date.now(), data: await load() };
        return NextResponse.json(cache.data, {
            headers: {
                'Access-Control-Allow-Origin': '*',
                'Cache-Control': 'public, s-maxage=120, stale-while-revalidate=600',
            },
        });
    } catch (err) {
        console.error('[public/experiences]', err);
        return NextResponse.json({ error: 'Error fetching experiences' }, { status: 500 });
    }
}
