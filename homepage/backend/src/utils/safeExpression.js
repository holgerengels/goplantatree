/**
 * Safe, sandboxed expression parser & evaluator (zero `eval` / `new Function`).
 *
 * Supports:
 * - Literals: strings ("...", '...'), numbers, booleans, null, undefined,
 *   array literals ([...]), and simple regex literals (/pattern/flags)
 * - Property access: `a.b`, `a[b]` (own properties only; prototype/constructor blocked)
 * - Operators: `? :`, `||`, `??`, `&&`, `===`, `!==`, `==`, `!=`, `<`, `<=`, `>`, `>=`,
 *   `+`, `-`, `*`, `/`, `%`, unary `!`, `-`, `+`, and grouping `(...)`
 * - Allowlisted safe methods on String, Array, Number, and RegExp (`test` only)
 */

const FORBIDDEN_IDENTIFIERS = new Set([
    '__proto__',
    'prototype',
    'constructor',
    'globalThis',
    'global',
    'process',
    'window',
    'document',
    'Function',
    'eval',
    'require',
    'import'
]);

const STRING_METHODS = new Set([
    'toUpperCase',
    'toLowerCase',
    'trim',
    'trimStart',
    'trimEnd',
    'includes',
    'startsWith',
    'endsWith',
    'slice',
    'substring',
    'indexOf',
    'padStart',
    'padEnd',
    'replace'
]);

const ARRAY_METHODS = new Set(['includes', 'indexOf', 'join', 'slice']);
const NUMBER_METHODS = new Set(['toFixed', 'toString']);

const MULTI_CHAR_OPS = ['===', '!==', '==', '!=', '<=', '>=', '&&', '||', '??'];
const SINGLE_CHAR_OPS = new Set(['<', '>', '+', '-', '*', '/', '%', '!', '?', ':', '.', ',', '(', ')', '[', ']']);
const REGEX_PRECEDING_OPS = new Set([
    '(', '[', ',', '?', ':', '!', '&&', '||', '??',
    '===', '!==', '==', '!=', '<', '<=', '>', '>=',
    '+', '-', '*', '/', '%'
]);

