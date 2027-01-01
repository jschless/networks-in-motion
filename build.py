#!/usr/bin/env python3
"""Builds the book. No dependencies.
site/     one HTML file per chapter, for GitHub Pages
preview/  every chapter in one file, for hosts that can't link between pages
src/book.json lists the chapters in order, by part. A chapter with no page yet is skipped. A page in src/pages starts with a JSON comment.
[[nl:x]] and [[rf:x]] link to lab repos, [[config:x]] shows src/configs/x.txt,
[[fig:x]] is the number of the figure whose body has id x.
build.py --only NAME --out DIR builds one chapter by itself, for an author at work."""
import html, json, re, shutil, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "tools"))
import configs

PARTS = json.loads((ROOT / "src/book.json").read_text())
ORDER = ["index"] + [c for p in PARTS for c in p["chapters"] if (ROOT / f"src/pages/{c}.html").exists()]
FIGS = {}
for n, c in enumerate(ORDER):
    for k, f in enumerate(re.findall(r'<div class="body" id="([\w-]+)"', (ROOT / f"src/pages/{c}.html").read_text()), 1):
        assert f not in FIGS, f"two figures are called {f}"
        FIGS[f] = f"{n}.{k}"
BOOK = "Networks in motion"
BASE = ["wire", "kit"]  # then each page's own "scripts", in order, then checks and configs
FONTS = "https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible+Mono:wght@400;600&family=Atkinson+Hyperlegible+Next:wght@400;600;700;800&display=swap"
KEY = """<div class="key" role="note" aria-label="How to read the figures">
<span><svg viewBox="0 0 34 20" class="slip"><rect x="1" y="1" width="32" height="18" rx="3"/><text x="17" y="14.5">Msg</text></svg>Control message</span>
<span><svg viewBox="0 0 34 20"><circle class="dot" cx="17" cy="10" r="7"/></svg>Data</span>
<span><svg viewBox="0 0 34 20"><rect width="34" height="20" style="fill:var(--path)"/><path class="link" d="M0 10h34"/></svg>Path in use</span>
<span><svg viewBox="0 0 34 20" class="bars"><path class="link" d="M0 10h34"/><line x1="17" y1="1" x2="17" y2="19"/></svg>Blocked on purpose</span>
<span><svg viewBox="0 0 34 20"><path class="link cut" d="M0 10h34"/><path class="cross" d="M11 4l12 12M23 4L11 16"/></svg>Failed or dropped</span>
<span>Click a device, a link or a packet to look closer.</span></div>"""
HATCH = """<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs><pattern id="hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" style="fill:var(--bg)"/><line x1="0" y1="0" x2="0" y2="7" style="stroke:var(--soft);stroke-width:2.5"/></pattern></defs></svg>"""
LABS = {"nl": "https://github.com/jschless/networkingLabs/tree/main/labs/%s", "rf": "https://github.com/jschless/routeforge/blob/main/docs/tutorial/%s.md"}


def config(name):
    """Annotated configuration, one panel per platform."""
    c = configs.load(ROOT / f"src/configs/{name}.txt")
    tabs = "".join(f'<label><input type="radio" name="cfg-{name}" value="{p}"{" checked" if p == "ios" else ""}><span>{t}</span></label>' for p, t in configs.NAMES.items())
    panels = ""
    for p, t in configs.NAMES.items():
        d = c["platforms"][p]
        row = lambda code, why, cls="": f'<div class="cl{cls}"><code>{html.escape(code)}</code><span>{html.escape(why)}</span></div>'
        body = f'<div class="lines">{"".join(row(a, b) for a, b, _ in d["lines"])}</div>' if d["lines"] else ""
        notes = "".join(f"<p>{html.escape(n)}</p>" for n in d["notes"])
        if odd := [a.strip() for a, _, u in d["lines"] if u]:
            notes += f'<p>Not checked by the config parser: {", ".join(f"<code>{html.escape(x)}</code>" for x in odd)}.</p>'
        if d.get("none"):
            panels += f'<div class="panel" data-os="{p}"><h4 class="os">{t}</h4>{notes}</div>'
            continue
        check = f'<h4>{"Check it" if d["lines"] else "Commands"}</h4><div class="lines">{"".join(row(a, b) for a, b in d["verify"])}</div>'
        panels += f'<div class="panel" data-os="{p}"><h4 class="os">{t}</h4>{body}{notes}{check}</div>'
    copy = '<button type="button" class="copy">Copy</button>' if c["platforms"]["ios"]["lines"] else ""
    return f'''<div class="cfg" role="group" aria-labelledby="cfg-{name}-t"><div class="fighead"><h3 id="cfg-{name}-t">{html.escape(c["title"])} <small>{html.escape(c["intro"])}</small></h3>
<fieldset><legend>Platform</legend><div class="seg-ctl">{tabs}</div></fieldset>{copy}</div>{panels}</div>'''


