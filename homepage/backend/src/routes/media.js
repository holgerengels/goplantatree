import { Router } from 'express';
import multer from 'multer';
import { extname } from 'path';
import { auth, requirePermission } from '../middleware/auth.js';
import Media from '../models/Media.js';
import { findReferences } from '../utils/refIntegrity.js';
import sizeOf from 'image-size';
import { slugify } from '../utils/slugify.js';
import { generateVariants } from '../utils/imageVariants.js';
import { escapeRegex } from '../utils/sanitize.js';

const SAFE_INLINE_MIMES = new Set([
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'image/avif',
    'video/mp4',
    'video/webm',
    'audio/mpeg',
    'audio/ogg',
    'application/pdf'
]);

const FORBIDDEN_UPLOAD_MIMES = new Set([
    'text/html',
    'application/xhtml+xml',
    'text/javascript',
    'application/javascript'
]);

export function sendMediaResponse(res, buffer, mimeType, cacheControl = 'public, max-age=86400, must-revalidate') {
    const cleanMime = (mimeType || 'application/octet-stream').split(';')[0].trim().toLowerCase();
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cache-Control', cacheControl);

    if (FORBIDDEN_UPLOAD_MIMES.has(cleanMime)) {
        res.set('Content-Type', 'text/plain; charset=utf-8');
        res.set('Content-Disposition', 'attachment');
        res.set('Content-Security-Policy', "default-src 'none'; sandbox");
        return res.send(buffer);
    }

    if (!SAFE_INLINE_MIMES.has(cleanMime)) {
        res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    }

    res.set('Content-Type', mimeType || 'application/octet-stream');
    return res.send(buffer);
}

const PUBLIC_MEDIA_INFO_FIELDS = 'filename slug title author authorLink license licenseLink sourceLink url mimeType format width height';

function buildMediaFileSelect(variant) {
    if (variant && typeof variant === 'string' && /^[a-z]+$/.test(variant)) {
        return `data mimeType variants.${variant}`;
    }
    return 'data mimeType';
}

function serveMediaDocument(media, variant, res) {
    if (!media) return res.status(404).send('Not found');

    if (variant && typeof variant === 'string' && /^[a-z]+$/.test(variant) && media.variants?.get(variant)) {
        const v = media.variants.get(variant);
        return sendMediaResponse(res, v.data, v.mimeType);
    }

    if (!media.data) return res.status(404).send('Not found');
    return sendMediaResponse(res, media.data, media.mimeType);
}

const storage = multer.memoryStorage();

const MAX_FILE_SIZE = 20 * 1024 * 1024; // 20 MB

const upload = multer({ 
    storage,
    limits: { fileSize: MAX_FILE_SIZE }
});

const router = Router();

// Multer error handler — returns readable error for file size limit
router.use((err, req, res, next) => {
    if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
            error: `Die Datei ist zu groß. Maximale Dateigröße: ${MAX_FILE_SIZE / (1024 * 1024)} MB`
        });
    }
    next(err);
});

