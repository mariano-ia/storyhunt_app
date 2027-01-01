import { notFound, redirect } from 'next/navigation';
import { getExperienceIdBySlug } from '@/lib/experience-data';

// ─── Slug Player Redirect ────────────────────────────────────────────────────
// Resolves the slug → experience id and forwards to /play/[id] keeping the
// query params, so every public entry goes through the same player and paywall.

export default async function SlugPlayerRedirect({ params, searchParams }: {
    params: Promise<{ slug: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
    const { slug } = await params;
    if (!/^[a-z0-9-]{1,80}$/i.test(slug)) notFound();

    const id = await getExperienceIdBySlug(slug);
    if (!id) notFound();

    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(await searchParams)) {
        if (typeof value === 'string') qs.set(key, value);
    }
    redirect(`/play/${id}${qs.size ? `?${qs}` : ''}`);
}
