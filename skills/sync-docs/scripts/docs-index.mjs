#!/usr/bin/env node
/**
 * docs-index.mjs — 扫描 docs 下的 Markdown 元数据，校验并生成文档索引。
 *
 * 用法：
 *   node docs-index.mjs [--root <repo>] [--docs <dir>] [--index <file>] [--readme <file>]
 *       [--write | --check | --missing | --check-readme] [--force] [--json]
 *
 * 契约见 skills/sync-docs/references/docs-index.md。
 * 仅使用 Node 标准库，支持 macOS / Linux / Windows。
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const MARKER = '<!-- 由 skills/sync-docs/scripts/docs-index.mjs 生成，请勿手工编辑 -->';
const MAX_SECTIONS = 8;
const MAX_INDEX_LINES = 200;
const FALLBACK = '（待补充）';

const USAGE = `用法：node docs-index.mjs [--root <repo>] [--docs <dir>] [--index <file>] [--readme <file>]
    [--write | --check | --missing | --check-readme] [--force] [--json]`;

const SCALAR_FIELDS = ['title', 'description', 'when_to_read', 'updated'];

function parseArgs(argv) {
    const opts = { root: '.', docs: 'docs', index: null, readme: 'README.md', mode: 'check-readme', force: false, json: false };
    const modes = [];
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--write' || arg === '--check' || arg === '--missing' || arg === '--check-readme') {
            modes.push(arg.slice(2));
        } else if (arg === '--force') {
            opts.force = true;
        } else if (arg === '--json') {
            opts.json = true;
        } else if (arg === '--root' || arg === '--docs' || arg === '--index' || arg === '--readme') {
            const value = argv[++i];
            if (value === undefined) throw new Error(`缺少 ${arg} 的参数值`);
            opts[arg.slice(2)] = value;
        } else if (arg === '--help' || arg === '-h') {
            opts.help = true;
        } else {
            throw new Error(`未知参数：${arg}`);
        }
    }
    if (new Set(modes).size > 1) throw new Error('--write、--check、--missing、--check-readme 只能指定一个');
    if (modes.length) opts.mode = modes[0];
    return opts;
}

function toPosix(p) {
    return p.split(path.sep).join('/');
}

function stripBom(text) {
    return text.replace(/^\uFEFF/, '');
}

// 递归收集 docs 下的 Markdown 文件，跳过隐藏项、node_modules、符号链接与索引自身。
// 目录不可读时记录 issue 并继续扫描其他目录，不静默跳过。
function scanDocs(ctx) {
    const { docsAbs, indexAbs, issues, root } = ctx;
    const files = [];
    const indexResolved = path.resolve(indexAbs);

    function walk(dir) {
        let entries;
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch (err) {
            issues.push(`${toPosix(path.relative(root, dir))}：无法读取目录（${err.code || err.message}）`);
            return;
        }
        entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        for (const entry of entries) {
            if (entry.isSymbolicLink()) continue;
            if (entry.name.startsWith('.')) continue;
            if (entry.name === 'node_modules') continue;
            const abs = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(abs);
            } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
                // 任意目录下的 index.md（不区分大小写）都是索引，不作为文档收录
                if (entry.name.toLowerCase() === 'index.md') continue;
                if (path.resolve(abs) === indexResolved) continue;
                files.push(abs);
            }
        }
    }

    walk(docsAbs);
    return files;
}

// 剥离引号外的行内注释：`#` 前必须是行首或空白；引号内的 `#` 保留。
function stripInlineComment(line) {
    let quote = null;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (quote) {
            if (quote === '"' && ch === '\\') {
                i++;
                continue;
            }
            if (ch === quote) quote = null;
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            continue;
        }
        if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
            return line.slice(0, i).trimEnd();
        }
    }
    return line.trimEnd();
}

// 解析文件开头的 frontmatter（允许 BOM）；返回原始字段与正文。
function parseFrontmatter(text) {
    const content = stripBom(text);
    const lines = content.split(/\r?\n/);
    if (!lines.length || lines[0].trim() !== '---') {
        return { data: {}, body: content, error: null };
    }
    let end = -1;
    for (let i = 1; i < lines.length; i++) {
        if (lines[i].trim() === '---') {
            end = i;
            break;
        }
    }
    if (end === -1) return { data: {}, body: content, error: '缺少结束的 ---' };

    const data = {};
    let currentKey = null;
    for (let i = 1; i < end; i++) {
        const line = stripInlineComment(lines[i]);
        if (line === '') continue;

        // 块数组项允许与键同缩进（列 0），但不能吞掉 --- 等以 - 开头的键行
        const blockItem = line.match(/^\s*-(?:\s+(.*))?$/);
        if (blockItem) {
            if (!currentKey) return { data: {}, body: content, error: `第 ${i + 1} 行：数组项缺少字段名` };
            if (!Array.isArray(data[currentKey])) {
                return { data: {}, body: content, error: `第 ${i + 1} 行：字段 ${currentKey} 不是数组` };
            }
            data[currentKey].push(parseScalar(blockItem[1] ?? ''));
            continue;
        }

        const kv = line.match(/^([A-Za-z_][A-Za-z0-9_-]*):(?:\s*(.*))?$/);
        if (!kv) return { data: {}, body: content, error: `第 ${i + 1} 行无法解析：${line.trim()}` };
        const key = kv[1];
        const raw = (kv[2] ?? '').trim();
        currentKey = key;

        if (raw === '') {
            data[key] = [];
        } else if (/^[>|][+-]?(\s|$)/.test(raw)) {
            return { data: {}, body: content, error: `第 ${i + 1} 行：不支持 YAML 块标量` };
        } else if (raw.startsWith('[')) {
            if (!raw.endsWith(']')) return { data: {}, body: content, error: `第 ${i + 1} 行：行内数组缺少 ]` };
            data[key] = splitInlineArray(raw.slice(1, -1)).map(parseScalar);
        } else {
            data[key] = parseScalar(raw);
        }
    }

    return { data, body: lines.slice(end + 1).join('\n'), error: null };
}

function parseScalar(raw) {
    const text = raw.trim();
    if (text.length >= 2) {
        const first = text[0];
        const last = text[text.length - 1];
        if (first === '"' && last === '"') {
            return text.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
        }
        if (first === "'" && last === "'") {
            return text.slice(1, -1).replace(/''/g, "'");
        }
    }
    return text;
}

function splitInlineArray(inner) {
    const parts = [];
    let current = '';
    let quote = null;
    for (const ch of inner) {
        if (quote) {
            current += ch;
            if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") {
            quote = ch;
            current += ch;
        } else if (ch === ',') {
            parts.push(current);
            current = '';
        } else {
            current += ch;
        }
    }
    parts.push(current);
    return parts.map((p) => p.trim()).filter((p) => p !== '');
}

function normalizeKeywords(value) {
    if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
    if (typeof value === 'string') {
        return value.split(/[,，]/).map((v) => v.trim()).filter(Boolean);
    }
    return [];
}

function normalizeFrontmatterMeta(data) {
    const meta = {};
    for (const field of SCALAR_FIELDS) {
        const value = data[field];
        if (value === undefined) continue;
        if (Array.isArray(value)) {
            if (value.length === 0) continue;
            throw new Error(`字段 ${field} 不能是数组`);
        }
        meta[field] = String(value).trim();
    }
    if (data.keywords !== undefined) meta.keywords = normalizeKeywords(data.keywords);
    return meta;
}

function normalizeJsonMeta(value) {
    const meta = {};
    for (const field of SCALAR_FIELDS) {
        if (typeof value[field] === 'string') meta[field] = value[field].trim();
    }
    meta.keywords = normalizeKeywords(value.keywords);
    return meta;
}

function mergeMeta(frontmatter, central) {
    const merged = {};
    for (const field of SCALAR_FIELDS) {
        merged[field] = frontmatter[field] || central[field] || '';
    }
    merged.keywords = frontmatter.keywords && frontmatter.keywords.length ? frontmatter.keywords : central.keywords || [];
    return merged;
}

function cleanHeading(text) {
    return text.replace(/[ \t]+#+[ \t]*$/, '').trim();
}

// 提取正文的一级/二级标题（ATX + setext），忽略 fenced code 内的伪标题。
// 围栏按字符与长度匹配关闭：只有同字符、长度不短于开启、且其后仅空白的行才关闭。
function extractHeadings(body) {
    const h1 = [];
    const h2 = [];
    const lines = body.split(/\r?\n/);
    let fence = null; // { char, length }

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);

        if (fence) {
            const closes =
                fenceMatch &&
                fenceMatch[1][0] === fence.char &&
                fenceMatch[1].length >= fence.length &&
                fenceMatch[2].trim() === '';
            if (closes) fence = null;
            continue;
        }
        if (fenceMatch) {
            fence = { char: fenceMatch[1][0], length: fenceMatch[1].length };
            continue;
        }

        let match = line.match(/^ {0,3}#(?!#)[ \t]+(.*)$/);
        if (match) {
            h1.push(cleanHeading(match[1]));
            continue;
        }
        match = line.match(/^ {0,3}##(?!#)[ \t]+(.*)$/);
        if (match) {
            h2.push(cleanHeading(match[1]));
            continue;
        }

        // setext：当前行是普通文本，下一行是 = / - 下划线（前后可空白，至少 1 个）
        const next = lines[i + 1];
        if (next === undefined) continue;
        const underline = next.match(/^ {0,3}(=+|-+)[ \t]*$/);
        if (!underline) continue;
        const isParagraphText =
            line.trim() !== '' &&
            !/^ {0,3}([-*+>]|\d+[.)])\s/.test(line) &&
            !/^ {4,}/.test(line);
        if (!isParagraphText) continue;

        const text = line.trim();
        if (underline[1][0] === '=') h1.push(text);
        else h2.push(text);
        i++; // 跳过下划线行
    }
    return { h1, h2 };
}

// 条目必须是仓库相对的 posix 路径，且指向 docs 内已扫描到的文档。
function entryProblem(root, docsAbs, scanned, key) {
    if (typeof key !== 'string' || key === '') return '不是字符串路径';
    if (key.includes('\\')) return '必须使用 / 作为分隔符';
    if (key.startsWith('/') || /^[A-Za-z]:/.test(key)) return '必须是仓库相对路径';
    const segments = key.split('/');
    if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) return '包含非法路径段';
    const abs = path.resolve(root, key);
    const rel = path.relative(docsAbs, abs);
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return '指向 docs 之外';
    if (!scanned.has(abs)) return '指向不存在的文档';
    return null;
}

function collectDocs(ctx, files) {
    const { root, docsAbs, issues } = ctx;
    const relRoot = (abs) => toPosix(path.relative(root, abs));
    const scanned = new Set(files.map((abs) => path.resolve(abs)));

    const jsonFile = path.join(docsAbs, '.index.json');
    const jsonRel = relRoot(jsonFile);
    let central = { summary: '', readingOrder: [], docs: new Map() };

    let jsonRaw = null;
    try {
        jsonRaw = fs.readFileSync(jsonFile, 'utf8');
    } catch (err) {
        // 读取失败与 JSON 语法错误分开报告
        if (!err || err.code !== 'ENOENT') {
            issues.push(`${jsonRel}：无法读取（${err.code || err.message}）`);
        }
    }
    if (jsonRaw !== null) {
        let parsed;
        let parsedOk = true;
        try {
            parsed = JSON.parse(stripBom(jsonRaw));
        } catch (err) {
            issues.push(`${jsonRel} 不是合法 JSON：${err.message}`);
            parsedOk = false;
        }
        if (parsedOk) {
            if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
                issues.push(`${jsonRel} 顶层必须是对象`);
            } else {
                if (typeof parsed.summary === 'string') central.summary = parsed.summary.trim();
                if (parsed.reading_order !== undefined) {
                    if (!Array.isArray(parsed.reading_order)) {
                        issues.push(`${jsonRel} 的 reading_order 必须是数组`);
                    } else {
                        for (const item of parsed.reading_order) {
                            if (typeof item !== 'string') {
                                issues.push(`${jsonRel} 的 reading_order 含非字符串条目`);
                                continue;
                            }
                            const problem = entryProblem(root, docsAbs, scanned, item);
                            if (problem) {
                                issues.push(`${jsonRel} 的 reading_order 条目「${item}」${problem}，已忽略`);
                                continue;
                            }
                            central.readingOrder.push(item);
                        }
                    }
                }
                if (parsed.docs !== undefined) {
                    if (parsed.docs === null || typeof parsed.docs !== 'object' || Array.isArray(parsed.docs)) {
                        issues.push(`${jsonRel} 的 docs 必须是对象`);
                    } else {
                        for (const [key, value] of Object.entries(parsed.docs)) {
                            const problem = entryProblem(root, docsAbs, scanned, key);
                            if (problem) {
                                issues.push(`${jsonRel} 的条目「${key}」${problem}，已忽略`);
                                continue;
                            }
                            if (value === null || typeof value !== 'object' || Array.isArray(value)) {
                                issues.push(`${jsonRel} 的条目「${key}」元数据必须是对象，已忽略`);
                                continue;
                            }
                            central.docs.set(key, normalizeJsonMeta(value));
                        }
                    }
                }
            }
        }
    }

    const docs = [];
    for (const abs of files) {
        const rel = relRoot(abs);
        let text;
        try {
            text = fs.readFileSync(abs, 'utf8');
        } catch (err) {
            issues.push(`${rel}：无法读取文件（${err.code || err.message}）`);
            continue;
        }
        const parsed = parseFrontmatter(text);
        let frontmatter = {};
        if (parsed.error) {
            issues.push(`${rel}：frontmatter 解析失败（${parsed.error}）`);
        } else {
            try {
                frontmatter = normalizeFrontmatterMeta(parsed.data);
            } catch (err) {
                issues.push(`${rel}：frontmatter 解析失败（${err.message}）`);
            }
        }
        const merged = mergeMeta(frontmatter, central.docs.get(rel) || {});
        const headings = extractHeadings(parsed.body);
        const title = merged.title || headings.h1[0] || path.basename(abs).replace(/\.md$/i, '');
        docs.push({
            abs,
            relRoot: rel,
            relDocs: toPosix(path.relative(docsAbs, abs)),
            title,
            description: merged.description,
            keywords: merged.keywords,
            whenToRead: merged.when_to_read,
            updated: merged.updated,
            sections: headings.h2
        });
    }

    return { docs, summary: central.summary, readingOrder: central.readingOrder };
}

function linkFor(ctx, doc) {
    return toPosix(path.relative(path.dirname(ctx.indexAbs), doc.abs));
}

// Markdown 链接 label 转义：先反斜杠，再方括号
function escapeLabel(text) {
    return String(text).replace(/\\/g, '\\\\').replace(/\[/g, '\\[').replace(/\]/g, '\\]');
}

function renderIndex(ctx, docs, summary, readingOrder) {
    const lines = ['# 文档索引', ''];
    if (summary) lines.push(`> ${summary}`, '');
    lines.push(MARKER, '');

    const byPath = new Map(docs.map((doc) => [doc.relRoot, doc]));
    const ordered = [];
    const seen = new Set();
    for (const rel of readingOrder) {
        if (seen.has(rel)) continue;
        seen.add(rel);
        const doc = byPath.get(rel);
        if (doc) ordered.push(doc);
    }
    if (ordered.length) {
        lines.push('## 推荐阅读顺序', '');
        ordered.forEach((doc, index) => {
            const suffix = doc.description ? ` — ${doc.description}` : '';
            lines.push(`${index + 1}. [${escapeLabel(doc.title)}](<${linkFor(ctx, doc)}>)${suffix}`);
        });
        lines.push('');
    }

    const groups = new Map();
    for (const doc of docs) {
        const dir = path.posix.dirname(doc.relDocs);
        const key = dir === '.' ? '' : dir;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(doc);
    }
    const subdirs = [...groups.keys()].filter((key) => key !== '').sort();
    const order = groups.has('') ? ['', ...subdirs] : subdirs;

    for (const dir of order) {
        lines.push(dir === '' ? '## 根目录' : `## ${dir}/`, '');
        const items = groups
            .get(dir)
            .sort((a, b) => (a.relDocs < b.relDocs ? -1 : a.relDocs > b.relDocs ? 1 : 0));
        for (const doc of items) {
            lines.push(`### [${escapeLabel(doc.relDocs)}](<${linkFor(ctx, doc)}>)`);
            lines.push(`- 摘要：${doc.description || FALLBACK}`);
            lines.push(`- 关键词：${doc.keywords.length ? doc.keywords.join(' / ') : FALLBACK}`);
            if (doc.sections.length) {
                let sectionText = doc.sections.slice(0, MAX_SECTIONS).join(' / ');
                if (doc.sections.length > MAX_SECTIONS) sectionText += ' / …';
                lines.push(`- 章节：${sectionText}`);
            }
            if (doc.whenToRead) lines.push(`- 何时读：${doc.whenToRead}`);
            if (doc.updated) lines.push(`- 更新：${doc.updated}`);
            lines.push('');
        }
    }

    return `${lines.join('\n').replace(/\n+$/, '')}\n`;
}

function countLines(content) {
    return content.replace(/\n$/, '').split('\n').length;
}

function warnIfTooLong(rendered) {
    const lines = countLines(rendered);
    if (lines > MAX_INDEX_LINES) {
        process.stderr.write(`警告：索引超过 ${MAX_INDEX_LINES} 行（${lines} 行），建议按目录拆分\n`);
    }
}

function displayPath(root, abs) {
    const rel = path.relative(root, abs);
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return toPosix(abs);
    return toPosix(rel);
}

// 读取文本：不存在返回 { content: null, error: null }；其他错误返回 error，不抛异常
function readTextFile(abs) {
    try {
        return { content: fs.readFileSync(abs, 'utf8'), error: null };
    } catch (err) {
        if (err && err.code === 'ENOENT') return { content: null, error: null };
        return { content: null, error: err };
    }
}

function isDirectorySafe(abs) {
    try {
        return fs.statSync(abs).isDirectory();
    } catch {
        return false;
    }
}

function missingList(docs) {
    return docs
        .filter((doc) => !doc.description || doc.keywords.length === 0)
        .map((doc) => doc.relRoot)
        .sort();
}

// 剥离代码围栏、行内代码与 HTML 注释，避免把其中的 `[x](y)` 当链接
function stripNonLinkText(text) {
    let out = text.replace(/<!--[\s\S]*?-->/g, ' ');
    out = out.replace(/^ {0,3}(?:`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}(?:`{3,}|~{3,})[ \t]*$/gm, ' ');
    out = out.replace(/`[^`\n]*`/g, ' ');
    return out;
}

// 提取 Markdown 链接目标（inline 与 reference），跳过图片
function extractLinkTargets(text) {
    const body = stripNonLinkText(text);
    const targets = [];
    const defs = new Map();
    const defRe = /^ {0,3}\[([^\]]+)\]:[ \t]*(<[^>]+>|[^\s]+)/gm;
    let d;
    while ((d = defRe.exec(body)) !== null) defs.set(d[1].trim().toLowerCase(), d[2]);

    const inlineRe = /\[((?:[^\[\]]|\[[^\]]*\])*)\]\(\s*(<[^>]*>|[^)\s]+)(?:\s+["'][^"']*["'])?\s*\)/g;
    let m;
    while ((m = inlineRe.exec(body)) !== null) {
        if (m.index > 0 && body[m.index - 1] === '!') continue; // 图片
        targets.push(m[2]);
    }

    const refRe = /\[((?:[^\[\]]|\[[^\]]*\])*)\]\[([^\]]*)\]/g;
    let r;
    while ((r = refRe.exec(body)) !== null) {
        if (r.index > 0 && body[r.index - 1] === '!') continue;
        const key = (r[2] || r[1]).trim().toLowerCase();
        if (defs.has(key)) targets.push(defs.get(key));
    }
    return targets;
}

// 把 README 里的链接解析为 docs 内的绝对路径；外部链接、锚点与 docs 外路径返回 null
function resolveDocLink(docsAbs, readmeAbs, raw) {
    let target = raw.trim();
    if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1).trim();
    target = target.split('#')[0].split('?')[0];
    if (target === '' || target.startsWith('/') || target.startsWith('//') || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(target)) return null;
    let decoded = target;
    try {
        decoded = decodeURIComponent(target);
    } catch {
        // 非法转义按原文处理
    }
    const abs = path.resolve(path.dirname(readmeAbs), decoded);
    const rel = path.relative(docsAbs, abs);
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    return abs;
}

function printJson(payload) {
    process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function main(argv) {
    let opts;
    try {
        opts = parseArgs(argv);
    } catch (err) {
        process.stderr.write(`错误：${err.message}\n${USAGE}\n`);
        return 1;
    }
    if (opts.help) {
        process.stdout.write(`${USAGE}\n`);
        return 0;
    }

    const root = path.resolve(opts.root);
    const docsAbs = path.resolve(root, opts.docs);
    const indexAbs = opts.index ? path.resolve(root, opts.index) : path.join(docsAbs, 'INDEX.md');
    const readmeAbs = path.resolve(root, opts.readme);
    const ctx = { root, docsAbs, indexAbs, issues: [] };

    const docsRel = displayPath(root, docsAbs);
    const indexRel = displayPath(root, indexAbs);
    const hasDocsDir = isDirectorySafe(docsAbs);
    const files = hasDocsDir ? scanDocs(ctx) : [];
    const scanIssues = [...ctx.issues];
    const indexRead = readTextFile(indexAbs);
    const current = indexRead.content;
    const indexReadError = indexRead.error;
    // 已有生成索引时，即使文档被删空也要继续校验/重写，避免失效链接永久留存
    const hasGeneratedIndex = current !== null && current.includes(MARKER);

    if (files.length === 0 && !hasGeneratedIndex && !indexReadError && opts.mode !== 'check-readme') {
        const payload = { ok: true, docs: [], missing: [], issues: [] };
        if (opts.json) {
            printJson(payload);
        } else if (opts.mode === 'check') {
            process.stderr.write(`跳过：${docsRel} 不存在或没有 Markdown 文档\n`);
        }
        return 0;
    }

    const { docs, summary, readingOrder } = collectDocs(ctx, files);
    const rendered = renderIndex(ctx, docs, summary, readingOrder);
    const missing = missingList(docs);
    const docPaths = docs.map((doc) => doc.relRoot).sort();

    if (opts.mode === 'missing') {
        if (opts.json) {
            printJson({ ok: true, docs: docPaths, missing, issues: ctx.issues });
        } else {
            if (missing.length) process.stdout.write(`${missing.join('\n')}\n`);
            for (const issue of ctx.issues) process.stderr.write(`${issue}\n`);
        }
        return 0;
    }

    if (opts.mode === 'check-readme') {
        const readmeRel = displayPath(root, readmeAbs);
        const readme = readTextFile(readmeAbs);
        // 只用目录扫描问题；frontmatter / .index.json 是 INDEX 模式的关注点
        const issues = [...scanIssues];
        const linked = new Set();
        const readmeDir = path.resolve(path.dirname(readmeAbs));
        const scopeRel = path.relative(docsAbs, readmeDir);
        const scoped = scopeRel === '' || (!scopeRel.startsWith('..') && !path.isAbsolute(scopeRel));
        const inScope = (docAbs) => {
            if (!scoped) return true;
            const rel = path.relative(readmeDir, docAbs);
            return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
        };
        if (readme.error) {
            issues.push(`${readmeRel} 无法读取（${readme.error.code || readme.error.message}）`);
        } else if (readme.content === null) {
            if (files.length === 0) return 0; // 无文档也无 README：跳过
            issues.push(`${readmeRel} 不存在`);
        } else {
            const scanned = new Set(files.map((abs) => path.resolve(abs)));
            const subReadmes = new Set(
                files
                    .map((abs) => path.resolve(abs))
                    .filter((abs) => path.basename(abs).toLowerCase() === 'readme.md' && path.resolve(path.dirname(abs)) !== path.resolve(docsAbs))
            );
            for (const raw of extractLinkTargets(readme.content)) {
                const abs = resolveDocLink(docsAbs, readmeAbs, raw);
                if (!abs) continue;
                if (scanned.has(abs)) {
                    linked.add(abs);
                    if (subReadmes.has(abs)) {
                        // 链接子目录 README 视为覆盖该子树
                        for (const doc of docs) {
                            const rel = path.relative(path.dirname(abs), doc.abs);
                            if (rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)) linked.add(path.resolve(doc.abs));
                        }
                    }
                } else if (path.basename(abs).toLowerCase() === 'index.md' || isDirectorySafe(abs)) {
                    continue;
                } else if (fs.existsSync(abs)) {
                    continue; // docs 内已存在的非 Markdown 资源
                } else {
                    issues.push(`${readmeRel} 的链接「${raw}」指向不存在的文档`);
                }
            }
        }
        const selfAbs = path.resolve(readmeAbs);
        const notInReadme = docs
            .filter((doc) => inScope(doc.abs) && path.resolve(doc.abs) !== selfAbs && !linked.has(path.resolve(doc.abs)))
            .map((doc) => doc.relRoot)
            .sort();
        for (const rel of notInReadme) issues.push(`${rel}：未出现在 ${readmeRel} 的文档导航中`);
        const ok = issues.length === 0;
        if (opts.json) {
            printJson({ ok, docs: docPaths, missing: notInReadme, issues });
        } else {
            for (const issue of issues) process.stderr.write(`${issue}\n`);
        }
        return ok ? 0 : 1;
    }

    if (opts.mode === 'write') {
        // 现有索引读不出来时拒绝覆盖，避免用空索引清空内容
        if (indexReadError) {
            const message = `${indexRel} 无法读取（${indexReadError.code || indexReadError.message}），拒绝覆盖`;
            if (opts.json) {
                printJson({ ok: false, docs: docPaths, missing, issues: [...ctx.issues, message] });
            } else {
                process.stderr.write(`拒绝写入：${message}\n`);
            }
            return 1;
        }
        if (current !== null && !current.includes(MARKER) && !opts.force) {
            const message = `${indexRel} 已存在且不含生成标记，拒绝覆盖（如需覆盖请加 --force）`;
            if (opts.json) {
                printJson({ ok: false, docs: docPaths, missing, issues: [...ctx.issues, message] });
            } else {
                process.stderr.write(`拒绝写入：${message}\n`);
            }
            return 1;
        }
        fs.mkdirSync(path.dirname(indexAbs), { recursive: true });
        fs.writeFileSync(indexAbs, rendered);
        if (opts.json) {
            warnIfTooLong(rendered);
            printJson({ ok: true, docs: docPaths, missing, issues: ctx.issues });
        } else {
            process.stdout.write(`已生成 ${indexRel}\n`);
            warnIfTooLong(rendered);
            for (const issue of ctx.issues) process.stderr.write(`${issue}\n`);
        }
        return 0;
    }

    // --check（默认）
    const issues = [...ctx.issues];
    for (const rel of missing) issues.push(`${rel}：缺少 description 或 keywords`);
    if (indexReadError) {
        issues.push(`${indexRel} 无法读取（${indexReadError.code || indexReadError.message}），无法校验`);
    } else if (current === null) {
        issues.push(`${indexRel} 不存在，请运行 --write 生成`);
    } else if (!current.includes(MARKER)) {
        issues.push(`${indexRel} 缺少生成标记，拒绝自动维护`);
    } else if (current.replace(/\r\n/g, '\n') !== rendered) {
        // 换行符差异（如编辑器转 CRLF）不算索引过期
        issues.push(`${indexRel} 与重新渲染结果不一致，请运行 --write`);
    }
    const ok = issues.length === 0;
    if (opts.json) {
        warnIfTooLong(rendered);
        printJson({ ok, docs: docPaths, missing, issues });
    } else {
        for (const issue of issues) process.stderr.write(`${issue}\n`);
        warnIfTooLong(rendered);
    }
    return ok ? 0 : 1;
}

process.exitCode = main(process.argv.slice(2));
