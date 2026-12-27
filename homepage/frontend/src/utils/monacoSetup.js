/**
 * Local Monaco Editor setup for the Admin UI.
 *
 * Binds `@monaco-editor/loader` to the locally installed (and security-patched)
 * `monaco-editor` package with Vite web workers for HTML and JSON only,
 * eliminating runtime script downloads from `cdn.jsdelivr.net`.
 */
import loader from '@monaco-editor/loader';
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import 'monaco-editor/esm/vs/editor/edcore.main';
import 'monaco-editor/esm/vs/basic-languages/html/html.contribution';
import 'monaco-editor/esm/vs/language/html/monaco.contribution';
import 'monaco-editor/esm/vs/language/json/monaco.contribution';
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import htmlWorker from 'monaco-editor/esm/vs/language/html/html.worker?worker';
import jsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker';

if (typeof self !== 'undefined') {
    self.MonacoEnvironment = {
        getWorker(_workerId, label) {
            if (label === 'json') return new jsonWorker();
            if (label === 'html' || label === 'handlebars' || label === 'razor') return new htmlWorker();
            return new editorWorker();
        }
    };
}

loader.config({ monaco });
