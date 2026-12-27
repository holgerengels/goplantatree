import { createCrudRouter } from '../utils/crudFactory.js';
import User from '../models/User.js';
import { auth, requirePermission } from '../middleware/auth.js';

const ALLOWED_USER_FIELDS = ['username', 'displayName', 'email', 'passwordHash', 'profiles', 'project', 'apiKey'];

const router = createCrudRouter(User, 'users', {
    disableRoutes: ['update'],
    requireAllActions: ['create'],
    sort: { username: 1 },
    preCreate: async (data) => {
        for (const key of Object.keys(data)) {
            if (!ALLOWED_USER_FIELDS.includes(key)) delete data[key];
        }
        if (!data.apiKey) delete data.apiKey;
    }
});

// PUT /api/v1/users/:id — Admin: update user
router.put('/:id', auth, requirePermission('users', 'update'), async (req, res, next) => {
    try {
        const query = { _id: req.params.id };
        if (req.permissionScope === 'own') {
            query.project = req.user.project;
        }

        const fetchedUser = await User.findOne(query);
        if (!fetchedUser) return res.status(404).json({ error: 'Benutzer nicht gefunden' });

        for (const field of ALLOWED_USER_FIELDS) {
            if (req.body[field] === undefined) continue;
            if (field === 'passwordHash' && !req.body.passwordHash) continue;
            if (field === 'apiKey' && !req.body.apiKey) continue;
            // Prevent privilege escalation: project-scoped users cannot change profiles, project, or apiKey
            if (req.permissionScope === 'own' && ['profiles', 'project', 'apiKey'].includes(field)) {
                continue;
            }
            fetchedUser[field] = req.body[field];
        }

        if (req.permissionScope === 'own') {
            fetchedUser.project = req.user.project;
        }

        await fetchedUser.save();
        res.json(fetchedUser);
    } catch (err) {
        err.status = err.status || 400;
        next(err);
    }
});

export default router;
