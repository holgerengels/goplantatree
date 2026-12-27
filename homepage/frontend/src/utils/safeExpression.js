import jsep from 'jsep';
import jsepRegex from '@jsep-plugin/regex';

jsep.plugins.register(jsepRegex);
jsep.addBinaryOp('??', 1);

const FORBIDDEN_KEYS = new Set([
    '__proto__', 'prototype', 'constructor', 'mainModule',
    'process', 'global', 'globalThis', 'window', 'document',
    'Function', 'eval', 'require', 'import'
]);

const STRING_METHODS = new Set([
    'includes', 'startsWith', 'endsWith', 'trim',
    'toLowerCase', 'toUpperCase', 'slice', 'substring'
]);
const ARRAY_METHODS = new Set(['includes', 'join', 'slice', 'indexOf']);
const NUMBER_METHODS = new Set(['toFixed', 'toString']);

function invokeSafeMethod(target, method, args) {
    if (FORBIDDEN_KEYS.has(method)) throw new Error(`Forbidden method: ${method}`);
    if (typeof target === 'string' && STRING_METHODS.has(method)) return String.prototype[method].apply(target, args);
    if (Array.isArray(target) && ARRAY_METHODS.has(method)) return Array.prototype[method].apply(target, args);
    if (typeof target === 'number' && NUMBER_METHODS.has(method)) return Number.prototype[method].apply(target, args);
    if (target instanceof RegExp && method === 'test') return RegExp.prototype.test.call(target, args[0]);
    throw new Error(`Method '${method}' is not allowed`);
}

function evalNode(node, ctx) {
    switch (node.type) {
        case 'Literal':
            if (node.value instanceof RegExp) {
                return new RegExp(node.value.source, node.value.flags);
            }
            return node.value;

        case 'ArrayExpression':
            return node.elements.map(el => evalNode(el, ctx));

        case 'Identifier':
            if (node.name === 'undefined') return undefined;
            if (FORBIDDEN_KEYS.has(node.name)) throw new Error(`Forbidden identifier: ${node.name}`);
            if (!ctx || typeof ctx !== 'object' || !Object.prototype.hasOwnProperty.call(ctx, node.name)) {
                throw new ReferenceError(`${node.name} is not defined`);
            }
            return ctx[node.name];

        case 'MemberExpression': {
            const obj = evalNode(node.object, ctx);
            if (obj === null || obj === undefined) throw new TypeError(`Cannot read properties of ${obj}`);
            const key = node.computed ? String(evalNode(node.property, ctx)) : node.property.name;
            if (FORBIDDEN_KEYS.has(key)) throw new Error(`Forbidden property access: ${key}`);
            if ((typeof obj === 'string' || Array.isArray(obj)) && key === 'length') return obj.length;
            if (Array.isArray(obj) && /^\d+$/.test(key)) return obj[Number(key)];
            if (typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key)) {
                const val = obj[key];
                if (typeof val === 'function') throw new Error('Accessing function properties is not allowed');
                return val;
            }
            return undefined;
        }

        case 'CallExpression': {
            if (node.callee.type !== 'MemberExpression' || node.callee.computed || node.callee.property.type !== 'Identifier') {
                throw new Error('Direct function calls are not allowed');
            }
            const target = evalNode(node.callee.object, ctx);
            const args = node.arguments.map(a => evalNode(a, ctx));
            return invokeSafeMethod(target, node.callee.property.name, args);
        }

        case 'UnaryExpression': {
            const val = evalNode(node.argument, ctx);
            if (node.operator === '!') return !val;
            if (node.operator === '-') return -val;
            if (node.operator === '+') return +val;
            throw new SyntaxError(`Unsupported unary operator: ${node.operator}`);
        }

        case 'BinaryExpression': {
            const left = evalNode(node.left, ctx);
            if (node.operator === '&&') return left ? evalNode(node.right, ctx) : left;
            if (node.operator === '||') return left ? left : evalNode(node.right, ctx);
            if (node.operator === '??') return (left !== null && left !== undefined) ? left : evalNode(node.right, ctx);
            const right = evalNode(node.right, ctx);
            switch (node.operator) {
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
                default: throw new SyntaxError(`Unsupported operator: ${node.operator}`);
            }
        }

        case 'ConditionalExpression':
            return evalNode(node.test, ctx) ? evalNode(node.consequent, ctx) : evalNode(node.alternate, ctx);

        default:
            throw new SyntaxError(`Unsupported expression node: ${node.type}`);
    }
}

export function evaluateSafeExpression(expr, context = {}) {
    if (typeof expr !== 'string' || !expr.trim() || expr.length > 2000) {
        throw new SyntaxError('Invalid expression');
    }
    const ast = jsep(expr);
    if (!ast || ast.type === 'Compound') {
        throw new SyntaxError('Compound expressions are not allowed');
    }
    return evalNode(ast, context || {});
}