def load(name):
    text = (ROOT / "src/pages" / f"{name}.html").read_text()
    meta, body = re.match(r"<!--(\{.*?\})-->\n(.*)", text, re.S).groups()
    def lab(m):
        label = m[2] if m[1] == "nl" else "routeforge " + re.sub(r"^lab(\d+).*", r"lab \1", m[2])
        return f'<a href="{LABS[m[1]] % m[2]}">{label}</a>'
    body = re.sub(r"\[\[(nl|rf):([\w-]+)\]\]", lab, body)
    body = re.sub(r"\[\[config:([\w-]+)\]\]", lambda m: config(m[1]), body)
    page = {"scripts": [], **json.loads(meta), "name": name, "body": body}
    for k in ("lead", "leaves", "body"):
        page[k] = re.sub(r"\[\[fig:([\w-]+)\]\]", lambda m: FIGS[m[1]], page.get(k, ""))
    return page


def inner(page, pages):
    i = ORDER.index(page["name"])
    around = [(pages[j], w) for j, w in ((i - 1, "Back"), (i + 1, "Next")) if 0 <= j < len(ORDER)]
    sections = re.findall(r'<section id="([\w-]+)" data-nav="([^"]+)"', page["body"])
    nav = "".join(f'<a href="#{a}">{html.escape(t)}</a>' for a, t in sections)
    home = f'<b><a href="index.html">{BOOK}</a></b>' if i else f"<b>{BOOK}</b>"
    links = "".join(f'<a href="{p["name"]}.html">{w}: {html.escape(p["short"])}</a>' for p, w in around)
    if i:
        body = (KEY if 'class="body"' in page["body"] else "") + page["body"]
    else:
        by = {p["name"]: p for p in pages}
        item = lambda c: f'<li><a class="{by[c]["plane"]}" href="{c}.html"><i>{ORDER.index(c)}</i>{html.escape(by[c]["short"])}</a></li>'
        toc = "".join(f'<div><h2>{part["part"]}</h2><ol>{"".join(item(c) for c in part["chapters"] if c in by)}</ol></div>' for part in PARTS if any(c in by for c in part["chapters"]))
        toc = f'<div class="toc">{toc}</div>'
        body = page["body"].replace("{{toc}}", toc)
    leaves = f'<footer class="band"><h3>What the figures leave out</h3><p style="margin-top:8px">{page["leaves"]}</p></footer>' if page.get("leaves") else ""
    return f'''<header class="band {page["plane"]}"><nav class="top" aria-label="Page">{home}{nav}</nav>
<h1>{html.escape(page["title"])}</h1><p>{page["lead"]}</p></header>
<main class="band">{body}
<nav class="next" aria-label="Chapters">{links}</nav></main>{leaves}'''


def bank(pages):
    """Every question of the book that stands on its own, for the review page."""
    by, part = {p["name"]: p for p in pages}, {c: k for k, x in enumerate(PARTS) for c in x["chapters"]}
    plain = lambda t: html.unescape(re.sub("<[^>]+>", "", t)).strip()
    out = []
    for p in pages:
        at = [(m.start(), m[1]) for m in re.finditer(r'<section id="([\w-]+)"', p["body"])]
        for m in re.finditer(r'<div class="check">(.*?)</output>', p["body"], re.S):
            q = re.search(r"<(h\d|p)\b[^>]*>(.*?)</\1>", m[1], re.S)[2]
            a = [[plain(t), html.unescape(re.search(r'data-why="(.*?)"', x, re.S)[1]), int("data-ok" in x)] for x, t in re.findall(r"<button([^>]*)>(.*?)</button>", m[1], re.S)]
            assert sum(x[2] for x in a) == 1, f'{p["name"]}: {q}'
            where = [s for i, s in at if i < m.start()][-1]
            out.append({"q": plain(q), "a": a, "part": part[p["name"]], "at": [[p["short"], p["name"], where]]})
    for x in json.loads((ROOT / "src/review.json").read_text()):
        a = [[y["text"], y["why"], int(y.get("ok", False))] for y in x["a"]]
        assert sum(y[2] for y in a) == 1, x["q"]
        out.append({"q": x["q"], "a": a, "part": -1, "at": [[by[c]["short"], c, c] for c in x["chapters"]]})
    used = sorted({x["part"] for x in out if x["part"] >= 0})
    return "const BANK = " + json.dumps({"parts": {k: PARTS[k]["part"] for k in used}, "questions": out}, ensure_ascii=False, separators=(",", ":")) + ";\n"


