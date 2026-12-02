"""Make the static, subset fonts Golda's pictures and documents use.

python subset.py <downloads dir> <out dir> [extra-chars.txt]
Each Noto variable font is instanced at the weights we draw with (400, 700;
width 100) and cut to the characters our languages need. CJK fonts keep the
common set of their national standard: GB2312 level 1 (zh), JIS X 0208
level 1 + kana (ja), KS X 1001 Hangul (ko), plus every character of our fixed
words (extra-chars.txt).
"""
import sys, os
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools import subset

src, out = sys.argv[1], sys.argv[2]
extra = open(sys.argv[3], encoding='utf-8').read() if len(sys.argv) > 3 else ''
os.makedirs(out, exist_ok=True)

def rng(a, b):
    return set(range(a, b + 1))

COMMON = rng(0x20, 0x7E) | rng(0xA0, 0xFF) | rng(0x2000, 0x206F) | {0x20AC, 0x20AA, 0x2116, 0x2122, 0x2212, 0x25CC}

def gb2312_level1():
    s = set()
    for hi in range(0xB0, 0xD8):
        for lo in range(0xA1, 0xFF):
            try:
                s.add(ord(bytes([hi, lo]).decode('gb2312')))
            except Exception:
                pass
    return s

def jis_level1():
    s = set()
    for hi in range(0xB0, 0xD0):   # rows 16-47 in EUC-JP
        for lo in range(0xA1, 0xFF):
            try:
                s.add(ord(bytes([hi, lo]).decode('euc_jp')))
            except Exception:
                pass
    return s

def ksx1001_hangul():
    s = set()
    for cp in range(0xAC00, 0xD7A4):
        try:
            if len(chr(cp).encode('euc_kr')) == 2: s.add(cp)
        except Exception:
            pass
    return s

CJK_PUNCT = rng(0x3000, 0x303F) | rng(0xFF00, 0xFFEF) | rng(0x2E80, 0x2E80) | {0x30FB, 0x30FC}
extra_cps = {ord(c) for c in extra if ord(c) > 0x7F}

PLAN = [
    # (source, out name, axes, unicodes, keep layout)
    ('NotoSans-VF.ttf', 'NotoSans-400.ttf', {'wght': 400, 'wdth': 100}, COMMON | rng(0x100, 0x24F) | rng(0x370, 0x3FF) | rng(0x400, 0x52F)),
    ('NotoSans-VF.ttf', 'NotoSans-700.ttf', {'wght': 700, 'wdth': 100}, COMMON | rng(0x100, 0x24F) | rng(0x370, 0x3FF) | rng(0x400, 0x52F)),
    ('NotoSans-VF.ttf', 'NotoSansCondensed-700.ttf', {'wght': 700, 'wdth': 62.5}, COMMON | rng(0x100, 0x24F) | rng(0x370, 0x3FF) | rng(0x400, 0x52F)),
    ('NotoSansArabic-VF.ttf', 'NotoSansArabic-400.ttf', {'wght': 400, 'wdth': 100}, COMMON | rng(0x600, 0x6FF) | rng(0x750, 0x77F) | rng(0xFB50, 0xFDFF) | rng(0xFE70, 0xFEFF)),
    ('NotoSansArabic-VF.ttf', 'NotoSansArabic-700.ttf', {'wght': 700, 'wdth': 100}, COMMON | rng(0x600, 0x6FF) | rng(0x750, 0x77F) | rng(0xFB50, 0xFDFF) | rng(0xFE70, 0xFEFF)),
    ('NotoSansEthiopic-VF.ttf', 'NotoSansEthiopic-400.ttf', {'wght': 400, 'wdth': 100}, COMMON | rng(0x1200, 0x139F)),
    ('NotoSansEthiopic-VF.ttf', 'NotoSansEthiopic-700.ttf', {'wght': 700, 'wdth': 100}, COMMON | rng(0x1200, 0x139F)),
    ('NotoSansDevanagari-VF.ttf', 'NotoSansDevanagari-400.ttf', {'wght': 400, 'wdth': 100}, COMMON | rng(0x900, 0x97F) | rng(0xA8E0, 0xA8FF)),
    ('NotoSansDevanagari-VF.ttf', 'NotoSansDevanagari-700.ttf', {'wght': 700, 'wdth': 100}, COMMON | rng(0x900, 0x97F) | rng(0xA8E0, 0xA8FF)),
]
HAN = rng(0x4E00, 0x9FFF) | rng(0x3400, 0x4DBF)
HANGUL = rng(0xAC00, 0xD7A3) | rng(0x3130, 0x318F)
SC = COMMON | CJK_PUNCT | gb2312_level1() | (extra_cps & HAN)
JP = COMMON | CJK_PUNCT | rng(0x3040, 0x30FF) | rng(0x31F0, 0x31FF) | jis_level1() | (extra_cps & (HAN | rng(0x3040, 0x30FF)))
KR = COMMON | CJK_PUNCT | rng(0x3130, 0x318F) | ksx1001_hangul() | (extra_cps & HANGUL)
for w in (400, 700):
    PLAN.append(('NotoSansSC-VF.ttf', f'NotoSansSC-{w}.ttf', {'wght': w}, SC))
    PLAN.append(('NotoSansJP-VF.ttf', f'NotoSansJP-{w}.ttf', {'wght': w}, JP))
    PLAN.append(('NotoSansKR-VF.ttf', f'NotoSansKR-{w}.ttf', {'wght': w}, KR))

only = os.environ.get('ONLY')
for srcname, name, axes, cps in PLAN:
    if only and only not in name:
        continue
    f = TTFont(os.path.join(src, srcname))
    f = instancer.instantiateVariableFont(f, axes, updateFontNames=False)
    opts = subset.Options()
    opts.layout_features = ['*']
    opts.name_IDs = ['*']
    opts.name_languages = ['*']
    opts.notdef_outline = True
    opts.hinting = False
    opts.drop_tables += ['DSIG', 'STAT', 'MVAR', 'HVAR']
    sub = subset.Subsetter(opts)
    have = set(f.getBestCmap())
    sub.populate(unicodes=sorted(cps & have))
    sub.subset(f)
    # Name the family plainly, so the drawing code asks for it by one name.
    fam = name.rsplit('-', 1)[0].replace('Condensed', ' Condensed').replace('NotoSans', 'Noto Sans ').replace('  ', ' ').strip()
    fam = {'Noto Sans': 'Noto Sans', 'Noto Sans  Condensed': 'Noto Sans Condensed'}.get(fam, fam)
    nm = f['name']
    for rec in list(nm.names):
        if rec.nameID in (1, 16):
            rec.string = fam
        if rec.nameID in (2, 17):
            rec.string = 'Bold' if axes['wght'] >= 700 else 'Regular'
    f['OS/2'].usWeightClass = int(axes['wght'])
    if 'wdth' in axes:
        f['OS/2'].usWidthClass = 5
    f.save(os.path.join(out, name))
    print(name, fam, os.path.getsize(os.path.join(out, name)), len(f.getBestCmap()))
