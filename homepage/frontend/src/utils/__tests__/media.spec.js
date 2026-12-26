import { describe, it, expect } from 'vitest';
import { buildCaption, mediaUrl } from '../media.js';

describe('media utils (XSS & URL safety)', () => {
    it('escapes HTML special characters in title, author, and license', () => {
        const html = buildCaption({
            title: 'Baum <img src=x>',
            author: 'Max & "Moritz"',
            license: 'CC <BY>'
        });

        expect(html).toContain('Baum &lt;img src=x&gt;');
        expect(html).toContain('Max &amp; &quot;Moritz&quot;');
        expect(html).toContain('CC &lt;BY&gt;');
        expect(html).not.toContain('<img');
    });

    it('only renders anchor links for http/https URLs', () => {
        const unsafe = buildCaption({
            author: 'Max',
            authorLink: 'javascript:void(0)',
            sourceLink: 'data:text/html,test',
            license: 'CC0',
            licenseLink: 'https://creativecommons.org/publicdomain/zero/1.0/'
        });

        expect(unsafe).not.toContain('javascript:');
        expect(unsafe).not.toContain('data:');
        expect(unsafe).not.toContain('Quelle');
        expect(unsafe).toContain('href="https://creativecommons.org/publicdomain/zero/1.0/"');
    });

    it('encodes slugs in mediaUrl', () => {
        expect(mediaUrl('mein-baum', 'small')).toBe('/api/v1/media/by-slug/mein-baum/file?v=small');
    });
});
