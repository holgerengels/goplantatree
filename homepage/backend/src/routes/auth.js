import { Router } from 'express';
import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import { AUTH_COOKIE_NAME, extractRequestToken, verifyJwt, mergeProfilePermissions } from '../middleware/auth.js';

const router = Router();
const COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const getCookieOptions = () => ({
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api'
});

// POST /api/v1/auth/login
router.post('/login', async (req, res) => {
    try {
        const { username, password } = req.body || {};
        if (!username || !password || typeof username !== 'string' || typeof password !== 'string') {
            return res.status(400).json({ error: 'Username und Passwort erforderlich' });
        }

        const user = await User.findOne({ username }).populate('profiles');
        if (!user || !(await user.comparePassword(password))) {
            return res.status(401).json({ error: 'Ungültige Anmeldedaten' });
        }

        const permissions = mergeProfilePermissions(user.profiles);
        const token = jwt.sign(
            { id: user._id, username: user.username, project: user.project, permissions },
            process.env.JWT_SECRET,
            { algorithm: 'HS256', expiresIn: '7d' }
        );

        res.cookie(AUTH_COOKIE_NAME, token, { ...getCookieOptions(), maxAge: COOKIE_MAX_AGE_MS });
        res.json({ token, user: user.toJSON(), permissions });
    } catch (err) {
        console.error('[Auth] Login error:', err.message);
        res.status(500).json({ error: 'Interner Serverfehler' });
    }
});

// POST /api/v1/auth/logout
router.post('/logout', (_req, res) => {
    res.clearCookie(AUTH_COOKIE_NAME, getCookieOptions());
    res.json({ message: 'Abgemeldet' });
});

// GET /api/v1/auth/me
router.get('/me', async (req, res) => {
    const extracted = extractRequestToken(req);
    if (!extracted) return res.status(401).json({ error: 'Nicht authentifiziert' });

    try {
        const decoded = verifyJwt(extracted.token);
        const user = await User.findById(decoded.id).populate('profiles');
        if (!user) {
            res.clearCookie(AUTH_COOKIE_NAME, getCookieOptions());
            return res.status(404).json({ error: 'Benutzer nicht gefunden' });
        }
        if (user.passwordChangedAt && decoded.iat && Math.floor(user.passwordChangedAt.getTime() / 1000) > decoded.iat) {
            res.clearCookie(AUTH_COOKIE_NAME, getCookieOptions());
            return res.status(401).json({ error: 'Sitzung nach Passwortänderung abgelaufen' });
        }
        res.json({ ...user.toJSON(), permissions: mergeProfilePermissions(user.profiles) });
    } catch {
        res.clearCookie(AUTH_COOKIE_NAME, getCookieOptions());
        res.status(401).json({ error: 'Ungültiger Token' });
    }
});

export default router;
