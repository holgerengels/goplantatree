import { Router } from 'express';
import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import { mergeProfilePermissions } from '../middleware/auth.js';

const router = Router();

// POST /api/v1/auth/login
router.post('/login', async (req, res) => {
    try {
        const { username, password } = req.body || {};
        if (!username || !password || typeof username !== 'string' || typeof password !== 'string') {
            return res.status(400).json({ error: 'Username und Passwort erforderlich' });
        }

        const user = await User.findOne({ username }).populate('profiles');
        if (!user) {
            return res.status(401).json({ error: 'Ungültige Anmeldedaten' });
        }

        const valid = await user.comparePassword(password);
        if (!valid) {
            return res.status(401).json({ error: 'Ungültige Anmeldedaten' });
        }

        const permissions = mergeProfilePermissions(user.profiles);

        const token = jwt.sign(
            { id: user._id, username: user.username, project: user.project, permissions },
            process.env.JWT_SECRET,
            { algorithm: 'HS256', expiresIn: '7d' }
        );

        res.json({ token, user: user.toJSON(), permissions });
    } catch (err) {
        console.error('[Auth] Login error:', err.message);
        res.status(500).json({ error: 'Interner Serverfehler' });
    }
});

// GET /api/v1/auth/me
router.get('/me', async (req, res) => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
        return res.status(401).json({ error: 'Nicht authentifiziert' });
    }
    try {
        const decoded = jwt.verify(header.split(' ')[1], process.env.JWT_SECRET, { algorithms: ['HS256'] });
        const user = await User.findById(decoded.id);
        if (!user) return res.status(404).json({ error: 'Benutzer nicht gefunden' });
        res.json(user.toJSON());
    } catch {
        res.status(401).json({ error: 'Ungültiger Token' });
    }
});

export default router;
