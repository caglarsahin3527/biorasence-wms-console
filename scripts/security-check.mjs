#!/usr/bin/env node
/**
 * CareUp / Biorasence WMS - Otomatik Güvenlik & Gizli Anahtar Denetim Betiği
 * Kullanım: npm run security:check
 *
 * Kaynak kodda sabitlenmiş (hardcoded) Supabase/Vercel anahtarlarını, parola
 * sızıntılarını, güvensiz XSS kalıplarını ve .gitignore kurallarını kontrol eder.
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const IGNORE_DIRS = new Set(['node_modules', '.next', '.git', '.impeccable', 'assets', 'public']);
const IGNORE_FILES = new Set(['package-lock.json', 'tsconfig.tsbuildinfo']);

const FORBIDDEN_PATTERNS = [
  {
    name: 'Hardcoded Supabase JWT / Anon / Service Role Key',
    regex: /eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/,
  },
  {
    name: 'Hardcoded Supabase Publishable / Secret Key',
    regex: /\bsb_(publishable|secret)_[A-Za-z0-9_-]{12,}/,
  },
  {
    name: 'Hardcoded Supabase Project URL in Source',
    regex: /https:\/\/[a-z0-9]{15,}\.supabase\.co/i,
    onlyCode: true,
  },
  {
    name: 'Hardcoded Vercel Token',
    regex: /\b(vercel_[A-Za-z0-9_-]{20,}|vcp_[A-Za-z0-9_-]{20,})\b/,
  },
  {
    name: 'Hardcoded Default Password (CareUp2026!)',
    regex: /CareUp2026!/,
  },
  {
    name: 'Unsafe React dangerouslySetInnerHTML',
    regex: /dangerouslySetInnerHTML/,
    onlySrc: true,
  },
  {
    name: 'Spoofable Role Header (x-careup-role)',
    regex: /x-careup-role|x-careup-user-id/,
    onlySrc: true,
  },
  {
    name: 'Private Key Material',
    regex: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  },
];

const findings = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    const relPath = path.relative(ROOT, fullPath).replace(/\\/g, '/');

    if (entry.isDirectory()) {
      if (IGNORE_DIRS.has(entry.name)) continue;
      walk(fullPath);
      continue;
    }

    if (IGNORE_FILES.has(entry.name)) continue;
    // Yerel .env dosyalarını taramayı atla (gitignore ile korunur)
    if (/^\.env(\..+)?$/.test(entry.name) && entry.name !== '.env.example') continue;
    // Bu tarayıcının kendi regex tanımlarını atla
    if (relPath === 'scripts/security-check.mjs') continue;

    const ext = path.extname(entry.name).toLowerCase();
    if (!['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.sql', '.md', '.env', '.example'].includes(ext) && entry.name !== '.env.example') {
      continue;
    }

    const content = fs.readFileSync(fullPath, 'utf8');
    const lines = content.split(/\r?\n/);
    const isSrc = relPath.startsWith('src/');
    const isCode = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].includes(ext);

    lines.forEach((line, idx) => {
      for (const rule of FORBIDDEN_PATTERNS) {
        if (rule.onlySrc && !isSrc) continue;
        if (rule.onlyCode && !isCode) continue;
        if (rule.regex.test(line)) {
          findings.push({
            file: relPath,
            line: idx + 1,
            rule: rule.name,
          });
        }
      }
    });
  }
}

walk(ROOT);

// .gitignore kontrolü
const gitignorePath = path.join(ROOT, '.gitignore');
if (fs.existsSync(gitignorePath)) {
  const gi = fs.readFileSync(gitignorePath, 'utf8');
  for (const required of ['.env', '.env.*', '.vercel', '*.pem', '*.key']) {
    if (!gi.includes(required)) {
      findings.push({
        file: '.gitignore',
        line: 1,
        rule: `Eksik .gitignore kuralı: ${required}`,
      });
    }
  }
} else {
  findings.push({ file: '.gitignore', line: 1, rule: '.gitignore dosyası bulunamadı' });
}

if (findings.length > 0) {
  console.error('\n[GÜVENLİK DENETİMİ BAŞARISIZ] Aşağıdaki bulgular tespit edildi:\n');
  for (const f of findings) {
    console.error(`  ✗ ${f.file}:${f.line} -> ${f.rule}`);
  }
  console.error('');
  process.exit(1);
}

console.log('\n[GÜVENLİK DENETİMİ BAŞARILI] Kaynak kodda gizli anahtar, sabit parola, başlık sahteciliği veya güvensiz XSS kalıbı bulunamadı.\n');
