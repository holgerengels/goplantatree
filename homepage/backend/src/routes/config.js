import { Router } from 'express';
import { readdirSync, readFileSync } from 'fs';
import { join, resolve, sep } from 'path';
import { CONFIG_DIR } from '../utils/configLoader.js';
import { optionalAuth } from '../middleware/auth.js';

const router = Router();

// Internal configs that must not be readable without authentication
const INTERNAL_CONFIGS = new Set(['mail', 'user', 'profile', 'mailTemplate', 'changelog']);
const SAFE_CONFIG_NAME = /^[a-zA-Z0-9_-]+$/;

// In-memory cache for parsed JSON configurations (only active in production)
const configCache = new Map();
let entitiesCache = null;
let configListCache = null;

const isProd = process.env.NODE_ENV === 'production';

export const clearConfigCache = () => {
    configCache.clear();
    entitiesCache = null;
    configListCache = null;
};

// GET /api/v1/config — List available config names (internal ones hidden unless authenticated)
router.get('/', optionalAuth, (req, res) => {
    try {
        let files = isProd && configListCache ? configListCache : null;
        if (!files) {
            files = readdirSync(CONFIG_DIR)
                .filter(f => f.endsWith('.json'))
                .map(f => f.replace('.json', ''));
            if (isProd) configListCache = files;
        }
        const visible = req.user ? files : files.filter(name => !INTERNAL_CONFIGS.has(name));
        res.json(visible);
    } catch {
        res.status(500).json({ error: 'Interner Serverfehler' });
    }
});

// GET /api/v1/config/entities — List all entity configs (with slug, label, icon, adminOnly)
router.get('/entities', (req, res) => {
    try {
        if (isProd && entitiesCache) {
            return res.json(entitiesCache);
        }
        const files = readdirSync(CONFIG_DIR).filter(f => f.endsWith('.json'));
        const entities = [];

        for (const file of files) {
            const content = JSON.parse(readFileSync(join(CONFIG_DIR, file), 'utf-8'));
            if (content.entity && content.slug) {
                entities.push({
                    entity: content.entity,
                    slug: content.slug,
                    label: content.label,
                    icon: content.icon || '📄',
                    adminOnly: content.adminOnly || false,
                    configName: file.replace('.json', ''),
                    menuOrder: content.menuOrder !== undefined ? content.menuOrder : 999,
                    resource: content.resource || null
                });
            }
        }

        entities.sort((a, b) => a.menuOrder - b.menuOrder);
        if (isProd) entitiesCache = entities;

        res.json(entities);
    } catch {
        res.status(500).json({ error: 'Interner Serverfehler' });
    }
});

// GET /api/v1/config/:name — Get specific config by name
router.get('/:name', optionalAuth, (req, res) => {
    try {
        const name = req.params.name;
        if (!name || !SAFE_CONFIG_NAME.test(name)) {
            return res.status(400).json({ error: 'Ungültiger Konfigurationsname' });
        }
        if (INTERNAL_CONFIGS.has(name) && !req.user) {
            return res.status(401).json({ error: 'Nicht authentifiziert' });
        }

        if (isProd && configCache.has(name)) {
            return res.json(configCache.get(name));
        }

        const resolvedRoot = resolve(CONFIG_DIR);
        const filePath = resolve(resolvedRoot, `${name}.json`);
        if (!filePath.startsWith(resolvedRoot + sep)) {
            return res.status(400).json({ error: 'Ungültiger Konfigurationsname' });
        }

        const content = readFileSync(filePath, 'utf-8');
        const parsed = JSON.parse(content);
        if (isProd) configCache.set(name, parsed);
        res.json(parsed);
    } catch (err) {
        if (err.code === 'ENOENT') {
            return res.status(404).json({ error: 'Konfiguration nicht gefunden' });
        }
        res.status(500).json({ error: 'Interner Serverfehler' });
    }
});

export default router;
