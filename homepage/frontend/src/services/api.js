const BASE_URL = '/api/v1';
const stripBase = (url) => (url.startsWith(BASE_URL) ? url.slice(BASE_URL.length) : url);

async function request(endpoint, { method = 'GET', body, isFormData = false, asBlob = false } = {}, errorMsg = 'Anfrage fehlgeschlagen') {
    const headers = { 'X-Requested-With': 'XMLHttpRequest' };
    let payload = body;
    if (body !== undefined && !isFormData) {
        headers['Content-Type'] = 'application/json';
        payload = JSON.stringify(body);
    }

    const res = await fetch(`${BASE_URL}${stripBase(endpoint)}`, {
        method,
        credentials: 'same-origin',
        headers,
        body: payload
    });

    if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        const err = new Error(data.error || errorMsg);
        err.status = res.status;
        if (data.suggestion) err.suggestion = data.suggestion;
        throw err;
    }

    return asBlob ? res.blob() : res.json();
}

export const api = {
    get: (endpoint) => request(endpoint, {}, 'Fehler beim Laden'),
    download: (endpoint) => request(endpoint, { asBlob: true }, 'Fehler beim Herunterladen'),
    post: (endpoint, body) => request(endpoint, { method: 'POST', body }, 'Fehler beim Speichern'),
    put: (endpoint, body) => request(endpoint, { method: 'PUT', body }, 'Fehler beim Speichern'),
    delete: (endpoint, body) => request(endpoint, { method: 'DELETE', body }, 'Fehler beim Löschen'),
    upload: (endpoint, formData, method = 'POST') => request(endpoint, { method, body: formData, isFormData: true }, 'Fehler beim Upload')
};
