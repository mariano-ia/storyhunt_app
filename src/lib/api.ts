import { getAuth } from 'firebase/auth';
import app from './firebase';

// Authenticated fetch wrapper for admin API calls
export async function authFetch(url: string, options: RequestInit = {}): Promise<Response> {
    const auth = getAuth(app);
    await auth.authStateReady(); // right after a page load the session is still being restored
    const user = auth.currentUser;
    const token = user ? await user.getIdToken() : null;

    return fetch(url, {
        ...options,
        headers: {
            ...options.headers,
            'Content-Type': 'application/json',
            ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
        },
    });
}

/** Creates a temporary pass (7 days, 10 plays) and returns the link to share. */
export async function createSharePass(experienceId: string): Promise<string> {
    const res = await authFetch('/api/access/issue', {
        method: 'POST',
        body: JSON.stringify({ experience_id: experienceId, lang: 'es' }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo crear el pase.');
    return data.url;
}
