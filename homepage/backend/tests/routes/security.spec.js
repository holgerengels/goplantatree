import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../../server.js';
import Post from '../../src/models/Post.js';
import Media from '../../src/models/Media.js';
import User from '../../src/models/User.js';
import PermissionProfile from '../../src/models/PermissionProfile.js';
import { renderTemplate } from '../../src/utils/mailTemplateEngine.js';

const JWT_SECRET = 'test-secret-for-security-suite-123456';

describe('Security Hardening Regression Suite', () => {
    beforeEach(async () => {
        process.env.JWT_SECRET = JWT_SECRET;
        process.env.SITE_URL = 'https://goplantatree.org';
    });

    describe('K-1: SSR Meta Tag Escaping & Canonical Host', () => {
        it('escapes HTML special characters in SEO meta tags and ignores untrusted Host headers', async () => {
            await Post.create({
                title: 'Baum "Eiche" & <Co>',
                slug: 'baum-eiche-co',
                type: 'pflanzung',
                excerpt: 'Kurztext mit "Anführungszeichen" und <Tag>',
                published: true
            });

            const res = await request(app)
                .get('/blog/baum-eiche-co')
                .set('Accept', 'text/html')
                .set('Host', 'untrusted.example.org');

            expect(res.statusCode).toBe(200);
            if (!res.text.includes('Frontend not built yet')) {
                expect(res.text).toContain('Baum &quot;Eiche&quot; &amp; &lt;Co&gt;');
                expect(res.text).not.toContain('<Co>');
                expect(res.text).not.toContain('untrusted.example.org');
                expect(res.text).toContain('https://goplantatree.org/blog/baum-eiche-co');
            }
            const headRes = await request(app)
                .head('/blog/baum-eiche-co')
                .set('Accept', 'text/html');
            expect(headRes.statusCode).toBe(200);
        });
    });

    describe('K-2: Guest Upload Raster Validation & Safe Media Serving', () => {
        it('rejects SVG uploads on public guest-edit submission', async () => {
            const svgBuffer = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>');

            const res = await request(app)
                .post('/api/v1/guest-edit/submit/posts')
                .field('author', 'Max Muster')
                .field('email', 'max@example.com')
                .field('title', 'Test mit SVG')
                .field('content', '<p>Text</p>')
                .attach('file', svgBuffer, { filename: 'icon.svg', contentType: 'image/svg+xml' });

            expect(res.statusCode).toBe(400);
            expect(res.body.error).toContain('kein SVG');
        });

        it('sets nosniff and sandbox CSP when serving non-raster media files', async () => {
            await Media.create({
                filename: 'diagram.svg',
                originalName: 'diagram.svg',
                slug: 'diagram-svg',
                mimeType: 'image/svg+xml',
                size: 64,
                url: '/api/v1/media/by-slug/diagram-svg/file',
                data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')
            });

            const res = await request(app).get('/api/v1/media/by-slug/diagram-svg/file');
            expect(res.statusCode).toBe(200);
            expect(res.headers['x-content-type-options']).toBe('nosniff');
            expect(res.headers['content-security-policy']).toContain('sandbox');
        });
    });

    describe('K-3: Sandboxed Expression Evaluator', () => {
        it('blocks access to constructor, prototype, __proto__, process, and arbitrary function calls', () => {
            expect(renderTemplate('{{data.constructor}}', { data: {} })).toBe('{{data.constructor}}');
            expect(renderTemplate('{{__proto__}}', {})).toBe('{{__proto__}}');
            expect(renderTemplate('{{process}}', { process: 'ignored' })).toBe('{{process}}');
            expect(renderTemplate('Prefix {{data.constructor}} Suffix', { data: {} })).toBe('Prefix  Suffix');
        });

        it('supports safe regex validation expressions used in order configs', () => {
            expect(renderTemplate('{{/^\\S+@\\S+\\.\\S+$/.test(email)}}', { email: 'ok@example.org' })).toBe(true);
            expect(renderTemplate('{{/^\\S+@\\S+\\.\\S+$/.test(email)}}', { email: 'invalid' })).toBe(false);
        });
    });

    describe('H-1 & H-3: Privilege Escalation & Secret Exposure Prevention', () => {
        it('prevents project-scoped user managers from escalating profiles or exposing apiKey in JSON', async () => {
            const adminProfile = await PermissionProfile.create({
                name: 'Global Admin',
                permissions: [{ resource: 'users', read: 'all', create: 'all', update: 'all', delete: 'all' }]
            });
            const targetUser = await User.create({
                username: 'projuser',
                email: 'proj@example.com',
                passwordHash: 'secret123',
                project: 'ulm',
                apiKey: 'secret-integration-key-123',
                profiles: []
            });

            // toJSON must hide raw apiKey and passwordHash
            const serialized = targetUser.toJSON();
            expect(serialized.passwordHash).toBeUndefined();
            expect(serialized.apiKey).toBeUndefined();
            expect(serialized.hasApiKey).toBe(true);

            // Project-scoped user attempts to assign Global Admin profile
            const ownToken = jwt.sign(
                { id: targetUser._id, username: 'projuser', project: 'ulm', permissions: { users: { update: 'own' } } },
                JWT_SECRET,
                { algorithm: 'HS256' }
            );

            const res = await request(app)
                .put(`/api/v1/users/${targetUser._id}`)
                .set('Authorization', `Bearer ${ownToken}`)
                .send({ displayName: 'Neuer Name', profiles: [adminProfile._id.toString()] });

            expect(res.statusCode).toBe(200);
            const reloaded = await User.findById(targetUser._id);
            expect(reloaded.displayName).toBe('Neuer Name');
            expect(reloaded.profiles.length).toBe(0);

            // Project-scoped user attempts to create a profile or user (requireAllActions)
            const ownCreateToken = jwt.sign(
                {
                    id: targetUser._id,
                    username: 'projuser',
                    project: 'ulm',
                    permissions: {
                        profiles: { create: 'own', update: 'own', delete: 'own' },
                        users: { create: 'own' }
                    }
                },
                JWT_SECRET,
                { algorithm: 'HS256' }
            );

            const profileCreateRes = await request(app)
                .post('/api/v1/profiles')
                .set('Authorization', `Bearer ${ownCreateToken}`)
                .send({ name: 'Escalated Profile', permissions: [] });
            expect(profileCreateRes.statusCode).toBe(403);

            const userCreateRes = await request(app)
                .post('/api/v1/users')
                .set('Authorization', `Bearer ${ownCreateToken}`)
                .send({ username: 'newadmin', email: 'new@example.com', passwordHash: 'secret123' });
            expect(userCreateRes.statusCode).toBe(403);
        });
    });

    describe('H-4, M-1 & M-2: NoSQL Sanitization, Config Traversal & Helmet Headers', () => {
        it('rejects non-string login payloads and sets Helmet security headers', async () => {
            const res = await request(app)
                .post('/api/v1/auth/login')
                .send({ username: { $ne: null }, password: { $ne: null } });

            expect(res.statusCode).toBe(400);
            expect(res.headers['x-content-type-options']).toBe('nosniff');
            expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
            expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
            expect(res.headers['content-security-policy']).toContain("script-src 'self'");
            expect(res.headers['content-security-policy']).toContain("connect-src 'self' data: blob:");
            expect(res.headers['content-security-policy']).toContain("object-src 'none'");
            expect(res.headers['content-security-policy']).toContain("frame-ancestors 'self'");
        });

        it('blocks path traversal and unauthenticated access to internal configs', async () => {
            const traversalRes = await request(app).get('/api/v1/config/..%2fbackend%2fpackage');
            expect(traversalRes.statusCode).toBe(400);

            const internalRes = await request(app).get('/api/v1/config/mail');
            expect(internalRes.statusCode).toBe(401);

            const listRes = await request(app).get('/api/v1/config');
            expect(listRes.statusCode).toBe(200);
            expect(listRes.body).not.toContain('mail');
            expect(listRes.body).not.toContain('user');
        });
    });

    describe('H-3 & M-4: HttpOnly Cookie Auth, CSRF Guard, Password Revocation & Strict Schemas', () => {
        it('authenticates via HttpOnly cookie, enforces X-Requested-With on mutations, and invalidates on password change', async () => {
            const profile = await PermissionProfile.create({
                name: 'Tree Manager',
                permissions: [{ resource: 'trees', read: 'all', create: 'all', update: 'all', delete: 'all' }]
            });
            const admin = await User.create({
                username: 'cookieadmin',
                email: 'cookie@example.com',
                passwordHash: 'initialPass123',
                profiles: [profile._id]
            });

            const loginRes = await request(app)
                .post('/api/v1/auth/login')
                .send({ username: 'cookieadmin', password: 'initialPass123' });
            expect(loginRes.statusCode).toBe(200);

            const rawCookie = loginRes.headers['set-cookie']?.[0];
            expect(rawCookie).toContain('gpat_token=');
            expect(rawCookie).toContain('HttpOnly');
            expect(rawCookie).toContain('SameSite=Lax');
            expect(rawCookie).toContain('Path=/api');
            const cookiePair = rawCookie.split(';')[0];

            // GET /me succeeds with cookie alone
            const meRes = await request(app)
                .get('/api/v1/auth/me')
                .set('Cookie', cookiePair);
            expect(meRes.statusCode).toBe(200);
            expect(meRes.body.username).toBe('cookieadmin');
            expect(meRes.body.permissions.trees.create).toBe('all');

            // State-changing POST with cookie WITHOUT X-Requested-With must be rejected (CSRF protection)
            const csrfBlockedRes = await request(app)
                .post('/api/v1/trees')
                .set('Cookie', cookiePair)
                .send({ name: 'CSRF Eiche', slug: 'csrf-eiche' });
            expect(csrfBlockedRes.statusCode).toBe(403);

            // State-changing POST with cookie AND X-Requested-With succeeds
            const allowedRes = await request(app)
                .post('/api/v1/trees')
                .set('Cookie', cookiePair)
                .set('X-Requested-With', 'XMLHttpRequest')
                .send({ name: 'Sichere Eiche', slug: 'sichere-eiche' });
            expect(allowedRes.statusCode).toBe(201);

            // Changing password invalidates existing session on /me
            await new Promise(r => setTimeout(r, 1100));
            admin.passwordHash = 'newPass456';
            await admin.save();

            const expiredMeRes = await request(app)
                .get('/api/v1/auth/me')
                .set('Cookie', cookiePair);
            expect(expiredMeRes.statusCode).toBe(401);

            // Logout clears cookie
            const logoutRes = await request(app).post('/api/v1/auth/logout');
            expect(logoutRes.statusCode).toBe(200);
            expect(logoutRes.headers['set-cookie']?.[0]).toContain('gpat_token=;');
        });

        it('strips undeclared arbitrary fields on strict Mongoose schemas', async () => {
            const post = await Post.create({
                title: 'Striktes Schema',
                slug: 'striktes-schema',
                unexpectedInjectedField: 'should-not-persist'
            });
            const raw = await Post.collection.findOne({ _id: post._id });
            expect(raw.unexpectedInjectedField).toBeUndefined();
        });
    });
});
