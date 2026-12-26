const escapeHtml = (str) => String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const sanitizeHttpUrl = (url) => {
    if (!url || typeof url !== 'string') return null;
    const trimmed = url.trim();
    if (/^https?:\/\//i.test(trimmed)) {
        return escapeHtml(trimmed);
    }
    return null;
};

export function buildCaption(media) {
    if (!media) return '';

    let parts = [];

    // Title
    if (media.title) {
        parts.push(`<span class="media-caption-title">${escapeHtml(media.title)}</span>`);
    }

    // Author
    if (media.author) {
        const safeAuthor = escapeHtml(media.author);
        const safeAuthorLink = sanitizeHttpUrl(media.authorLink);
        const authorStr = safeAuthorLink
            ? `<a href="${safeAuthorLink}" target="_blank" rel="noopener noreferrer">${safeAuthor}</a>`
            : safeAuthor;
        parts.push(`© ${authorStr}`);
    }

    // Source
    const safeSourceLink = sanitizeHttpUrl(media.sourceLink);
    if (safeSourceLink) {
        parts.push(`(<a href="${safeSourceLink}" target="_blank" rel="noopener noreferrer">Quelle</a>)`);
    }

    // Combine Title, Author, Source
    let leftSide = parts.join(' ');

    // License
    let licenseStr = '';
    if (media.license) {
        const safeLicense = escapeHtml(media.license);
        const safeLicenseLink = sanitizeHttpUrl(media.licenseLink);
        licenseStr = safeLicenseLink
            ? `<a href="${safeLicenseLink}" target="_blank" rel="noopener noreferrer">${safeLicense}</a>`
            : safeLicense;
    }

    // Final composition
    if (leftSide && licenseStr) {
        return `${leftSide} | ${licenseStr}`;
    } else if (leftSide) {
        return leftSide;
    } else if (licenseStr) {
        return licenseStr;
    }

    return '';
}

export function mediaUrl(slug, variant) {
    if (!slug || typeof slug !== 'string') return null;
    const base = `/api/v1/media/by-slug/${encodeURIComponent(slug)}/file`;
    return variant ? `${base}?v=${encodeURIComponent(variant)}` : base;
}