// GET /api/v1/media — Admin: List all media
router.get('/', auth, requirePermission('media', 'read'), async (req, res) => {
    try {
        const limit = parseInt(req.query.limit) || 100;
        const skip = parseInt(req.query.skip) || 0;
        const search = req.query.search;
        
        const filter = {};
        if (req.permissionScope === 'own') {
            filter.project = req.user.project;
        }
        if (search && typeof search === 'string') {
            const regex = new RegExp(escapeRegex(search), 'i');
            filter.$or = [
                { title: regex },
                { originalName: regex },
                { slug: regex }
            ];
        }

        let sortObj = { createdAt: -1 };
        if (req.query.sort && typeof req.query.sort === 'string' && !req.query.sort.startsWith('$')) {
            const dir = req.query.sortDir === 'desc' ? -1 : 1;
            sortObj = { [req.query.sort]: dir };
        }

        const media = await Media.find(filter).select('-data -variants').sort(sortObj).collation({ locale: 'de', numericOrdering: true }).skip(skip).limit(limit);
        const total = await Media.countDocuments(filter);
        res.json({ items: media, total });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/v1/media/:id — Admin: Get single media
router.get('/:id', auth, requirePermission('media', 'read'), async (req, res) => {
    try {
        const query = { _id: req.params.id };
        if (req.permissionScope === 'own') query.project = req.user.project;
        
        const media = await Media.findOne(query).select('-data -variants');
        if (!media) return res.status(404).json({ error: 'Medium nicht gefunden' });
        res.json(media);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/v1/media/by-slug/:slug/file — Public: Serve media file by slug
router.get('/by-slug/:slug/file', async (req, res) => {
    try {
        const variant = req.query.v;
        const media = await Media.findOne({ slug: req.params.slug }).select(buildMediaFileSelect(variant));
        return serveMediaDocument(media, variant, res);
    } catch {
        res.status(500).send('Server error');
    }
});

// GET /api/v1/media/by-slug/:slug/info — Public: Get media metadata by slug
router.get('/by-slug/:slug/info', async (req, res) => {
    try {
        const media = await Media.findOne({ slug: req.params.slug }).select(PUBLIC_MEDIA_INFO_FIELDS);
        if (!media) return res.status(404).json({ error: 'Medium nicht gefunden' });
        res.json(media);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/v1/media/:id/file — Public: Serve media file by ObjectId (referenced by media.url)
router.get('/:id/file', async (req, res) => {
    try {
        const variant = req.query.v;
        const media = await Media.findById(req.params.id).select(buildMediaFileSelect(variant));
        return serveMediaDocument(media, variant, res);
    } catch {
        res.status(500).send('Server error');
    }
});

// GET /api/v1/media/:id/info — Public: Get basic media metadata
router.get('/:id/info', async (req, res) => {
    try {
        const media = await Media.findById(req.params.id).select(PUBLIC_MEDIA_INFO_FIELDS);
        if (!media) return res.status(404).json({ error: 'Medium nicht gefunden' });
        res.json(media);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

function extractDimensionsAndFormat(buffer) {
    try {
        const dimensions = sizeOf(buffer);
        let width = dimensions.width;
        let height = dimensions.height;
        if (dimensions.orientation && [5, 6, 7, 8].includes(dimensions.orientation)) {
            [width, height] = [height, width];
        }

        let format = 'unknown';
        if (width && height) {
            const ratio = width / height;
            const commonRatios = [
                { name: '21:9', value: 21 / 9 },
                { name: '16:9', value: 16 / 9 },
                { name: '16:10', value: 16 / 10 },
                { name: '3:2', value: 3 / 2 },
                { name: '4:3', value: 4 / 3 },
                { name: '5:4', value: 5 / 4 },
                { name: '1:1', value: 1 },
                { name: '4:5', value: 4 / 5 },
                { name: '3:4', value: 3 / 4 },
                { name: '2:3', value: 2 / 3 },
                { name: '10:16', value: 10 / 16 },
                { name: '9:16', value: 9 / 16 }
            ];

            for (const cr of commonRatios) {
                if (Math.abs(ratio - cr.value) < 0.05) {
                    format = cr.name;
                    break;
                }
            }
            if (format === 'unknown') {
                if (width > height) format = 'landscape';
                else if (width < height) format = 'portrait';
                else format = 'square';
            }
        }
        return { width, height, format };
    } catch (e) {
        console.error('Failed to get image dimensions:', e);
        return { width: undefined, height: undefined, format: 'unknown' };
    }
}

// POST /api/v1/media — Admin: Upload new media or external URL
router.post('/', auth, requirePermission('media', 'create'), upload.single('file'), async (req, res) => {
    try {
        if (!req.file && !req.body.url) return res.status(400).json({ error: 'Keine Datei oder URL angegeben' });
        if (req.file && FORBIDDEN_UPLOAD_MIMES.has((req.file.mimetype || '').toLowerCase())) {
            return res.status(400).json({ error: 'Dieser Dateityp ist aus Sicherheitsgründen nicht erlaubt.' });
        }

        let width, height, format = 'unknown';
        if (req.file && req.file.mimetype.startsWith('image/')) {
            const extracted = extractDimensionsAndFormat(req.file.buffer);
            width = extracted.width;
            height = extracted.height;
            format = extracted.format;
        }

        const filename = req.file ? (Date.now() + '-' + Math.round(Math.random() * 1E9) + extname(req.file.originalname)) : 'external';

        // Generate unique slug from original filename
        let slug = '';
        if (req.file) {
            const baseName = req.file.originalname.replace(/\.[^.]+$/, '');
            slug = slugify(baseName);
            // Handle duplicates: append -2, -3, etc.
            let candidate = slug;
            let counter = 2;
            while (await Media.findOne({ slug: candidate })) {
                candidate = `${slug}-${counter++}`;
            }
            slug = candidate;
        }

        const media = new Media({
            filename: req.file ? filename : 'external',
            originalName: req.file ? req.file.originalname : (req.body.title || 'external'),
            slug: slug || undefined,
            mimeType: req.file ? req.file.mimetype : 'external/url',
            size: req.file ? req.file.size : 0,
            url: req.body.url || '', // Will be updated if req.file exists
            data: req.file ? req.file.buffer : undefined,
            width,
            height,
            format,
            title: req.body.title || '',
            author: req.body.author || '',
            authorLink: req.body.authorLink || '',
            license: req.body.license || '',
            licenseLink: req.body.licenseLink || '',
            sourceLink: req.body.sourceLink || '',
            project: req.permissionScope === 'own' ? req.user.project : (req.body.project || null)
        });

        if (req.file) {
            media.url = `/api/v1/media/${media._id}/file`;

            // Generate image variants (thumb, small, medium)
            if (req.file.mimetype.startsWith('image/')) {
                try {
                    media.variants = await generateVariants(req.file.buffer);
                } catch (e) {
                    console.error('Failed to generate image variants:', e.message);
                }
            }
        }

        await media.save();
        
        // Remove buffer before returning JSON
        const responseData = media.toObject();
        delete responseData.data;
        
        res.status(201).json(responseData);
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// PUT /api/v1/media/:id — Admin: Update media metadata (and optionally replace file)
router.put('/:id', auth, requirePermission('media', 'update'), upload.single('file'), async (req, res) => {
    try {
        // Prevent changing core file characteristics via PUT
        delete req.body.filename;
        delete req.body.slug;
        delete req.body.mimeType;
        delete req.body.size;
        delete req.body.originalName;
        delete req.body.width;
        delete req.body.height;
        delete req.body.format;
        
        const query = { _id: req.params.id };
        if (req.permissionScope === 'own') {
            query.project = req.user.project;
            req.body.project = req.user.project;
        }

        const media = await Media.findOne(query);
        if (!media) return res.status(404).json({ error: 'Medium nicht gefunden' });

        // Update metadata fields
        const metaFields = ['title', 'author', 'authorLink', 'license', 'licenseLink', 'sourceLink', 'project'];
        for (const field of metaFields) {
            if (req.body[field] !== undefined) media[field] = req.body[field];
        }

        // Replace file if a new one was uploaded
        if (req.file) {
            if (FORBIDDEN_UPLOAD_MIMES.has((req.file.mimetype || '').toLowerCase())) {
                return res.status(400).json({ error: 'Dieser Dateityp ist aus Sicherheitsgründen nicht erlaubt.' });
            }
            media.data = req.file.buffer;
            media.mimeType = req.file.mimetype;
            media.size = req.file.size;
            media.originalName = req.file.originalname;

            // Re-extract dimensions
            if (req.file.mimetype.startsWith('image/')) {
                const extracted = extractDimensionsAndFormat(req.file.buffer);
                if (extracted.width) media.width = extracted.width;
                if (extracted.height) media.height = extracted.height;
                if (extracted.format !== 'unknown') media.format = extracted.format;

                // Regenerate variants
                try {
                    media.variants = await generateVariants(req.file.buffer);
                } catch (e) {
                    console.error('Failed to generate image variants:', e.message);
                }
            }
        }

        await media.save();

        const responseData = media.toObject();
        delete responseData.data;
        delete responseData.variants;
        res.json(responseData);
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// DELETE /api/v1/media/:id — Admin: Delete media
router.delete('/:id', auth, requirePermission('media', 'delete'), async (req, res) => {
    try {
        const query = { _id: req.params.id };
        if (req.permissionScope === 'own') query.project = req.user.project;
        
        const media = await Media.findOne(query);
        if (!media) return res.status(404).json({ error: 'Medium nicht gefunden' });

        // Check for existing references before deleting
        if (media.slug && req.query.force !== 'true') {
            const refs = await findReferences('Media', media.slug);
            if (refs.count > 0) {
                return res.status(409).json({
                    error: `Wird noch von ${refs.count} Einträgen referenziert`,
                    references: refs.details,
                    message: 'Zum Löschen ?force=true anhängen'
                });
            }
        }

        await Media.findByIdAndDelete(req.params.id);
        res.json({ message: 'Medium gelöscht' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

export default router;
