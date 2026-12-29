"""Reads src/configs/*.txt. Shared by build.py and check_configs.py.
  title: / intro:          required, once, at the top
  == ios | junos | eos     starts a platform; all three are required
  config line ## why       a line that enters a mode may go without a why
  config line ##! why      a line Batfish can't parse, taken from vendor documentation
  == junos none: why       a platform without the feature: say what comes closest
  verify: command ## what to look for
  note: text"""
import re
from pathlib import Path

NAMES = {"ios": "IOS XE", "junos": "Junos", "eos": "Arista EOS"}
MODE = re.compile(r"^(interface|router|vlan|address-family|vrf|key|class|policy|route-map|ip access-list|line|template|neighbor-group)\b")


def load(path):
    c = {"name": path.stem, "platforms": {}}
    cur = None
    for n, raw in enumerate(path.read_text().splitlines(), 1):
        where = f"{path.name}:{n}"
        if not raw.strip():
            continue
        if m := re.match(r"(title|intro): (.+)", raw):
            c[m[1]] = m[2]
        elif m := re.match(r"== (\w+) none: (.+)$", raw):
            assert m[1] in NAMES, where
            c["platforms"][m[1]] = {"lines": [], "verify": [], "notes": [m[2]], "none": True}
        elif m := re.match(r"== (\w+)$", raw):
            assert m[1] in NAMES, where
            cur = c["platforms"].setdefault(m[1], {"lines": [], "verify": [], "notes": []})
        elif m := re.match(r"note: (.+)", raw):
            cur["notes"].append(m[1])
        else:
            m = re.match(r"(.*?)(?:\s+##(!?) (.+))?$", raw)
            code, unparsed, why = m[1], bool(m[2]), m[3]
            if code.startswith("verify: "):
                assert why, f"{where}: say what to look for"
                cur["verify"].append((code[8:], why))
            else:
                assert why or MODE.match(code.strip()), f"{where}: explain this line"
                cur["lines"].append((code, why or "", unparsed))
    assert "title" in c and "intro" in c, f"{path.name}: needs title and intro"
    assert set(c["platforms"]) == set(NAMES), f"{path.name}: needs {', '.join(NAMES)}"
    return c


def load_all(root):
    return {p.stem: load(p) for p in sorted((Path(root) / "src/configs").glob("*.txt"))}