function tokenize(src) {
    const tokens = [];
    let i = 0;
    const len = src.length;

    const canStartRegex = () => {
        if (tokens.length === 0) return true;
        const prev = tokens[tokens.length - 1];
        return prev.type === 'op' && REGEX_PRECEDING_OPS.has(prev.value);
    };

    while (i < len) {
        const ch = src[i];

        if (/\s/.test(ch)) {
            i++;
            continue;
        }

        // String literal
        if (ch === '"' || ch === "'") {
            const quote = ch;
            i++;
            let val = '';
            let closed = false;
            while (i < len) {
                const c = src[i++];
                if (c === '\\') {
                    if (i >= len) throw new SyntaxError('Unterminated string escape');
                    const esc = src[i++];
                    if (esc === 'n') val += '\n';
                    else if (esc === 'r') val += '\r';
                    else if (esc === 't') val += '\t';
                    else val += esc;
                } else if (c === quote) {
                    closed = true;
                    break;
                } else {
                    val += c;
                }
            }
            if (!closed) throw new SyntaxError('Unterminated string literal');
            tokens.push({ type: 'string', value: val });
            continue;
        }

        // Regex literal
        if (ch === '/' && canStartRegex()) {
            i++;
            let pattern = '';
            let inCharClass = false;
            let closed = false;
            while (i < len) {
                const c = src[i++];
                if (c === '\\') {
                    if (i >= len) throw new SyntaxError('Unterminated regex escape');
                    pattern += '\\' + src[i++];
                } else if (c === '[') {
                    inCharClass = true;
                    pattern += c;
                } else if (c === ']' && inCharClass) {
                    inCharClass = false;
                    pattern += c;
                } else if (c === '/' && !inCharClass) {
                    closed = true;
                    break;
                } else {
                    pattern += c;
                }
            }
            if (!closed) throw new SyntaxError('Unterminated regex literal');
            let flags = '';
            while (i < len && /[a-z]/i.test(src[i])) {
                flags += src[i++];
            }
            if (pattern.length > 200) {
                throw new Error('Regex pattern exceeds maximum allowed length');
            }
            tokens.push({ type: 'regex', pattern, flags });
            continue;
        }

        // Number literal
        if (/\d/.test(ch) || (ch === '.' && i + 1 < len && /\d/.test(src[i + 1]))) {
            const start = i;
            while (i < len && /\d/.test(src[i])) i++;
            if (i < len && src[i] === '.') {
                i++;
                while (i < len && /\d/.test(src[i])) i++;
            }
            const num = Number(src.slice(start, i));
            if (Number.isNaN(num)) throw new SyntaxError('Invalid number literal');
            tokens.push({ type: 'number', value: num });
            continue;
        }

        // Multi-char operators
        let matchedOp = null;
        for (const op of MULTI_CHAR_OPS) {
            if (src.startsWith(op, i)) {
                matchedOp = op;
                break;
            }
        }
        if (matchedOp) {
            tokens.push({ type: 'op', value: matchedOp });
            i += matchedOp.length;
            continue;
        }

        // Single-char operators
        if (SINGLE_CHAR_OPS.has(ch)) {
            tokens.push({ type: 'op', value: ch });
            i++;
            continue;
        }

        // Identifier or keyword
        if (/[A-Za-z_$]/.test(ch)) {
            const start = i;
            while (i < len && /[A-Za-z0-9_$]/.test(src[i])) i++;
            const ident = src.slice(start, i);
            if (ident === 'true') tokens.push({ type: 'boolean', value: true });
            else if (ident === 'false') tokens.push({ type: 'boolean', value: false });
            else if (ident === 'null') tokens.push({ type: 'null', value: null });
            else if (ident === 'undefined') tokens.push({ type: 'undefined', value: undefined });
            else {
                if (FORBIDDEN_IDENTIFIERS.has(ident)) {
                    throw new Error(`Forbidden identifier: ${ident}`);
                }
                tokens.push({ type: 'ident', value: ident });
            }
            continue;
        }

        throw new SyntaxError(`Unexpected character: ${ch}`);
    }

    return tokens;
}

