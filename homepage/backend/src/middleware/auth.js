import jwt from 'jsonwebtoken';
import User from '../models/User.js';

/**
 * Merge permissions from multiple profiles into a single permissions object.
 * Higher permission levels win (none < own < all).
 * @param {Array} profiles - Array of populated PermissionProfile documents
 * @returns {Object} Merged permissions keyed by resource
 */
const permissionLevels = { none: 0, own: 1, all: 2 };
const permissionLevelNames = ['none', 'own', 'all'];

function mergeProfilePermissions(profiles) {
    const permissions = {};
    if (!profiles || !Array.isArray(profiles)) return permissions;

    const mergePermission = (val1, val2) => {
        const level1 = permissionLevels[val1] || 0;
        const level2 = permissionLevels[val2] || 0;
        return permissionLevelNames[Math.max(level1, level2)];
    };

    profiles.forEach(profile => {
        if (profile && profile.permissions) {
            profile.permissions.forEach(p => {
                if (!permissions[p.resource]) {
                    permissions[p.resource] = {
                        read: p.read || 'none',
                        create: p.create || 'none',
                        update: p.update || 'none',
                        delete: p.delete || 'none'
                    };
                } else {
                    permissions[p.resource].read = mergePermission(permissions[p.resource].read, p.read);
                    permissions[p.resource].create = mergePermission(permissions[p.resource].create, p.create);
                    permissions[p.resource].update = mergePermission(permissions[p.resource].update, p.update);
                    permissions[p.resource].delete = mergePermission(permissions[p.resource].delete, p.delete);
                }
            });
        }
    });

    return permissions;
}

export const AUTH_COOKIE_NAME = 'gpat_token';
const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function extractCookieToken(req) {
    const match = req?.headers?.cookie?.match(/(?:^|;\s*)gpat_token=([^;]+)/);
    if (!match) return null;
    try { return decodeURIComponent(match[1].trim()); } catch { return null; }
}

export function extractRequestToken(req) {
    const header = req?.headers?.authorization;
    if (header && header.startsWith('Bearer ')) {
        return { token: header.slice(7).trim(), source: 'bearer' };
    }
    const cookieToken = extractCookieToken(req);
    if (cookieToken) {
        return { token: cookieToken, source: 'cookie' };
    }
    return null;
}

export const verifyJwt = (token) => jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });

/**
 * Authentication middleware supporting Bearer JWT, HttpOnly cookie (+ CSRF header), or x-api-key.
 */
const auth = async (req, res, next) => {
    const extracted = extractRequestToken(req);
    if (extracted) {
        if (extracted.source === 'cookie' && STATE_CHANGING_METHODS.has(req.method) && req.headers['x-requested-with'] !== 'XMLHttpRequest') {
            return res.status(403).json({ error: 'Ungültige Anfrage (CSRF-Schutz)' });
        }
        try {
            req.user = verifyJwt(extracted.token);
            return next();
        } catch {
            return res.status(401).json({ error: 'Ungültiger Token' });
        }
    }

    // Fallback: x-api-key header
    const apiKey = req.headers['x-api-key'];
    if (apiKey) {
        if (typeof apiKey !== 'string' || !apiKey.trim()) {
            return res.status(401).json({ error: 'Ungültiger API-Key' });
        }
        try {
            const user = await User.findOne({ apiKey }).populate('profiles');
            if (!user) {
                return res.status(401).json({ error: 'Ungültiger API-Key' });
            }

            const permissions = mergeProfilePermissions(user.profiles);
            req.user = {
                id: user._id,
                username: user.username,
                project: user.project,
                permissions
            };
            return next();
        } catch (err) {
            return res.status(500).json({ error: 'Authentifizierungsfehler' });
        }
    }

    return res.status(401).json({ error: 'Nicht authentifiziert' });
};

/**
 * Permission-based authorization middleware.
 * Usage: auth, requirePermission('orders', 'read')
 *        auth, requirePermission('profiles', 'update', { requireAll: true })
 */
const requirePermission = (resource, action, { requireAll = false } = {}) => {
    return (req, res, next) => {
        if (!req.user || !req.user.permissions) {
            return res.status(403).json({ error: 'Keine Berechtigung (Kein Profil)' });
        }
        
        const resPerms = req.user.permissions[resource];
        if (!resPerms) {
            return res.status(403).json({ error: `Keine Berechtigung für ${resource}` });
        }
        
        const scope = resPerms[action];
        if (!scope || scope === 'none' || (requireAll && scope !== 'all')) {
            return res.status(403).json({ error: `Aktion ${action} auf ${resource} verweigert` });
        }
        
        req.permissionScope = scope; // 'own' or 'all'
        next();
    };
};

/**
 * Optional auth — attaches user if token present, but doesn't block.
 */
const optionalAuth = (req, _res, next) => {
    const extracted = extractRequestToken(req);
    if (extracted) {
        try { req.user = verifyJwt(extracted.token); } catch { /* ignore invalid token */ }
    }
    next();
};

export { auth, requirePermission, optionalAuth, mergeProfilePermissions };

