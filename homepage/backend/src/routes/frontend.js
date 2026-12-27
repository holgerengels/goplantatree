import express from 'express';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import Project from '../models/Project.js';
import Page from '../models/Page.js';
import { loadPublicEntities } from '../utils/configLoader.js';
import { escapeHtml } from '../utils/sanitize.js';

const router = express.Router();
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Determine the path to index.html based on environment
let indexPath = '';
if (process.env.NODE_ENV === 'production' && process.platform === 'linux') {
    // Assuming standard Docker deployment with Nginx
    indexPath = '/usr/share/nginx/html/index.html';
} else {
    // Local dev: point to frontend/dist/index.html
    indexPath = path.join(__dirname, '../../../../frontend/dist/index.html');
}

// Cache index.html content in production
let cachedIndexHtml = null;
const getIndexHtml = async () => {
    if (process.env.NODE_ENV === 'production' && cachedIndexHtml) {
        return cachedIndexHtml;
    }
    const content = await fs.readFile(indexPath, 'utf-8');
    if (process.env.NODE_ENV === 'production') {
        cachedIndexHtml = content;
    }
    return content;
};

const SITE_NAME = 'Go Plant A Tree';
const DEFAULT_DESC = 'Es gibt noch so viel Platz für Bäume. Es muss sie nur jemand pflanzen!';

const getCanonicalBaseUrl = () => (process.env.SITE_URL || 'https://goplantatree.org').replace(/\/$/, '');

// Helper to resolve media URL
const getMediaUrl = async (imageSlug, variant = 'medium') => {
    if (!imageSlug) return null;
    if (imageSlug.startsWith('http')) return imageSlug;
    const vParam = variant ? `?v=${variant}` : '';
    return `/api/v1/media/by-slug/${imageSlug}/file${vParam}`;
};

const getPath = (obj, path) => path?.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);

/**
 * Meta data for entity detail URLs (/:entity/:id or /:entity/:scope/:id),
 * driven by config.public ({ scopeField, seo: { title, description, image } }).
 */
const resolveEntityMeta = async (parts) => {
    const entity = loadPublicEntities().find(e => e.urlPrefix === parts[0]);
    if (!entity) return null;
    const expectedParts = entity.scopeField ? 3 : 2;
    if (parts.length !== expectedParts) return null;

    const query = { slug: parts[expectedParts - 1] };
    if (entity.scopeField) query[entity.scopeField] = parts[1];
    if (entity.publishedField) query[entity.publishedField] = true;

    const item = await entity.model.findOne(query).lean();
    if (!item) return null;
    return {
        title: getPath(item, entity.seo.title),
        description: getPath(item, entity.seo.description),
        image: getPath(item, entity.seo.image)
    };
};

router.get('*', async (req, res, next) => {
    try {
        // Only process GET/HEAD requests that accept HTML
        if ((req.method !== 'GET' && req.method !== 'HEAD') || !req.accepts('html')) {
            return next();
        }

        // Try to read index.html
        let html;
        try {
            html = await getIndexHtml();
        } catch (err) {
            if (process.env.NODE_ENV === 'production') {
                return next(err);
            }
            // Local dev / test hint before frontend build exists
            return res.send(`<!DOCTYPE html><html><head><title>${SITE_NAME}</title></head><body><h1>Frontend not built yet. Please run npm run build in frontend.</h1></body></html>`);
        }

        const requestUrl = req.path;
        let title = SITE_NAME;
        let description = DEFAULT_DESC;
        let image = null;

        // Route matching logic
        const parts = requestUrl.split('/').filter(Boolean);
        if (parts.length === 0) {
            // Root page: home
            const page = await Page.findOne({ slug: 'home' });
            if (page) {
                title = page.title ? `${page.title} — ${SITE_NAME}` : SITE_NAME;
                description = page.heroSubtitle || page.description || description;
                image = page.image;
            }
        } else if (parts.length >= 2) {
            const entityType = parts[0];
            const slug = parts[1];

            if (entityType === 'projekt' || entityType === 'bestellen') {
                const project = await Project.findOne({ slug });
                if (project) {
                    title = `${project.name} — ${SITE_NAME}`;
                    description = project.shortDescription || description;
                    image = project.image;
                }
            } else if (entityType === 'seite') {
                const page = await Page.findOne({ slug });
                if (page) {
                    title = `${page.title} — ${SITE_NAME}`;
                    description = page.description || description;
                    image = page.image;
                }
            } else {
                // Generic entity detail (posts, trees, offerings, …)
                const meta = await resolveEntityMeta(parts);
                if (meta) {
                    if (meta.title) title = `${meta.title} — ${SITE_NAME}`;
                    description = meta.description || description;
                    image = meta.image || null;
                }
            }
        } else if (parts.length === 1 && parts[0] === 'login') {
             title = `Login — ${SITE_NAME}`;
        }

        // Resolve absolute image URL for OG tags using configured SITE_URL
        const baseUrl = getCanonicalBaseUrl();
        let absoluteImage = null;
        if (image) {
            const mediaUrl = await getMediaUrl(image);
            if (mediaUrl) {
                absoluteImage = mediaUrl.startsWith('http') ? mediaUrl : `${baseUrl}${mediaUrl}`;
            }
        }

        // Generate properly HTML-escaped meta tags
        const fullUrl = `${baseUrl}${req.path}`;
        const safeTitle = escapeHtml(title);
        const safeDesc = escapeHtml(description);
        const safeFullUrl = escapeHtml(fullUrl);
        const safeImage = absoluteImage ? escapeHtml(absoluteImage) : null;
        
        const metaTags = `
            ${safeImage ? `<link rel="preload" as="image" href="${safeImage}" />` : ''}
            <meta name="description" content="${safeDesc}" />
            <meta property="og:title" content="${safeTitle}" />
            <meta property="og:description" content="${safeDesc}" />
            <meta property="og:type" content="website" />
            <meta property="og:url" content="${safeFullUrl}" />
            <meta property="og:site_name" content="${escapeHtml(SITE_NAME)}" />
            ${safeImage ? `<meta property="og:image" content="${safeImage}" />` : ''}
            <meta name="twitter:card" content="${safeImage ? 'summary_large_image' : 'summary'}" />
            <meta name="twitter:title" content="${safeTitle}" />
            <meta name="twitter:description" content="${safeDesc}" />
            ${safeImage ? `<meta name="twitter:image" content="${safeImage}" />` : ''}
            <title>${safeTitle}</title>
        `;

        // Inject into <head>
        html = html.replace(/<title>.*<\/title>/i, '');
        html = html.replace(/<meta\s+name=["']description["'][^>]*>/i, '');
        html = html.replace('</head>', `${metaTags}</head>`);

        res.send(html);
    } catch (err) {
        console.error('Error serving dynamic index.html:', err);
        next(err);
    }
});

export default router;