function parse(tokens) {
    let pos = 0;

    const peek = () => tokens[pos];
    const consume = () => tokens[pos++];
    const matchOp = (op) => {
        if (tokens[pos]?.type === 'op' && tokens[pos].value === op) {
            pos++;
            return true;
        }
        return false;
    };
    const expectOp = (op) => {
        if (!matchOp(op)) {
            throw new SyntaxError(`Expected '${op}'`);
        }
    };

    function parseExpression() {
        return parseTernary();
    }

    function parseTernary() {
        const test = parseLogicalOr();
        if (matchOp('?')) {
            const consequent = parseExpression();
            expectOp(':');
            const alternate = parseExpression();
            return { type: 'Conditional', test, consequent, alternate };
        }
        return test;
    }

    function parseLogicalOr() {
        let left = parseLogicalAnd();
        while (peek()?.type === 'op' && (peek().value === '||' || peek().value === '??')) {
            const op = consume().value;
            const right = parseLogicalAnd();
            left = { type: 'Logical', op, left, right };
        }
        return left;
    }

    function parseLogicalAnd() {
        let left = parseEquality();
        while (matchOp('&&')) {
            const right = parseEquality();
            left = { type: 'Logical', op: '&&', left, right };
        }
        return left;
    }

    function parseEquality() {
        let left = parseRelational();
        while (peek()?.type === 'op' && ['===', '!==', '==', '!='].includes(peek().value)) {
            const op = consume().value;
            const right = parseRelational();
            left = { type: 'Binary', op, left, right };
        }
        return left;
    }

    function parseRelational() {
        let left = parseAdditive();
        while (peek()?.type === 'op' && ['<', '<=', '>', '>='].includes(peek().value)) {
            const op = consume().value;
            const right = parseAdditive();
            left = { type: 'Binary', op, left, right };
        }
        return left;
    }

    function parseAdditive() {
        let left = parseMultiplicative();
        while (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
            const op = consume().value;
            const right = parseMultiplicative();
            left = { type: 'Binary', op, left, right };
        }
        return left;
    }

    function parseMultiplicative() {
        let left = parseUnary();
        while (peek()?.type === 'op' && ['*', '/', '%'].includes(peek().value)) {
            const op = consume().value;
            const right = parseUnary();
            left = { type: 'Binary', op, left, right };
        }
        return left;
    }

    function parseUnary() {
        if (peek()?.type === 'op' && ['!', '-', '+'].includes(peek().value)) {
            const op = consume().value;
            const arg = parseUnary();
            return { type: 'Unary', op, arg };
        }
        return parsePostfix();
    }

    function parsePostfix() {
        let node = parsePrimary();

        while (true) {
            if (matchOp('.')) {
                const propTok = consume();
                if (!propTok || propTok.type !== 'ident') {
                    throw new SyntaxError('Expected property identifier after "."');
                }
                if (FORBIDDEN_IDENTIFIERS.has(propTok.value)) {
                    throw new Error(`Forbidden property: ${propTok.value}`);
                }
                if (matchOp('(')) {
                    const args = [];
                    if (!matchOp(')')) {
                        do {
                            args.push(parseExpression());
                        } while (matchOp(','));
                        expectOp(')');
                    }
                    node = { type: 'MethodCall', object: node, method: propTok.value, args };
                } else {
                    node = { type: 'Member', object: node, property: propTok.value, computed: false };
                }
            } else if (matchOp('[')) {
                const propExpr = parseExpression();
                expectOp(']');
                node = { type: 'Member', object: node, property: propExpr, computed: true };
            } else if (matchOp('(')) {
                throw new Error('Arbitrary function calls are not allowed');
            } else {
                break;
            }
        }

        return node;
    }

    function parsePrimary() {
        const tok = peek();
        if (!tok) throw new SyntaxError('Unexpected end of expression');

        if (['string', 'number', 'boolean', 'null', 'undefined'].includes(tok.type)) {
            consume();
            return { type: 'Literal', value: tok.value };
        }

        if (tok.type === 'regex') {
            consume();
            return { type: 'Regex', pattern: tok.pattern, flags: tok.flags };
        }

        if (tok.type === 'ident') {
            consume();
            return { type: 'Identifier', name: tok.value };
        }

        if (matchOp('(')) {
            const expr = parseExpression();
            expectOp(')');
            return expr;
        }

        if (matchOp('[')) {
            const elements = [];
            if (!matchOp(']')) {
                do {
                    elements.push(parseExpression());
                } while (matchOp(','));
                expectOp(']');
            }
            return { type: 'Array', elements };
        }

        throw new SyntaxError(`Unexpected token: ${tok.value}`);
    }

    const ast = parseExpression();
    if (pos < tokens.length) {
        throw new SyntaxError(`Unexpected token: ${tokens[pos].value}`);
    }
    return ast;
}

function invokeAllowedMethod(target, method, args) {
    if (target === null || target === undefined) {
        throw new TypeError(`Cannot read properties of ${target} (reading '${method}')`);
    }
    if (FORBIDDEN_IDENTIFIERS.has(method)) {
        throw new Error(`Forbidden method: ${method}`);
    }

    if (typeof target === 'string' && STRING_METHODS.has(method)) {
        if (method === 'replace') {
            return String.prototype.replace.call(target, String(args[0] ?? ''), String(args[1] ?? ''));
        }
        return String.prototype[method].apply(target, args);
    }

    if (Array.isArray(target) && ARRAY_METHODS.has(method)) {
        return Array.prototype[method].apply(target, args);
    }

    if (typeof target === 'number' && NUMBER_METHODS.has(method)) {
        return Number.prototype[method].apply(target, args);
    }

    if (target instanceof RegExp && method === 'test') {
        return RegExp.prototype.test.call(target, args[0]);
    }

    throw new Error(`Method '${method}' is not allowed`);
}

