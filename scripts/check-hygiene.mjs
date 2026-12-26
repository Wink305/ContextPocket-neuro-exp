import fs from 'node:fs';
import path from 'node:path';

const scriptPath = path.resolve(process.argv[1]);
const rootDir = path.dirname(path.dirname(scriptPath));
const errors = [];

function rel(file) {
  return path.relative(rootDir, file).split(path.sep).join('/');
}

function walkDir(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkDir(full, out);
    } else if (entry.isFile() && (entry.name.endsWith('.js') || entry.name.endsWith('.mjs'))) {
      out.push(full);
    }
  }
  return out;
}

const srcFiles = walkDir(path.join(rootDir, 'src'));
const testFiles = walkDir(path.join(rootDir, 'tests'));
const scriptFiles = walkDir(path.join(rootDir, 'scripts'));
const harnessFiles = walkDir(path.join(rootDir, 'harness'));
const scenarioFiles = walkDir(path.join(rootDir, 'scenarios'));

const rootNames = ['package.json', '.editorconfig', 'README.md', 'CHANGELOG.md', 'CHANGELOG-DETAILED.md'];
const rootFiles = rootNames.map((name) => path.join(rootDir, name));
const codeFiles = [...srcFiles, ...testFiles, ...scriptFiles, ...harnessFiles, ...scenarioFiles];
const allFiles = [...codeFiles, ...rootFiles];

// 1. Encoding and EOF hygiene on all target files.
for (const file of allFiles) {
  if (!fs.existsSync(file)) {
    errors.push(`${rel(file)}: required file does not exist`);
    continue;
  }
  const buf = fs.readFileSync(file);
  if (buf.length === 0) {
    errors.push(`${rel(file)}: file is empty`);
    continue;
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    errors.push(`${rel(file)}: contains UTF-8 BOM (EF BB BF)`);
  }
  if (buf.includes(0x0d)) {
    errors.push(`${rel(file)}: contains CR character (must be pure LF)`);
  }
  const text = buf.toString('utf8');
  if (!text.endsWith('\n') || text.endsWith('\n\n')) {
    errors.push(`${rel(file)}: must end with a single trailing LF newline`);
  }
}

// 2. Forbidden non-deterministic/network APIs in src/ and relative import extension checks.
const forbiddenRules = [
  { label: 'Date.now(', re: /\bDate\.now\s*\(/ },
  { label: 'Math.random(', re: /\bMath\.random\s*\(/ },
  { label: 'new Date() with no arguments', re: /\bnew\s+Date\s*\(\s*\)/ },
  { label: 'performance.now(', re: /\bperformance\.now\s*\(/ },
  { label: 'node:http', re: /\bnode:http\b/ },
  { label: 'node:https', re: /\bnode:https\b/ },
  { label: 'node:net', re: /\bnode:net\b/ },
  { label: 'fetch(', re: /(?<![A-Za-z0-9_$.])fetch\s*\(/ },
  { label: 'eval(', re: /(?<![A-Za-z0-9_$.])eval\s*\(/ },
  { label: 'new Function(', re: /\bnew\s+Function\s*\(/ }
];

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

for (const file of srcFiles) {
  const stripped = stripComments(fs.readFileSync(file, 'utf8'));
  for (const rule of forbiddenRules) {
    if (rule.re.test(stripped)) {
      errors.push(`${rel(file)}: forbidden API/pattern '${rule.label}' in src/`);
    }
  }
}

// harness/ and scenarios/ are evaluated for anti-leak determinism: wall-clock and
// unseeded randomness are forbidden (perf_hooks timing allowed in harness/ audit fields only,
// never in scenarios/). Network/eval stay forbidden outside injected transports.
const harnessScenarioRules = forbiddenRules.filter((r) => r.label !== 'performance.now(');
for (const file of harnessFiles) {
  const stripped = stripComments(fs.readFileSync(file, 'utf8'));
  for (const rule of harnessScenarioRules) {
    if (rule.re.test(stripped)) {
      errors.push(`${rel(file)}: forbidden API/pattern '${rule.label}' in harness/`);
    }
  }
}
const scenarioRules = [...harnessScenarioRules, forbiddenRules.find((r) => r.label === 'performance.now(')];
for (const file of scenarioFiles) {
  const stripped = stripComments(fs.readFileSync(file, 'utf8'));
  for (const rule of scenarioRules) {
    if (rule.re.test(stripped)) {
      errors.push(`${rel(file)}: forbidden API/pattern '${rule.label}' in scenarios/`);
    }
  }
}

// Relative ESM imports must include .js suffix and resolve to an existing file.
for (const file of codeFiles) {
  const source = fs.readFileSync(file, 'utf8');
  const specs = new Set();
  const patterns = [
    /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g
  ];
  for (const re of patterns) {
    for (const m of source.matchAll(re)) specs.add(m[1]);
  }
  for (const spec of specs) {
    if (!spec.startsWith('./') && !spec.startsWith('../')) continue;
    if (!spec.endsWith('.js')) {
      errors.push(`${rel(file)}: relative import '${spec}' must end with .js`);
      continue;
    }
    const resolved = path.resolve(path.dirname(file), spec);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      errors.push(`${rel(file)}: relative import '${spec}' does not resolve to an existing file`);
    }
  }
}

// 3. package.json contract.
const pkgPath = path.join(rootDir, 'package.json');
if (fs.existsSync(pkgPath)) {
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  if (pkg.type !== 'module') errors.push('package.json: "type" must be "module"');
  if (pkg.private !== true) errors.push('package.json: "private" must be true');
  if (pkg.dependencies && Object.keys(pkg.dependencies).length > 0) {
    errors.push('package.json: runtime dependencies must be empty');
  }
  if (pkg.devDependencies && Object.keys(pkg.devDependencies).length > 0) {
    errors.push('package.json: devDependencies must be empty');
  }
  if (typeof pkg.scripts?.test !== 'string' || pkg.scripts.test.length === 0) {
    errors.push('package.json: scripts.test must exist');
  }
}

// 4. README and CHANGELOG attribution and LaTeX hygiene.
for (const docName of ['README.md', 'CHANGELOG.md']) {
  const docPath = path.join(rootDir, docName);
  if (!fs.existsSync(docPath)) continue;
  const text = fs.readFileSync(docPath, 'utf8');
  if (/用户说|用户要求|用户愿景|助手建议|助手认为/.test(text)) {
    errors.push(`${docName}: contains forbidden dialogue attribution phrasing`);
  }
  if (text.includes('$$') || text.includes('\\frac')) {
    errors.push(`${docName}: contains LaTeX fragments`);
  }
}

if (errors.length > 0) {
  for (const message of errors) console.error(`[hygiene] ${message}`);
  console.error(`[hygiene] failed with ${errors.length} error(s)`);
  process.exitCode = 1;
} else {
  console.log(`[hygiene] passed: checked ${allFiles.length} files (encoding, EOF, forbidden APIs, ESM imports, package and docs rules)`);
}
