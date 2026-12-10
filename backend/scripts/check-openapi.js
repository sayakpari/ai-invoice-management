'use strict';
/**
 * Consistency check for docs/openapi.yaml (no network, no extra dependencies):
 *   1. YAML parses and has the required OpenAPI 3.1 top-level fields
 *   2. every $ref resolves inside the document
 *   3. every operation has responses, and path parameters are declared
 *   4. the set of METHOD + path in the spec equals the routes Express actually registers
 *
 * Usage: npm run docs:check
 */
process.env.NODE_ENV = process.env.NODE_ENV || 'test';
const fs = require('fs');
const path = require('path');
const YAML = require('yaml');

const specPath = path.resolve(__dirname, '../../docs/openapi.yaml');
const problems = [];
const doc = YAML.parse(fs.readFileSync(specPath, 'utf8'));

// 1. top level
if (!/^3\.1\.\d+$/.test(String(doc.openapi))) problems.push(`openapi version is ${doc.openapi}, expected 3.1.x`);
for (const k of ['info', 'paths', 'components']) if (!doc[k]) problems.push(`missing top-level "${k}"`);
if (!doc.info?.title || !doc.info?.version) problems.push('info.title and info.version are required');

// 2. $ref resolution
function resolvePointer(ref) {
  if (!ref.startsWith('#/')) return undefined;
  return ref.slice(2).split('/').reduce((o, k) => (o == null ? o : o[k.replace(/~1/g, '/').replace(/~0/g, '~')]), doc);
}
let refCount = 0;
(function walk(node, where) {
  if (Array.isArray(node)) return node.forEach((n, i) => walk(n, `${where}[${i}]`));
  if (!node || typeof node !== 'object') return;
  if (typeof node.$ref === 'string') {
    refCount += 1;
    if (resolvePointer(node.$ref) === undefined) problems.push(`unresolved $ref ${node.$ref} at ${where}`);
  }
  for (const [k, v] of Object.entries(node)) walk(v, `${where}.${k}`);
})(doc, '$');

// 3. operations
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const specOps = new Set();
for (const [p, item] of Object.entries(doc.paths)) {
  const pathParams = (p.match(/\{(\w+)\}/g) || []).map((s) => s.slice(1, -1));
  for (const m of METHODS) {
    const op = item[m];
    if (!op) continue;
    specOps.add(`${m.toUpperCase()} ${p}`);
    if (!op.responses || !Object.keys(op.responses).length) problems.push(`${m.toUpperCase()} ${p}: no responses`);
    const declared = [...(item.parameters || []), ...(op.parameters || [])]
      .map((x) => (x.$ref ? resolvePointer(x.$ref) : x))
      .filter((x) => x?.in === 'path')
      .map((x) => x.name);
    for (const pp of pathParams) if (!declared.includes(pp)) problems.push(`${m.toUpperCase()} ${p}: path parameter {${pp}} not declared`);
  }
}

// 4. compare with the routes Express registers
const router = require('../src/routes');
const routeOps = new Set();
(function collect(stack, prefix) {
  for (const layer of stack) {
    if (layer.route) {
      for (const m of Object.keys(layer.route.methods)) {
        routeOps.add(`${m.toUpperCase()} ${(prefix + layer.route.path).replace(/:(\w+)/g, '{$1}')}`);
      }
    } else if (layer.handle?.stack) {
      // Express 5 / router 2 does not expose the mount path as a string; the only nested mount is /admin.
      const isAdmin = layer.handle.stack.some((l) => l.route && ['/users', '/failures', '/health', '/jobs/run'].includes(l.route.path));
      collect(layer.handle.stack, prefix + (isAdmin ? '/admin' : ''));
    }
  }
})(router.stack, '');

for (const op of routeOps) if (!specOps.has(op)) problems.push(`route not documented in openapi.yaml: ${op}`);
for (const op of specOps) if (!routeOps.has(op)) problems.push(`documented operation has no route: ${op}`);

if (problems.length) {
  console.error(`openapi.yaml: ${problems.length} problem(s)\n - ${problems.join('\n - ')}`);
  process.exit(1);
}
console.log(`openapi.yaml OK: ${specOps.size} operations match ${routeOps.size} Express routes; ${refCount} $refs resolved`);
