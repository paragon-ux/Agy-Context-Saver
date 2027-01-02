#!/usr/bin/env node
/**
 * Non-destructive release metadata/package preflight for Agy-Context-Saver.
 * Run from the repository root: node scripts/release-preflight.mjs
 * This script reads files only; it does not install the plugin or provision RTK.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DEFAULT_HOOK_MATCHER } from './install-register.mjs';
import { stripTrailingSlashes } from '../lib/path-guards.mjs';
import { verifySpleenAtlas } from '../lib/px-core.mjs';

const PLUGIN_SCHEMA_URL = 'https://antigravity.google/schemas/v1/plugin.json';

const __filename = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(__filename), '..');

export function matchesPackageEntry(relativePath, normalized) {
  if (!normalized) return false;
  if (normalized.includes('*')) {
    const escaped = normalized.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    const pattern = escaped.replace(/\*\*\/|\*\*|\*/g, (m) =>
      m === '**/' ? '(?:.*/)?' : m === '**' ? '.*' : '[^/]*'
    );
    return new RegExp(`^${pattern}$`).test(relativePath);
  }
  return relativePath === normalized || relativePath.startsWith(`${normalized}/`);
}

export function isPackageFileCovered(relativePath, packageFiles = []) {
  const normalizedTarget = String(relativePath).replace(/\\/g, '/').replace(/^\.\//, '');
  const fileEntries = (packageFiles ?? [])
    .filter((entry) => typeof entry === 'string' && entry.trim())
    .map((entry) => {
      const negated = entry.startsWith('!');
      const normalized = stripTrailingSlashes(
        (negated ? entry.slice(1) : entry)
          .replace(/\\/g, '/')
          .replace(/^\.\//, '')
      );
      return { negated, normalized };
    });
  const positiveEntries = fileEntries.filter((entry) => !entry.negated);
  const negativeEntries = fileEntries.filter((entry) => entry.negated);
  return (
    positiveEntries.some((entry) => matchesPackageEntry(normalizedTarget, entry.normalized)) &&
    !negativeEntries.some((entry) => matchesPackageEntry(normalizedTarget, entry.normalized))
  );
}

export function runReleasePreflight() {
  const errors = [];
  const warnings = [];

  function readText(relativePath) {
    const target = path.join(root, relativePath);
    try {
      return fs.readFileSync(target, 'utf8');
    } catch {
      errors.push(`Required file is missing or unreadable: ${relativePath}`);
      return '';
    }
  }

  function exists(relativePath) {
    return fs.existsSync(path.join(root, relativePath));
  }

  let pkg;
  const pkgText = readText('package.json');
  if (pkgText) {
    try {
      pkg = JSON.parse(pkgText);
    } catch (error) {
      errors.push(`package.json is not valid JSON: ${error.message}`);
    }
  }

  if (pkg) {
    if (pkg.name !== 'agy-context-saver') {
      errors.push(`Expected package name "agy-context-saver"; found ${JSON.stringify(pkg.name)}.`);
    }
    if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(pkg.version ?? '')) {
      errors.push(`package.json version is not a valid semver release version: ${JSON.stringify(pkg.version)}.`);
    }
    if (typeof pkg.description !== 'string' || !pkg.description.trim()) {
      errors.push('package.json must define a non-empty "description".');
    } else if (pkg.description.length > 255) {
      errors.push(`package.json "description" exceeds npm's 255-character limit (${pkg.description.length} chars).`);
    }

    const pluginText = readText('plugin.json');
    if (pluginText) {
      try {
        const pluginManifest = JSON.parse(pluginText);
        if (pluginManifest.$schema !== PLUGIN_SCHEMA_URL) {
          errors.push(`plugin.json "$schema" must be ${JSON.stringify(PLUGIN_SCHEMA_URL)}.`);
        }
        if (pluginManifest.name !== pkg.name) {
          errors.push(`plugin.json name ${JSON.stringify(pluginManifest.name)} does not match package.json name ${JSON.stringify(pkg.name)}.`);
        }
        if (pluginManifest.version !== pkg.version) {
          errors.push(`plugin.json version ${JSON.stringify(pluginManifest.version)} does not match package.json version ${JSON.stringify(pkg.version)}.`);
        }
        if (typeof pluginManifest.displayName !== 'string' || !pluginManifest.displayName.trim()) {
          errors.push('plugin.json must define a non-empty "displayName".');
        }
        if (
          !Array.isArray(pluginManifest.suggestedPrompts) ||
          pluginManifest.suggestedPrompts.length === 0 ||
          pluginManifest.suggestedPrompts.length > 3 ||
          pluginManifest.suggestedPrompts.some((p) => typeof p !== 'string' || !p.trim())
        ) {
          errors.push('plugin.json must define 1-3 non-empty string entries in "suggestedPrompts".');
        }
        const authorName = typeof pluginManifest.author === 'string' ? pluginManifest.author : pluginManifest.author?.name;
        if (typeof authorName !== 'string' || !authorName.trim()) {
          errors.push('plugin.json must define "author" for Marketplace readiness.');
        } else if (typeof pluginManifest.author === 'object' && !pluginManifest.author?.url) {
          warnings.push('plugin.json "author" object omits "url".');
        }
        if (typeof pluginManifest.description === 'string' && pluginManifest.description.length > 160) {
          warnings.push(`plugin.json "description" exceeds Marketplace 160-character guideline (${pluginManifest.description.length} chars).`);
        }
        if (typeof pluginManifest.logo !== 'string' || !pluginManifest.logo.trim()) {
          errors.push('plugin.json must define "logo".');
        } else if (!exists(pluginManifest.logo.trim())) {
          errors.push(`plugin.json logo target does not exist: ${pluginManifest.logo}`);
        }
      } catch (error) {
        errors.push(`plugin.json is not valid JSON: ${error.message}`);
      }
    }

    const changelogText = readText('CHANGELOG.md');
    if (changelogText && pkg.version && !changelogText.includes(`## [${pkg.version}]`)) {
      errors.push(`CHANGELOG.md is missing a release heading for current version "## [${pkg.version}]".`);
    }

    const agentsRuleText = readText('rules/AGENTS.md');
    if (agentsRuleText) {
      const normalizedAgentsRuleText = agentsRuleText.replace(/\r\n/g, '\n');
      const agentsRuleBytes = Buffer.byteLength(normalizedAgentsRuleText, 'utf8');
      if (agentsRuleBytes > 3500) {
        errors.push(`rules/AGENTS.md exceeds the 3,500-byte always-loaded system-prompt budget (${agentsRuleBytes} bytes). Keep detailed references in skills/context-governance/references/.`);
      }
      if (/[^\x00-\x7F]/.test(normalizedAgentsRuleText) || /\$/.test(normalizedAgentsRuleText)) {
        errors.push('rules/AGENTS.md must stay plain ASCII without raw "$" characters.');
      }
    }

    const requiredMetadata = [
      ['repository.url', pkg.repository?.url],
      ['homepage', pkg.homepage],
      ['bugs.url', pkg.bugs?.url],
      ['engines.node', pkg.engines?.node],
    ];
    for (const [label, value] of requiredMetadata) {
      if (typeof value !== 'string' || value.trim() === '') {
        errors.push(`Add package.json metadata field "${label}" before publishing.`);
      }
    }
    if (pkg.engines?.node && !/^>=\s*22(?:\.0\.0)?$/.test(pkg.engines.node.trim())) {
      warnings.push(`Current release policy expects engines.node to be ">=22"; found ${JSON.stringify(pkg.engines.node)}. Update this check if the support policy changes.`);
    }

    const requiredPackageFiles = [
      'lib/transcript-core.mjs',
      'lib/path-guards.mjs',
      'lib/access-policy.mjs',
      'lib/backoff.mjs',
      'lib/px-core.mjs',
      'assets/spleen-5x8-gray.bin.gz',
      'assets/PXPIPE_LICENSE.txt',
      'assets/SPLEEN_LICENSE.txt',
      'assets/UNIFONT_LICENSE.txt',
      'skills/context-governance/references/visual-pack.md',
      'bin/agy-context.mjs',
      'scripts/install-register.mjs',
      'scripts/provision-rtk.mjs',
      'scripts/rtk-run.mjs',
      'scripts/execution-guard-hook.mjs',
      'scripts/hook/common.mjs',
      'scripts/hook/file-guard.mjs',
      'scripts/hook/shell-guard.mjs',
      'scripts/hook/task-guard.mjs',
      'plugin.json',
      'hooks.json',
      'README.md',
      'CHANGELOG.md',
      'LICENSE',
    ];

    const atlasAbs = path.join(root, 'assets/spleen-5x8-gray.bin.gz');
    if (fs.existsSync(atlasAbs)) {
      const atlasCheck = verifySpleenAtlas(atlasAbs);
      if (!atlasCheck.ok) {
        errors.push(`assets/spleen-5x8-gray.bin.gz integrity check failed: ${atlasCheck.error}`);
      }
    }

    const rootArchSvg = path.join(root, 'assets/architecture-overview.svg');
    const docsArchSvg = path.join(root, 'docs/assets/architecture-overview.svg');
    if (!fs.existsSync(rootArchSvg) || !fs.existsSync(docsArchSvg)) {
      errors.push('Both assets/architecture-overview.svg and docs/assets/architecture-overview.svg must exist.');
    } else if (!fs.readFileSync(rootArchSvg).equals(fs.readFileSync(docsArchSvg))) {
      errors.push('assets/architecture-overview.svg and docs/assets/architecture-overview.svg have drifted; keep them byte-identical.');
    }

    const rootLogoSvg = path.join(root, 'assets/logo.svg');
    const docsLogoSvg = path.join(root, 'docs/assets/logo.svg');
    if (!fs.existsSync(rootLogoSvg) || !fs.existsSync(docsLogoSvg)) {
      errors.push('Both assets/logo.svg and docs/assets/logo.svg must exist.');
    } else if (!fs.readFileSync(rootLogoSvg).equals(fs.readFileSync(docsLogoSvg))) {
      errors.push('assets/logo.svg and docs/assets/logo.svg have drifted; keep them byte-identical.');
    }

    if (exists('mcp_config.json')) {
      errors.push('Legacy mcp_config.json is still present at repository root; remove it for 2.0 CLI-first release.');
    }
    if (exists('mcp')) {
      errors.push('Legacy mcp/ directory is still present at repository root; remove it for 2.0 CLI-first release.');
    }

    const hooksText = readText('hooks.json');
    if (hooksText) {
      try {
        const pluginHooks = JSON.parse(hooksText);
        if (!pluginHooks || typeof pluginHooks !== 'object' || Array.isArray(pluginHooks)) {
          errors.push('hooks.json must contain a JSON object.');
        } else {
          const hasActivePreToolUse =
            (Array.isArray(pluginHooks.PreToolUse) && pluginHooks.PreToolUse.length > 0) ||
            Object.values(pluginHooks).some(
              (entry) =>
                entry &&
                typeof entry === 'object' &&
                !Array.isArray(entry) &&
                Array.isArray(entry.PreToolUse) &&
                entry.PreToolUse.length > 0
            );
          if (hasActivePreToolUse) {
            errors.push(
              'hooks.json must not define active PreToolUse hook entries under Decision A2 (hooks register exclusively in ~/.gemini/config/hooks.json).'
            );
          }
        }
      } catch (error) {
        errors.push(`hooks.json is not valid JSON: ${error.message}`);
      }
    }

    const matcherTools = new Set(String(DEFAULT_HOOK_MATCHER ?? '').split('|').map((t) => t.trim()).filter(Boolean));
    for (const tool of ['read_file', 'read_many_files', 'edit_file', 'write_file', 'multi_replace_file_content', 'run_command', 'manage_task', 'schedule']) {
      if (!matcherTools.has(tool)) {
        errors.push(`scripts/install-register.mjs DEFAULT_HOOK_MATCHER must include ${tool}.`);
      }
    }

    for (const relativePath of requiredPackageFiles) {
      if (!exists(relativePath)) errors.push(`Required runtime/release file is missing: ${relativePath}`);
      const alwaysIncluded = ['package.json', 'README.md', 'CHANGELOG.md', 'LICENSE'].includes(relativePath);
      const coveredByFiles = alwaysIncluded || isPackageFileCovered(relativePath, pkg.files);
      if (!coveredByFiles) {
        errors.push(`package.json "files" does not clearly include ${relativePath}.`);
      }
    }

    for (const excludedPath of [
      'scripts/bench-visual-pack.mjs',
      'scripts/build-px-atlas.mjs',
      'docs/assets/transcript-prefix-compounding.svg',
      'docs/assets/visual-pack-benchmark.svg',
      'docs/assets/visual-pack-density-ablation.svg',
      'docs/assets/visual-pack-example.png',
      'paper/main.tex',
      'paper/main.pdf',
      'paper/references.bib',
      'paper/data/visual-pack-ablation-37runs.jsonl',
      'CITATION.cff'
    ]) {
      if (isPackageFileCovered(excludedPath, pkg.files)) {
        errors.push(`package.json "files" must exclude web/maintainer-only ${excludedPath}.`);
      }
    }

    const binEntries = Object.values(pkg.bin ?? {});
    if (binEntries.length === 0) errors.push('package.json has no bin entry.');
    for (const binPath of binEntries) {
      const normalizedBin = String(binPath).replace(/\\/g, '/').replace(/^\.\//, '');
      if (!exists(normalizedBin)) errors.push(`package.json bin target does not exist: ${binPath}`);
      const coveredByFiles = isPackageFileCovered(normalizedBin, pkg.files);
      if (!coveredByFiles) errors.push(`package.json "files" does not include the bin target: ${binPath}`);
    }

    const testCommand = pkg.scripts?.test;
    if (typeof testCommand !== 'string' || !testCommand.trim()) {
      errors.push('package.json is missing the npm test script.');
    } else {
      const suitePaths = [...testCommand.matchAll(/(?:^|&&\s*)node\s+(tests\/[\w.-]+\.mjs)/g)].map((match) => match[1]);
      if (suitePaths.length === 0) {
        errors.push('Could not find test entrypoints in package.json scripts.test; update release-preflight.mjs for the new test runner format.');
      }
      for (const suitePath of suitePaths) {
        if (!exists(suitePath)) errors.push(`npm test references a missing test file: ${suitePath}`);
      }

      const publishingDoc = readText('docs/publishing.md');
      const countMatch = publishingDoc.match(/Runs all\s+(\d+)\s+test suites?/i);
      if (!countMatch) {
        errors.push('docs/publishing.md must state the exact suite count using a sentence such as "Runs all 12 test suites".');
      } else if (Number(countMatch[1]) !== suitePaths.length) {
        errors.push(`docs/publishing.md says ${countMatch[1]} test suites, but package.json scripts.test runs ${suitePaths.length}.`);
      }
      for (const suitePath of suitePaths) {
        if (!publishingDoc.includes(suitePath)) {
          errors.push(`docs/publishing.md does not list the test entrypoint that npm test runs: ${suitePath}`);
        }
      }
    }

    for (const relativePath of ['SECURITY.md', 'CONTRIBUTING.md', 'CODE_OF_CONDUCT.md']) {
      if (!exists(relativePath)) errors.push(`Add ${relativePath} before the public release.`);
    }

    const readmeText = readText('README.md');
    if (readmeText && !readmeText.includes('agy-context setup')) {
      errors.push('README.md must document running "agy-context setup" for full hook/CLI activation.');
    }

    if (process.platform !== 'win32') {
      for (const execRel of [
        'install.sh',
        'bin/agy-context.mjs',
        'scripts/execution-guard-hook.mjs',
        'scripts/install-register.mjs',
        'scripts/release-preflight.mjs',
        'scripts/rtk-run.mjs',
      ]) {
        const execAbs = path.join(root, execRel);
        if (fs.existsSync(execAbs) && (fs.statSync(execAbs).mode & 0o111) === 0) {
          errors.push(`Executable file is missing +x (0755) permission: ${execRel}`);
        }
      }
    }

    if (exists('.git')) {
      const trackedReviews = spawnSync('git', ['-C', root, 'ls-files', 'docs/reviews', 'artifacts'], { encoding: 'utf8' });
      if (trackedReviews.status === 0 && trackedReviews.stdout.trim()) {
        errors.push(`Internal review/artifact files must remain untracked in git: ${trackedReviews.stdout.trim().replace(/\s+/g, ', ')}`);
      }
    }

    const agyCandidates = [...(process.env.PATH || '').split(path.delimiter).filter(Boolean), path.join(process.env.HOME || '', '.local/bin')];
    const agyBin = agyCandidates.map((d) => path.join(d, process.platform === 'win32' ? 'agy.exe' : 'agy')).find((c) => fs.existsSync(c));
    if (agyBin) {
      const valRes = spawnSync(agyBin, ['plugin', 'validate', '--strict', root], { encoding: 'utf8', timeout: 10000 });
      if (valRes.status !== 0) errors.push(`agy plugin validate --strict failed: ${(valRes.stderr || valRes.stdout || '').trim()}`);
    }

    const rtkProvisioner = readText('scripts/provision-rtk.mjs');
    const minRtkMatch = rtkProvisioner.match(/MIN_(?:COMPATIBLE_)?RTK_VERSION\s*=\s*['"]v?([^'"]+)['"]/);
    const rtkVersionMatch = rtkProvisioner.match(/RTK_VERSION\s*=\s*['"]v?([^'"]+)['"]/);
    const detectedRtkVersion = minRtkMatch?.[1] || rtkVersionMatch?.[1];
    if (!detectedRtkVersion) {
      errors.push('Could not locate MIN_RTK_VERSION or RTK_VERSION in scripts/provision-rtk.mjs.');
    } else {
      const semverMatch = detectedRtkVersion.match(/^(\d+)\.(\d+)\.(\d+)/);
      if (!semverMatch) {
        errors.push(`Invalid RTK version format in scripts/provision-rtk.mjs: ${detectedRtkVersion}`);
      } else {
        const major = Number(semverMatch[1]);
        const minor = Number(semverMatch[2]);
        if (major < 1 || (major === 1 && minor < 1)) {
          errors.push(`RTK version requirement must be >= 1.1.0; found ${detectedRtkVersion} in scripts/provision-rtk.mjs.`);
        } else {
          console.log(`RTK provisioner requirement found: ${detectedRtkVersion} (>= 1.1.0)`);
        }
      }
    }

    if (!pkg.scripts?.setup || !pkg.scripts?.status || !pkg.scripts?.test) {
      errors.push('Expected npm scripts setup, status, and test to be present.');
    }
    if (Object.keys(pkg.dependencies ?? {}).length > 0) {
      warnings.push(`Runtime npm dependencies are present (${Object.keys(pkg.dependencies).join(', ')}); review whether each is required and trusted.`);
    }
  }

  for (const warning of warnings) console.warn(`WARN: ${warning}`);
  for (const error of errors) console.error(`FAIL: ${error}`);

  if (errors.length) {
    console.error(`\nRelease preflight failed with ${errors.length} error(s) and ${warnings.length} warning(s).`);
    process.exitCode = 1;
  } else {
    console.log(`\nRelease preflight passed${warnings.length ? ` with ${warnings.length} warning(s)` : ''}.`);
  }
}

const isEntryPoint = Boolean(
  process.argv[1] &&
  (() => {
    try {
      const resolvedArg = fs.realpathSync(path.resolve(process.argv[1]));
      const resolvedSelf = fs.realpathSync(__filename);
      return process.platform === 'win32' || process.platform === 'darwin'
        ? resolvedArg.toLowerCase() === resolvedSelf.toLowerCase()
        : resolvedArg === resolvedSelf;
    } catch {
      return false;
    }
  })()
);

if (isEntryPoint) {
  runReleasePreflight();
}
