import { log } from 'apify';

// Some public APIs refuse requests that identify themselves only as Node's default "node" user agent (data.cms.gov
// started doing so in October 2026), so every request says which tool is asking and where to find it.
const USER_AGENT = 'nuget-package-lookup/0.1 (+https://apify.com/m_ctim/nuget-package-lookup)';

const BASE_URL = 'https://azuresearch-usnc.nuget.org/query';
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_ATTEMPTS = 3;
const BASE_DELAY_MS = 1000;

async function fetchWithTimeout(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
        return await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

async function fetchPackage(packageId) {
    const url = new URL(BASE_URL);
    url.searchParams.set('q', `packageid:${packageId}`);
    url.searchParams.set('prerelease', 'false');
    url.searchParams.set('take', '5');

    let lastErr;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        try {
            const res = await fetchWithTimeout(url);
            const body = await res.json().catch(() => null);

            if (res.ok && body && Array.isArray(body.data)) {
                // The search endpoint does relevance matching, not an exact-ID lookup — only
                // trust a hit whose own id matches the requested package exactly (case-insensitive),
                // otherwise a near-miss like a different package with a similar name could silently
                // be reported as if it were the one asked for.
                const exact = body.data.find((d) => d?.id?.toLowerCase() === packageId.toLowerCase());
                return exact ? { found: true, data: exact } : { found: false };
            }

            const retryable = res.status === 429 || res.status >= 500 || body === null;
            lastErr = new Error(`NuGet API request failed for "${packageId}": ${res.status} ${res.statusText}`);
            if (!retryable) throw lastErr;
        } catch (err) {
            lastErr = err.name === 'AbortError'
                ? new Error(`NuGet API request timed out for "${packageId}" (attempt ${attempt}/${MAX_ATTEMPTS})`)
                : err;
        }
        if (attempt < MAX_ATTEMPTS) {
            const delay = BASE_DELAY_MS * 2 ** (attempt - 1);
            log.warning(`Retrying NuGet request for "${packageId}" in ${delay}ms (attempt ${attempt}/${MAX_ATTEMPTS}): ${lastErr.message}`);
            await new Promise((r) => setTimeout(r, delay));
        }
    }
    throw lastErr;
}

export async function fetchPackages(packageIds) {
    const results = [];
    for (const packageId of packageIds) {
        try {
            const outcome = await fetchPackage(packageId);
            if (!outcome.found) {
                results.push({ packageId, found: false });
                continue;
            }
            const p = outcome.data;
            results.push({
                packageId: p.id ?? packageId,
                found: true,
                latestVersion: p.version ?? null,
                description: p.description ?? null,
                totalDownloads: p.totalDownloads ?? null,
                authors: Array.isArray(p.authors) ? p.authors : null,
                owners: Array.isArray(p.owners) ? p.owners : null,
                verified: p.verified ?? null,
                licenseUrl: p.licenseUrl ?? null,
                projectUrl: p.projectUrl ?? null,
                tags: Array.isArray(p.tags) ? p.tags : null,
            });
        } catch (err) {
            log.warning(`Skipping "${packageId}" after repeated failures: ${err.message}`);
            results.push({ packageId, found: false, error: err.message });
        }
    }
    return results;
}
