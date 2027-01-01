/** Escapes a value before it is interpolated into an HTML email. */
export function escapeHtml(value: unknown): string {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/** Only http(s) URLs may be used as link targets. */
export function safeUrl(value: unknown, fallback = 'https://storyhunt.city'): string {
    try {
        const url = new URL(String(value));
        return url.protocol === 'https:' || url.protocol === 'http:' ? escapeHtml(url.toString()) : fallback;
    } catch {
        return fallback;
    }
}
