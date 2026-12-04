#!/usr/bin/env python3
"""i18n check for Ember. English strings are the keys (src/lib/i18n.tsx); src/lib/zh.ts is the Chinese dictionary.

Fails (exit 1) when:
  - a literal t('…') key used in src/ has no entry in zh.ts
  - a translation's {placeholders} differ from its key's
  - zh.ts defines the same key twice (the later one silently wins in JS)
  - a key or a translation contains an em dash (house style: write two sentences, or use a colon, comma or parentheses)
Reports (does not fail): unused zh.ts keys, and dynamic t(expr) calls it cannot verify.

Usage: python3 i18n_check.py [--unused] [--dynamic]
"""
import glob
import os
import re
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
ZH = os.path.join(ROOT, 'src', 'lib', 'zh.ts')
SKIP = {os.path.join('src', 'lib', 'zh.ts'), os.path.join('src', 'lib', 'i18n.tsx')}
ESC = {'n': '\n', 't': '\t', 'r': '\r', '\\': '\\', "'": "'", '"': '"', '`': '`', '0': '\0'}


def read_literal(src, i):
    """Parse a JS string literal starting at src[i] (a quote). Returns (value, index_after) or (None, i)."""
    q = src[i]
    if q not in '\'"`':
        return None, i
    out, j, n = [], i + 1, len(src)
    while j < n:
        c = src[j]
        if c == '\\' and j + 1 < n:
            nx = src[j + 1]
            if nx == 'u' and j + 5 < n and re.fullmatch(r'[0-9a-fA-F]{4}', src[j + 2:j + 6]):
                out.append(chr(int(src[j + 2:j + 6], 16)))
                j += 6
                continue
            if nx == '\n':
                j += 2
                continue
            out.append(ESC.get(nx, nx))
            j += 2
            continue
        if c == q:
            return ''.join(out), j + 1
        if q == '`' and c == '$' and j + 1 < n and src[j + 1] == '{':
            return None, i  # template with interpolation: not a static key
        if c == '\n' and q != '`':
            return None, i
        out.append(c)
        j += 1
    return None, i


def skip_ws_comments(src, i):
    n = len(src)
    while i < n:
        if src[i].isspace():
            i += 1
        elif src.startswith('//', i):
            e = src.find('\n', i)
            i = n if e < 0 else e + 1
        elif src.startswith('/*', i):
            e = src.find('*/', i)
            i = n if e < 0 else e + 2
        else:
            break
    return i


def load_zh():
    src = open(ZH, encoding='utf-8').read()
    start = src.index('{', src.index('export const ZH'))
    i, entries, dups = start + 1, {}, []
    while True:
        i = skip_ws_comments(src, i)
        if i >= len(src) or src[i] == '}':
            break
        key, j = read_literal(src, i)
        if key is None:
            line = src.count('\n', 0, i) + 1
            sys.exit(f'zh.ts:{line}: expected a quoted key, found {src[i:i + 40]!r}')
        j = skip_ws_comments(src, j)
        if src[j] != ':':
            line = src.count('\n', 0, j) + 1
            sys.exit(f'zh.ts:{line}: expected ":" after key {key[:50]!r}')
        j = skip_ws_comments(src, j + 1)
        val, k = read_literal(src, j)
        if val is None:
            line = src.count('\n', 0, j) + 1
            sys.exit(f'zh.ts:{line}: expected a quoted value for key {key[:50]!r}')
        line = src.count('\n', 0, i) + 1
        if key in entries:
            dups.append((key, entries[key][1], line))
        entries[key] = (val, line)
        i = skip_ws_comments(src, k)
        if i < len(src) and src[i] == ',':
            i += 1
    return entries, dups


CALL = re.compile(r'(?<![\w.$])t\(\s*')


def scan_sources():
    used, dynamic = {}, []
    files = sorted(glob.glob(os.path.join(ROOT, 'src', '**', '*.ts'), recursive=True) + glob.glob(os.path.join(ROOT, 'src', '**', '*.tsx'), recursive=True))
    for f in files:
        rel = os.path.relpath(f, ROOT)
        if rel in SKIP:
            continue
        src = open(f, encoding='utf-8').read()
        for m in CALL.finditer(src):
            i = m.end()
            line = src.count('\n', 0, m.start()) + 1
            if i >= len(src):
                continue
            key, j = read_literal(src, i)
            if key is None:
                dynamic.append((rel, line, src[m.start():m.start() + 70].split('\n')[0]))
                continue
            j = skip_ws_comments(src, j)
            if j < len(src) and src[j] in ',)':
                used.setdefault(key, (rel, line))
            else:
                dynamic.append((rel, line, src[m.start():m.start() + 70].split('\n')[0]))
    return used, dynamic, len(files)


PH = re.compile(r'\{([A-Za-z_][A-Za-z0-9_]*)\}')


def main():
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')  # Windows consoles default to cp1252 when output is piped
    except Exception:
        pass
    show_unused, show_dynamic = '--unused' in sys.argv, '--dynamic' in sys.argv
    zh, dups = load_zh()
    used, dynamic, nfiles = scan_sources()
    missing = [(k, w) for k, w in used.items() if k not in zh and not k.endswith('-suffix')]
    mismatch = []
    for k, (v, line) in zh.items():
        a, b = set(PH.findall(k)), set(PH.findall(v))
        if a != b:
            mismatch.append((k, line, sorted(a - b), sorted(b - a)))
    # An empty value is deliberate when the word moves to the other side in Chinese: 'in': '' pairs with 'in-suffix': '后'.
    empty = [(k, line) for k, (v, line) in zh.items() if not v.strip() and not k.endswith('-suffix') and (k + '-suffix') not in zh]
    unused = [k for k in zh if k not in used]
    # House style: no em dashes in copy. Keys mirror the English UI strings, values are what Chinese readers see.
    dashed = [(k, line, 'key' if '\u2014' in k else 'value') for k, (v, line) in zh.items() if '\u2014' in k or '\u2014' in v]

    print(f'i18n: {len(zh)} zh keys · {len(used)} literal t() keys in {nfiles} files · {len(dynamic)} dynamic calls')
    for k, (rel, line) in sorted(missing, key=lambda x: x[1]):
        print(f'  MISSING  {rel}:{line}  {k!r}')
    for k, line, lost, extra in mismatch:
        print(f'  PLACEHOLDER  zh.ts:{line}  {k[:70]!r}  missing-in-zh={lost} extra-in-zh={extra}')
    for k, first, second in dups:
        print(f'  DUPLICATE  zh.ts:{first} and zh.ts:{second}  {k[:70]!r}')
    for k, line, where in dashed:
        print(f'  EM-DASH  zh.ts:{line}  in the {where}  {k[:70]!r}')
    for k, line in empty:
        print(f'  EMPTY  zh.ts:{line}  {k[:70]!r}')
    if show_dynamic:
        for rel, line, snip in dynamic:
            print(f'  dynamic  {rel}:{line}  {snip}')
    if show_unused:
        for k in unused:
            print(f'  unused  zh.ts:{zh[k][1]}  {k[:90]!r}')
    else:
        print(f'  ({len(unused)} zh keys have no literal t() caller - may be reached via dynamic t(expr); --unused to list)')
    bad = len(missing) + len(mismatch) + len(dups) + len(empty) + len(dashed)
    print('i18n OK' if not bad else f'i18n FAILED: {len(missing)} missing · {len(mismatch)} placeholder · {len(dups)} duplicate · {len(empty)} empty · {len(dashed)} em-dash')
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
