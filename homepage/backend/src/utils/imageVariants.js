import sharp from 'sharp';
import Media from '../models/Media.js';
import { slugify } from './slugify.js';

export const VARIANT_SIZES = {
    thumb:  200,
    small:  480,
    medium: 960
};

const COMMON_RATIOS = [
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

/**
 * Extract EXIF-aware image dimensions, detected format, and aspect-ratio label via Sharp.
 */
export async function extractImageMetadata(buffer, { failOnError = false } = {}) {
    const meta = await sharp(buffer, { failOnError }).metadata();
    let { width, height } = meta;
    if (meta.orientation && [5, 6, 7, 8].includes(meta.orientation)) {
        [width, height] = [height, width];
    }

    let aspectFormat = 'unknown';
    if (width && height) {
        const ratio = width / height;
        const match = COMMON_RATIOS.find(cr => Math.abs(ratio - cr.value) < 0.05);
        if (match) {
            aspectFormat = match.name;
        } else if (width > height) {
            aspectFormat = 'landscape';
        } else if (width < height) {
            aspectFormat = 'portrait';
        } else {
            aspectFormat = 'square';
        }
    }

    return { width, height, format: aspectFormat, codec: meta.format };
}

/**
 * Generate a unique Media slug from an original filename or fallback base name.
 */
export async function generateUniqueMediaSlug(originalName, fallback = 'media') {
    const baseName = (originalName || fallback).replace(/\.[^.]+$/, '');
    const baseSlug = slugify(baseName) || fallback;
    let candidate = baseSlug;
    let counter = 2;
    while (await Media.findOne({ slug: candidate })) {
        candidate = `${baseSlug}-${counter++}`;
    }
    return candidate;
}

/**
 * Generate WebP image variants (thumb, small, medium) without upscaling.
 */
export async function generateVariants(buffer) {
    const { width: effectiveWidth } = await extractImageMetadata(buffer);
    if (!effectiveWidth) return {};

    const variants = {};
    for (const [name, maxWidth] of Object.entries(VARIANT_SIZES)) {
        if (effectiveWidth <= maxWidth) continue;

        const result = await sharp(buffer, { failOnError: false })
            .rotate()
            .resize(maxWidth, null, { withoutEnlargement: true })
            .webp({ quality: 80 })
            .toBuffer({ resolveWithObject: true });

        variants[name] = {
            data: result.data,
            width: result.info.width,
            height: result.info.height,
            size: result.info.size,
            mimeType: 'image/webp'
        };
    }

    return variants;
}
