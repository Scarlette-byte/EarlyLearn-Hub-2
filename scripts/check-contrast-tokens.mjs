#!/usr/bin/env node
/**
 * Automated Theme Token & WCAG AA Contrast Check
 * 1. Verifies every custom theme color class (brand-*, dash-*, ui-*, status-*) used in src/ exists in tailwind.config.js.
 * 2. Verifies WCAG AA (>= 4.5:1) contrast for active/selected/button/status pairs.
 */
import fs from 'node:fs';
import path from 'node:path';

const cfgPath = path.resolve(process.cwd(), 'tailwind.config.js');
const cfg = fs.readFileSync(cfgPath, 'utf8');

const colors = {};
for (const m of cfg.matchAll(/['"]?([a-z0-9-]+)['"]?\s*:\s*['"](#[0-9a-fA-F]{6})['"]/g)) {
  colors[m[1]] = m[2];
}
// Also capture non-hex tokens like focus-ring, auth-card etc.
const definedTokens = new Set(Object.keys(colors));

function walk(dir) {
  let out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) out = out.concat(walk(p));
    else if (/\.(js|jsx)$/.test(ent.name)) out.push(p);
  }
  return out;
}

const undefinedMap = new Map();
for (const f of walk(path.resolve(process.cwd(), 'src'))) {
  const txt = fs.readFileSync(f, 'utf8');
  for (const m of txt.matchAll(/\b(?:bg|text|border|ring|from|via|to)-((?:brand|dash|ui|status)-[a-z-]+)\b/g)) {
    const tok = m[1];
    if (!definedTokens.has(tok)) {
      if (!undefinedMap.has(tok)) undefinedMap.set(tok, new Set());
      undefinedMap.get(tok).add(path.relative(process.cwd(), f).replace(/\\/g, '/'));
    }
  }
}

function luminance(hex) {
  const rgb = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function contrastRatio(hexA, hexB) {
  const l1 = luminance(hexA);
  const l2 = luminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

const pairs = [
  ['brand-forest', colors['brand-forest'], '#FFFFFF'],
  ['brand-forest-deep', colors['brand-forest-deep'], '#FFFFFF'],
  ['dash-forest', colors['dash-forest'], '#FFFFFF'],
  ['dash-burnt', colors['dash-burnt'], '#FFFFFF'],
  ['brand-leaf-deep', colors['brand-leaf-deep'], '#FFFFFF'],
  ['status-ok', colors['status-ok-bg'], colors['status-ok']],
  ['status-warn', colors['status-warn-bg'], colors['status-warn']],
  ['status-error', colors['status-error-bg'], colors['status-error']],
  ['ui-surface + ui-ink', colors['ui-surface'], colors['ui-ink']],
  ['ui-bg + ui-ink', colors['ui-bg'], colors['ui-ink']],
];

let failed = false;
if (undefinedMap.size > 0) {
  failed = true;
  console.error('Undefined theme color tokens found:');
  for (const [tok, files] of undefinedMap) {
    console.error(`  - ${tok}: ${[...files].join(', ')}`);
  }
} else {
  console.log('All custom theme color tokens in src/ are defined in tailwind.config.js.');
}

console.log('\nWCAG AA Contrast Checks (>= 4.5:1):');
for (const [label, bg, fg] of pairs) {
  if (!bg || !fg) {
    failed = true;
    console.error(`  [FAIL] ${label}: missing color hex`);
    continue;
  }
  const ratio = contrastRatio(bg, fg);
  const ok = ratio >= 4.5;
  if (!ok) failed = true;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}: ${ratio.toFixed(2)}:1 (${bg} / ${fg})`);
}

process.exit(failed ? 1 : 0);
