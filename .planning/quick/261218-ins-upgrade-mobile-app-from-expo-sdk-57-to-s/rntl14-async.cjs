// Local replacement for the official RNTL v14 async codemod (quick 261218-ins).
// The official codemod is run through `npx codemod@latest`, which downloads unpinned remote code, so it
// is not used (AGENTS.md section 4, package rules). This script only uses the already-approved
// `typescript` package from mobile/node_modules.
//
// Usage (from the repo root): node .planning/quick/<this folder>/rntl14-async.cjs <test file> ...
//
// For each file it adds `await` to calls of render, renderHook, act and fireEvent (imported from
// "@testing-library/react-native"), to fireEvent.NAME(...), to anything called unmount or rerender,
// and to calls of local helper functions that become async. Enclosing functions get `async`.
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");

const mobilePackage = path.resolve(process.cwd(), "mobile", "package.json");
const ts = createRequire(mobilePackage)("typescript");

const RNTL = "@testing-library/react-native";
const RNTL_CALLS = new Set(["render", "renderHook", "act", "fireEvent"]);

function isFunctionLike(node) {
  return (
    ts.isArrowFunction(node) ||
    ts.isFunctionExpression(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node)
  );
}

function hasAsync(fn) {
  return (ts.getModifiers(fn) ?? []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);
}

function enclosingFunction(node) {
  let cur = node.parent;
  while (cur) {
    if (isFunctionLike(cur)) return cur;
    cur = cur.parent;
  }
  return undefined;
}

// Name a function can be called by: declaration name, or the const it is assigned to.
function functionName(fn) {
  if (fn.name && ts.isIdentifier(fn.name)) return fn.name.text;
  const parent = fn.parent;
  if (parent && ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
  return undefined;
}

function processFile(file) {
  const original = fs.readFileSync(file, "utf8");
  const source = ts.createSourceFile(file, original, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

  // Names imported from RNTL that are async calls.
  const imported = new Set();
  for (const stmt of source.statements) {
    if (
      ts.isImportDeclaration(stmt) &&
      ts.isStringLiteral(stmt.moduleSpecifier) &&
      stmt.moduleSpecifier.text === RNTL &&
      stmt.importClause?.namedBindings &&
      ts.isNamedImports(stmt.importClause.namedBindings)
    ) {
      for (const el of stmt.importClause.namedBindings.elements) {
        const local = el.name.text;
        const orig = (el.propertyName ?? el.name).text;
        if (RNTL_CALLS.has(orig)) imported.add(local);
      }
    }
  }

  const helpers = new Set();
  const awaitAt = new Map(); // call start -> { call, wrap }
  const asyncAt = new Map(); // function node start -> fn
  const topLevel = [];
  const annotated = [];

  function calleeName(call) {
    const e = call.expression;
    if (ts.isIdentifier(e)) return { kind: "id", name: e.text };
    if (ts.isPropertyAccessExpression(e)) {
      const obj = e.expression;
      return { kind: "prop", name: e.name.text, objName: ts.isIdentifier(obj) ? obj.text : undefined };
    }
    return undefined;
  }

  function isTarget(call) {
    const c = calleeName(call);
    if (!c) return false;
    if (c.kind === "id") return imported.has(c.name) || c.name === "unmount" || c.name === "rerender" || helpers.has(c.name);
    // fireEvent.press(...), x.unmount(), x.rerender(...)
    if (c.objName && imported.has(c.objName) && c.objName.startsWith("fireEvent")) return true;
    if (c.name === "unmount" || c.name === "rerender") return true;
    return false;
  }

  function needsParens(call) {
    const p = call.parent;
    return (
      (ts.isPropertyAccessExpression(p) && p.expression === call) ||
      (ts.isElementAccessExpression(p) && p.expression === call) ||
      (ts.isCallExpression(p) && p.expression === call) ||
      ts.isNonNullExpression(p) ||
      ts.isTaggedTemplateExpression(p)
    );
  }

  let changed = true;
  let passes = 0;
  while (changed && passes < 10) {
    changed = false;
    passes += 1;
    const visit = (node) => {
      if (ts.isCallExpression(node) && isTarget(node)) {
        if (!ts.isAwaitExpression(node.parent) && !awaitAt.has(node.getStart(source))) {
          awaitAt.set(node.getStart(source), { call: node, wrap: needsParens(node) });
          changed = true;
        }
        const fn = enclosingFunction(node);
        if (!fn) {
          topLevel.push(node.getText(source));
        } else if (!hasAsync(fn) && !asyncAt.has(fn.getStart(source))) {
          asyncAt.set(fn.getStart(source), fn);
          const name = functionName(fn);
          if (name) helpers.add(name);
          if (fn.type) annotated.push(`${name ?? "(anonymous)"}: ${fn.type.getText(source)}`);
          changed = true;
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  const edits = []; // { pos, text } insertions
  for (const [start, { call, wrap }] of awaitAt) {
    if (wrap) {
      edits.push({ pos: start, text: "(await " });
      edits.push({ pos: call.getEnd(), text: ")" });
    } else {
      edits.push({ pos: start, text: "await " });
    }
  }
  for (const fn of asyncAt.values()) {
    if (ts.isArrowFunction(fn)) {
      // before the type parameters or the parameter list (or the single bare parameter)
      edits.push({ pos: fn.getStart(source), text: "async " });
    } else {
      // after any modifiers: insert directly before the `function` keyword, or the method name
      const mods = ts.getModifiers(fn) ?? [];
      const pos = mods.length > 0 ? mods[mods.length - 1].getEnd() : fn.getStart(source);
      edits.push({ pos, text: mods.length > 0 ? " async" : "async " });
    }
  }
  // Apply from the end to the start. Insertions at the same position keep their push order.
  const indexed = edits.map((e, i) => ({ ...e, i }));
  indexed.sort((a, b) => b.pos - a.pos || b.i - a.i);
  let out = original;
  for (const e of indexed) out = out.slice(0, e.pos) + e.text + out.slice(e.pos);
  fs.writeFileSync(file, out);

  console.log(`${file}: +${awaitAt.size} await, +${asyncAt.size} async, passes ${passes}`);
  if (topLevel.length > 0) console.log(`  TOP LEVEL (not changed): ${topLevel.join(" | ")}`);
  if (annotated.length > 0) console.log(`  RETURN TYPE ANNOTATED (check by hand): ${annotated.join(" | ")}`);
}

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("usage: node rntl14-async.cjs <test file> ...");
  process.exit(1);
}
for (const f of files) processFile(path.resolve(f));
