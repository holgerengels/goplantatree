import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import dotenv from 'dotenv';
import connectDB from './src/config/db.js';
import { logger, errorHandler } from './src/middleware/logger.js';
import { sanitizeMongoInput } from './src/utils/sanitize.js';

// Routes
import authRoutes from './src/routes/auth.js';
import projectRoutes from './src/routes/projects.js';
import treeRoutes from './src/routes/trees.js';
import offeringRoutes from './src/routes/offerings.js';
import addonRoutes from './src/routes/addons.js';
import postRoutes from './src/routes/posts.js';
import pageRoutes from './src/routes/pages.js';
import orderRoutes from './src/routes/orders.js';
import profileRoutes from './src/routes/profiles.js';
import userRoutes from './src/routes/users.js';
import subscriberRoutes from './src/routes/subscribers.js';
import configRoutes from './src/routes/config.js';
import mediaRoutes from './src/routes/media.js';
import mailRoutes from './src/routes/mail.js';
import mailTemplateRoutes from './src/routes/mailTemplates.js';
import changelogRoutes from './src/routes/changelog.js';
import guestEditRoutes from './src/routes/guestEdit.js';
import sitemapRoutes from './src/routes/sitemap.js';
import frontendRoutes from './src/routes/frontend.js';

dotenv.config();

if (process.env.NODE_ENV !== 'test') {
    if (!process.env.JWT_SECRET) {
        console.error('FATAL: JWT_SECRET environment variable is required.');
        process.exit(1);
    }
    if (!process.env.MONGODB_URI) {
        console.error('FATAL: MONGODB_URI environment variable is required.');
        process.exit(1);
    }
    if (process.env.JWT_SECRET.length < 32) {
        console.warn('[Security] WARNING: JWT_SECRET should be at least 32 characters long.');
    }
}

const app = express();
const PORT = process.env.PORT || 3001;

// Trust first proxy (nginx in same container)
app.set('trust proxy', 1);

// Security Headers (CSP, X-Content-Type-Options, X-Frame-Options, Referrer-Policy, HSTS, etc.)
app.use(helmet({
    contentSecurityPolicy: {
        useDefaults: false,
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'"],
            workerSrc: ["'self'", 'blob:'],
            styleSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
            mediaSrc: ["'self'", 'blob:', 'https:'],
            fontSrc: ["'self'", 'data:'],
            connectSrc: ["'self'", 'data:', 'blob:'],
            objectSrc: ["'none'"],
            baseUri: ["'self'"],
            frameAncestors: ["'self'"],
            formAction: ["'self'"]
        }
    },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
}));

// Restrict CORS to configured site origin (+ localhost in non-production)
const configuredSiteUrl = (process.env.SITE_URL || 'https://goplantatree.org').replace(/\/$/, '');
const allowedOrigins = new Set([
    configuredSiteUrl,
    configuredSiteUrl.replace('://', '://www.')
]);
app.use(cors({
    origin: (origin, callback) => {
        if (!origin || allowedOrigins.has(origin)) return callback(null, true);
        if (process.env.NODE_ENV !== 'production' && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
            return callback(null, true);
        }
        return callback(null, false);
    }
}));

app.use(express.json({ limit: '10mb' }));

app.use((req, _res, next) => {
    sanitizeMongoInput(req.body);
    sanitizeMongoInput(req.query);
    sanitizeMongoInput(req.params);
    next();
});

app.use(logger);

// Rate limiting for authentication and public endpoints (disabled in test unless explicitly enabled)
const createLimiter = (max, error) => rateLimit({
    windowMs: 15 * 60 * 1000,
    max,
    message: { error },
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => process.env.NODE_ENV === 'test' && process.env.FORCE_RATE_LIMIT_TEST !== 'true'
});

const subscriberTokenLimiter = createLimiter(30, 'Zu viele Anfragen. Bitte versuche es später erneut.');

app.post('/api/v1/auth/login', createLimiter(10, 'Zu viele Anmeldeversuche. Bitte versuche es in 15 Minuten erneut.'));
app.post('/api/v1/subscribers', createLimiter(5, 'Zu viele Anmeldeversuche. Bitte versuche es später erneut.'));
app.use('/api/v1/subscribers/confirm/:token', subscriberTokenLimiter);
app.use('/api/v1/subscribers/unsubscribe/:token', subscriberTokenLimiter);
app.use('/api/v1/subscribers/resubscribe/:token', subscriberTokenLimiter);
app.post('/api/v1/orders', createLimiter(10, 'Zu viele Bestellungen. Bitte versuche es später erneut.'));
app.post('/api/v1/guest-edit/submit/:resource', createLimiter(5, 'Zu viele Einreichungen. Bitte versuche es später erneut.'));
app.use('/api/v1/guest-edit/:token', createLimiter(30, 'Zu viele Anfragen. Bitte versuche es später erneut.'));

// API Routes
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/projects', projectRoutes);
app.use('/api/v1/trees', treeRoutes);
app.use('/api/v1/offerings', offeringRoutes);
app.use('/api/v1/addons', addonRoutes);
app.use('/api/v1/posts', postRoutes);
app.use('/api/v1/pages', pageRoutes);
app.use('/api/v1/orders', orderRoutes);
app.use('/api/v1/profiles', profileRoutes);
app.use('/api/v1/users', userRoutes);
app.use('/api/v1/subscribers', subscriberRoutes);
app.use('/api/v1/config', configRoutes);
app.use('/api/v1/media', mediaRoutes);
app.use('/api/v1/mail', mailRoutes);
app.use('/api/v1/mail-templates', mailTemplateRoutes);
app.use('/api/v1/changelog', changelogRoutes);
app.use('/api/v1/guest-edit', guestEditRoutes);
app.use('/api/v1', sitemapRoutes);

// Health check
app.get('/api/v1/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Return JSON 404 for unknown API routes instead of falling through to SPA HTML
app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API-Endpunkt nicht gefunden' });
});

// Catch-all Frontend (SPA) route for SEO rendering
app.use('/', frontendRoutes);

// Error Handling Middleware
app.use(errorHandler);

// Connect to DB and start server if not in test mode
if (process.env.NODE_ENV !== 'test') {
    connectDB().then(() => {
        app.listen(PORT, () => {
            console.log(`GoPlantATree API running on port ${PORT}`);
        });
    });
}

export default app;
