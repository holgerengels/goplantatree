/**
 * Shared backend sanitization and escaping utilities.
 * Encapsulated within backend/src/utils to avoid cross-package coupling with frontend.
 */

export function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function escapeXml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

export function escapeRegex(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Recursively strip MongoDB $-operators and prototype-pollution keys from request objects.
 */
export function sanitizeMongoInput(obj) {
    if (!obj || typeof obj !== 'object') return obj;
    if (Buffer.isBuffer(obj) || obj instanceof Date) return obj;
    if (Array.isArray(obj)) {
        for (let i = 0; i < obj.length; i++) sanitizeMongoInput(obj[i]);
        return obj;
    }
    for (const key of Object.keys(obj)) {
        if (key.startsWith('$') || key === '__proto__' || key === 'constructor' || key === 'prototype') {
            delete obj[key];
        } else {
            sanitizeMongoInput(obj[key]);
        }
    }
    return obj;
}

/**
 * Neutralize spreadsheet formula triggers (=, +, -, @, Tab, CR) while keeping pure numbers intact.
 */
export function sanitizeSpreadsheetCell(val) {
    if (typeof val !== 'string' || val.length === 0) return val;
    if (/^[=+\-@\t\r]/.test(val) && !/^[+-]?[\d\s()/.,-]+$/.test(val)) {
        return "'" + val;
    }
    return val;
}