def shell(title, desc, body, wanted, extra=""):
    names = list(dict.fromkeys(BASE + wanted + ["checks", "configs"]))
    for s in names:
        assert s == "bank" or (ROOT / "src/js" / f"{s}.js").exists(), f"no script {s}"
    scripts = "".join(f'<script src="js/{s}.js"></script>\n' for s in names)
    return f'''<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<title>{html.escape(title)}</title>
<meta name="{'claude:search' if extra else 'description'}" content="{html.escape(desc)}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="{FONTS}">
<link rel="stylesheet" href="css/book.css"></head><body>
{HATCH}
{body}
{scripts}{extra}</body></html>
'''


ROUTER = """<script>
/* Preview only: show one chapter at a time, chosen by the hash. */
{ const pages = [...document.querySelectorAll('.page')];
  const go = () => { const t = document.getElementById(location.hash.slice(1)), p = t?.closest('.page') || pages[0]; pages.forEach(x => (x.hidden = x !== p)); t && t !== p ? t.scrollIntoView() : scrollTo(0, 0); };
  addEventListener('hashchange', go); go(); }
</script>
"""


def only(name, out):
    page = load(name)
    assert name in ORDER, f"{name} is not in src/book.json"
    pages = [page if n == name else {"name": n, "short": n, "title": n, "plane": "ctl"} for n in ORDER]
    out = Path(out)
    for sub in ("css", "js"):
        shutil.copytree(ROOT / "src" / sub, out / sub, dirs_exist_ok=True)
    if "bank" in page["scripts"]:
        (out / "js/bank.js").write_text(bank([load(n) for n in ORDER if n != "index"]))
    body = inner(page, pages)
    ids = re.findall(r'\bid="([^"]+)"', body)
    assert len(ids) == len(set(ids)), [i for i in ids if ids.count(i) > 1]
    (out / f"{name}.html").write_text(shell(page["title"], page["lead"], body, page["scripts"]))
    print(out / f"{name}.html")


def main():
    pages = [load(n) for n in ORDER]
    for out in ("site", "preview"):
        d = ROOT / out
        shutil.rmtree(d, ignore_errors=True)
        d.mkdir()
        for sub in ("css", "js"):
            shutil.copytree(ROOT / "src" / sub, d / sub)
        (d / "js/bank.js").write_text(bank(pages[1:]))
    for p in pages:
        title = BOOK if p["name"] == "index" else f'{p["title"]} | {BOOK}'
        (ROOT / "site" / f'{p["name"]}.html').write_text(shell(title, re.sub("<.*?>", "", p["lead"]), inner(p, pages), p["scripts"]))
    (ROOT / "site/.nojekyll").write_text("")
    body = "\n".join(f'<div class="page" id="{p["name"]}">{inner(p, pages)}</div>' for p in pages)
    body = re.sub(r'href="([\w-]+)\.html"', r'href="#\1"', body)
    ids = re.findall(r'\bid="([^"]+)"', body)
    assert len(ids) == len(set(ids)), [i for i in ids if ids.count(i) > 1]
    desc = "An interactive networking textbook at CCNP and CCIE level: packet forwarding, VLANs, spanning tree, EtherChannel and MLAG, inter-VLAN routing, HSRP and VRRP, static routes, DHCP, IPv6, ACLs, NAT, NTP, syslog, SNMP, NetFlow, TACACS+, 802.1X, ISE, port security, control plane policing, firewalls, Wi-Fi radio planning, airtime, WPA2 and WPA3, wireless controllers and CAPWAP, roaming, OSPF, EIGRP, redistribution and policy-based routing, QoS, GRE and IPsec, DMVPN, multicast, BGP sessions, path selection, policy and communities, route reflectors, IS-IS, MPLS and LDP, L3VPN and VRFs, VXLAN and EVPN, YANG, NETCONF and RESTCONF, Ansible and Python automation, SD-WAN, SD-Access and LISP, OSPFv3 and IPv6 routing, NAT64, MACsec, DNS, IP SLA, campus design, troubleshooting. Readers play protocol events on animated diagrams, change links, priorities and costs, and open any packet to its fields and bytes. Magenta and teal chapter headers on white. Also: routing simulator, spanning tree visualization, network explainer."
    (ROOT / "preview/index.html").write_text(shell(BOOK, desc, body, [s for p in pages for s in p["scripts"]], ROUTER))
    print(len(pages), "pages")


if "--only" in sys.argv:
    only(sys.argv[sys.argv.index("--only") + 1], sys.argv[sys.argv.index("--out") + 1])
else:
    main()
