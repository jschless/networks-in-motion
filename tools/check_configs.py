#!/usr/bin/env python3
"""Parses every example config with Batfish. Needs pybatfish and a Batfish service on localhost:
    docker run -d -p 9996:9996 batfish/batfish
Usage: check_configs.py [name ...]"""
import logging, re, sys, tempfile, uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import configs
from pybatfish.client.session import Session

logging.getLogger("pybatfish").setLevel(logging.ERROR)
want = sys.argv[1:]
todo = {(f"{n}-{p}"): (c, p) for n, c in configs.load_all(ROOT).items() if not want or n in want for p in configs.NAMES if c["platforms"][p]["lines"]}
HEAD = {"ios": ["!RANCID-CONTENT-TYPE: cisco", "hostname {}"], "eos": ["!RANCID-CONTENT-TYPE: arista", "hostname {}"], "junos": ["set version 22.4R1", "set system host-name {}"]}

with tempfile.TemporaryDirectory() as d:
    cfg = Path(d) / "configs"
    cfg.mkdir()
    for key, (c, p) in todo.items():
        (cfg / f"{key}.cfg").write_text("\n".join([h.format(key) for h in HEAD[p]] + [l[0] for l in c["platforms"][p]["lines"]] + ([] if p == "junos" else ["end"])) + "\n")
    bf = Session(host="localhost")
    bf.set_network("netbook-" + uuid.uuid4().hex[:8])
    bf.init_snapshot(d, name="s")
    warn = bf.q.parseWarning().answer().frame()
    status = bf.q.fileParseStatus().answer().frame()
    bf.delete_network(bf.network)

bad = 0
seen = {}
# Batfish skips the lines inside these Catalyst 9800 blocks without a warning, so its silence proves nothing there.
SILENT = re.compile(r"(wlan|wireless|ap) ")
for _, w in warn.iterrows():
    key = w["Filename"].split("/")[-1][:-4]
    seen.setdefault(key, {})[int(w["Line"]) - 1 - len(HEAD[todo[key][1]])] = w["Comment"]
for key, (c, p) in todo.items():
    silent = False
    for i, (code, _, unparsed) in enumerate(c["platforms"][p]["lines"]):
        if not code.startswith(" "):
            silent = p == "ios" and bool(SILENT.match(code))
        w = seen.get(key, {}).get(i)
        hard = w and "unrecognized" in w.lower()
        if silent:
            if not unparsed:
                bad += 1
                print(f"FAIL {key}: {code.strip()}  [inside a block that Batfish skips, so mark it ##!]")
        elif hard and not unparsed or unparsed and not w:
            bad += 1
            print(f"{'FAIL' if hard else 'UNMARK'} {key}: {code.strip()}  [{w}]")
        elif w and not unparsed:
            print(f"  ok {key}: {code.strip()}  [{w}]")
fmt = {"ios": "CISCO_IOS", "eos": "ARISTA", "junos": "FLAT_JUNIPER"}
for _, s in status.iterrows():
    key = s["File_Name"].split("/")[-1][:-4]
    if s["File_Format"] != fmt[todo[key][1]] or s["Status"] == "FAILED":
        bad += 1
        print("FAIL", key, s["File_Format"], s["Status"])
print(f"{len(todo)} configs, {bad} problems")
sys.exit(bool(bad))
