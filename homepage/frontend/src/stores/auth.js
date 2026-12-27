import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { api } from '../services/api.js';

const SESSION_HINT_KEY = 'gpat_session';

const hasSessionHint = () => {
    try {
        localStorage.removeItem('token'); // purge legacy plaintext JWT if present
        return localStorage.getItem(SESSION_HINT_KEY) === '1';
    } catch { return false; }
};

const setSessionHint = (active) => {
    try {
        localStorage.removeItem('token');
        if (active) localStorage.setItem(SESSION_HINT_KEY, '1');
        else localStorage.removeItem(SESSION_HINT_KEY);
    } catch { /* ignore */ }
};

export const useAuthStore = defineStore('auth', () => {
    const user = ref(null);
    const permissions = ref({});
    const initialized = ref(false);
    let sessionPromise = null;

    const isAuthenticated = computed(() => !!user.value);

    const hasPermission = (resource, action) => {
        const scope = permissions.value?.[resource]?.[action];
        return !!scope && scope !== 'none';
    };

    const hasItemPermission = (resource, action, item) => {
        const scope = permissions.value?.[resource]?.[action];
        if (!scope || scope === 'none') return false;
        if (scope === 'all') return true;
        if (scope === 'own') {
            const userProject = user.value?.project;
            if (!userProject) return false;
            return resource === 'projects' ? item?.slug === userProject : item?.project === userProject;
        }
        return false;
    };

    const applySession = (userData, perms) => {
        if (userData) {
            const resolvedPerms = perms || userData.permissions || {};
            permissions.value = resolvedPerms;
            user.value = { ...userData, permissions: resolvedPerms };
            setSessionHint(true);
        } else {
            permissions.value = {};
            user.value = null;
            setSessionHint(false);
        }
        initialized.value = true;
    };

    const login = async (username, password) => {
        const data = await api.post('/auth/login', { username, password });
        applySession(data.user, data.permissions);
        return data;
    };

    const fetchMe = async () => {
        try {
            const userData = await api.get('/auth/me');
            applySession(userData, userData.permissions);
        } catch {
            applySession(null, null);
        }
    };

    const ensureSession = async (force = false) => {
        if (initialized.value && !force) return isAuthenticated.value;
        if (!force && !hasSessionHint()) {
            initialized.value = true;
            return false;
        }
        if (!sessionPromise) {
            sessionPromise = fetchMe().finally(() => { sessionPromise = null; });
        }
        await sessionPromise;
        return isAuthenticated.value;
    };

    const logout = async () => {
        applySession(null, null);
        await api.post('/auth/logout').catch(() => {});
    };

    if (hasSessionHint()) ensureSession();

    return { user, isAuthenticated, permissions, hasPermission, hasItemPermission, login, logout, fetchMe, ensureSession };
});