function evaluateAst(node, context) {
    switch (node.type) {
        case 'Literal':
            return node.value;

        case 'Regex':
            return new RegExp(node.pattern, node.flags);

        case 'Array':
            return node.elements.map(el => evaluateAst(el, context));

        case 'Identifier': {
            if (!context || typeof context !== 'object' || !Object.prototype.hasOwnProperty.call(context, node.name)) {
                throw new ReferenceError(`${node.name} is not defined`);
            }
            return context[node.name];
        }

        case 'Member': {
            const obj = evaluateAst(node.object, context);
            if (obj === null || obj === undefined) {
                throw new TypeError(`Cannot read properties of ${obj}`);
            }
            const key = node.computed ? String(evaluateAst(node.property, context)) : node.property;
            if (FORBIDDEN_IDENTIFIERS.has(key)) {
                throw new Error(`Forbidden property access: ${key}`);
            }
            if ((typeof obj === 'string' || Array.isArray(obj)) && key === 'length') {
                return obj.length;
            }
            if (Array.isArray(obj) && /^\d+$/.test(key)) {
                return obj[Number(key)];
            }
            if (typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key)) {
                const val = obj[key];
                if (typeof val === 'function') {
                    throw new Error('Accessing function properties is not allowed');
                }
                return val;
            }
            return undefined;
        }

        case 'MethodCall': {
            const target = evaluateAst(node.object, context);
            const args = node.args.map(a => evaluateAst(a, context));
            return invokeAllowedMethod(target, node.method, args);
        }

        case 'Unary': {
            const val = evaluateAst(node.arg, context);
            if (node.op === '!') return !val;
            if (node.op === '-') return -val;
            if (node.op === '+') return +val;
            throw new SyntaxError(`Unknown unary operator: ${node.op}`);
        }

        case 'Logical': {
            const left = evaluateAst(node.left, context);
            if (node.op === '&&') return left ? evaluateAst(node.right, context) : left;
            if (node.op === '||') return left ? left : evaluateAst(node.right, context);
            if (node.op === '??') return (left !== null && left !== undefined) ? left : evaluateAst(node.right, context);
            throw new SyntaxError(`Unknown logical operator: ${node.op}`);
        }

        case 'Binary': {
            const left = evaluateAst(node.left, context);
            const right = evaluateAst(node.right, context);
            switch (node.op) {
                case '===': return left === right;
                case '!==': return left !== right;
                case '==': return left == right;
                case '!=': return left != right;
                case '<': return left < right;
                case '<=': return left <= right;
                case '>': return left > right;
                case '>=': return left >= right;
                case '+': return left + right;
                case '-': return left - right;
                case '*': return left * right;
                case '/': return left / right;
                case '%': return left % right;
                default: throw new SyntaxError(`Unknown binary operator: ${node.op}`);
            }
        }

        case 'Conditional': {
            const test = evaluateAst(node.test, context);
            return test ? evaluateAst(node.consequent, context) : evaluateAst(node.alternate, context);
        }

        default:
            throw new SyntaxError(`Unknown AST node: ${node.type}`);
    }
}

/**
 * Safely parse and evaluate an expression string against a plain data object.
 */
export function evaluateSafeExpression(expr, context = {}) {
    const tokens = tokenize(expr);
    if (tokens.length === 0) {
        throw new SyntaxError('Empty expression');
    }
    const ast = parse(tokens);
    return evaluateAst(ast, context || {});
}
