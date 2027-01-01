# Writing a chapter

Read REQUIREMENTS.md first. It has the rules. This file has the mechanics.

## Files you own
For a chapter called NAME (its entry in `src/book.json`):

| File | What |
|---|---|
| `src/pages/NAME.html` | Text. First line is a JSON comment: `plane` (`ctl` or `data`), `title`, `short`, `blurb`, `lead`, `leaves`, `scripts` (in load order, models before figures) |
| `src/js/NAME*.js` | Models and the code that turns their events into packets. No DOM. Works in Node and as one global |
| `src/js/figs/NAME-*.js` | One file per figure. Wrapped in a block so it leaks no names. Does nothing if its figure isn't on the page |
| `src/configs/NAME-*.txt` | Annotated configs. Format is described in `tools/configs.py` |
| `test/NAME.test.js` | Tests for the model and every packet |

Everything else is shared: the kit, `wire.js`, `checks.js`, `configs.js`, `book.css`, `build.py`, `tools/`, `book.json`, other chapters. Don't edit it. If you need a change there, work around it and say what you'd change in your report.

All chapters share one page in the preview, so every `id`, global and figure name must be unique in the book. Start figure names, section ids and check ids with your chapter name or a clear short form of it, and don't use a chapter name alone as an id.

## Page
Copy the structure of `src/pages/vlans.html`. Sections: `<section id="…" data-nav="Short name"><h2>…</h2>`. Tokens:
`[[nl:lab]]` and `[[rf:lab]]` link to labs. `[[config:x]]` shows a config. `[[fig:x]]` is a figure's number, so write `figure [[fig:x]]` and `Figure [[fig:x]]. …`.

Figure skeleton: `<figure aria-labelledby="X-t">`, then `.fighead` with `id="X-set"` holding the title and controls, then `<div class="body" id="X"></div>`, then `<figcaption>`. Radios are named `X-key` and arrive in `fig.set((key, value) => …)`.

## Kit
`const fig = Kit.mount('X', { wire: true, side, tall })` returns null when the figure is absent. Otherwise:

- `fig.$('stage')` and `fig.$('set')`: elements. `fig.player.load({ duration, stops, lanes, axis, draw }, startAt)`.
  - lanes: `{ label, segs: [{ a, b, kind, text }], ticks: [t] }`. Labels fit about 6 characters. Kinds: `wait` (outline magenta), `work` (magenta), `done` (pale teal), `path` (yellow, path in use), `gap` (hatched, lost), `loop` (dashed).
  - `draw(t, playing)` redraws everything from the model for time t. Never keep state between calls.
- `fig.say(text, playing)`, `fig.table(html)`, `fig.cli(html)`, with `Kit.table(head, [{ cells, hot, sel }])` and `Kit.cli(device, command, [{ text, hot }])`. `hot` inverts a row: just changed.
- `fig.packets(list, make, scope, fallback)`: list of `{ key, text, sub }`, newest first. `make(key)` returns a packet. `scope` changes whenever the same key would mean another packet. Call it only when not playing.
- `new Kit.Topology(stage, { nodes, hosts, links, zones, onNode, onLink, onPacket: fig.choose })`. Positions are fractions of the stage. `nodes: { S1: { x, y, sw: 1, up: 1 } }`, where `sw` draws a switch, `ap` an access point, and `up` puts the badge above. `hosts: [{ id, x, y }]` with one or two characters. `links: [{ id: 'S1-S2', a, b }]`.
  - `update({ links: { id: { cost, short, cut, band, sel, block: [node] } }, nodes: { id: { badge, tone, sel } }, moving, zones })`. `cost` is any label and `short` its narrow form. `band` is yellow. Tones: `told` (magenta), `done` (teal).
  - moving: `{ kind: 'slip' | 'dot', key, from, to, p: 0..1, text, short, hollow, lost }`.
- `new Kit.Ladder(stage, ids, fig.choose, boxes)`: message ladder for two or more parties. `update(events, position, pickedKey)`, with events `{ from, to, label, short, drop, state: { id: text } }`. See `figs/adjacency.js`. ids in `boxes` are drawn as squares, or pass a map: `{ Phone: 'host', AP1: 'ap', WLC: 'sw' }`. An event with `data: true` is teal.

**Reading time.** Pass `read: true` to `Kit.mount` in every new figure. Playback then holds each sentence for about 0.17 seconds per word before the next one replaces it. So the narration must change only at events: don't put a running clock or a counter in it. Explain a repeating step in full the first time and briefly after that. If a short moment has to look longer, give the model `pace(t)`, as `figs/airtime-floor.js` does, and say so in the caption.

A figure opens on an interesting moment, never on an empty stage.

A slip hides the link label it passes. Data is teal or yellow, never magenta: don't use `ticks` for data. If a figure needs a second diagram for another mode, keep both in the stage and hide one.

## Packets
`Wire` in `src/js/wire.js` has finished encoders (`arp`, `ping`, `bpdu`, OSPF) and the parts to build others:

    Wire.udp(h, { sport, dport, name, open }, p => { … }).look('Field to highlight first')
    Wire.tcp(h, { sport, dport, name, seq, ack, flags: ['SYN'], mss }, p => { … })
    Wire.frame({ ...h, proto: 112, ttl }, p => { … })          any other IP protocol
    Wire.icmp6(h, { type, code, name }, p => { … })
    const p = new Wire.Packet(); Wire.ether(p, h, type, name)   no IP

`h` is `{ smac, dmac, tag, src, dst, ttl, tos, tosName }`. IPv6 is chosen by the address. Inside the body: `p.layer(name, summary, openByDefault)` then `p.f(field, shownValue, bytes, explanation)`. Every field needs an explanation that says why it matters. `p.patch(field, value, bytes)` fills in lengths and checksums afterward. `udpOn`, `tcpOn`, `ip4`, `ip6` and `inet` append to a packet, for tunnels. `Wire.pad(p)` pads a short frame.

Tests: `const T = require('./tshark.js')`. Collect every packet any figure can show, then `T.wellFormed(all)` and `const text = T.judge(all)`. Also check in `text` that Wireshark reads the values you meant.

Use `const has = T.has(text)` and then `has(/pattern/)`. It reports every miss at once and accepts both word orders, "Type: 3 (Name)" and "Type: Name (3)".

Check values and field names, not Wireshark's wording, which changes between versions: compare in lower case and prefer numbers. `T.judge(all, { allow: [warning], prefs: [preference] })` accepts a warning or sets a preference, each with a comment that says why.

`Auth` in `src/js/auth.js` has MD5, HMAC-MD5, RADIUS (`Auth.radius`), EAP and EAPOL (`Auth.eapol`). `test/auth.test.js` shows how to call them. List `auth` first in your page's `scripts` if you use it.

Addresses: use 10.0.0.0/8 inside, 192.0.2.0/24, 198.51.100.0/24 and 203.0.113.0/24 outside, 2001:db8::/32 for IPv6, and MACs that start 02:00:00.

## Tunnels and QoS
`Tunnel` in `src/js/tunnel.js` puts one packet inside another: `gre(p, h, { key }, p => { … })`, `greHeader` for GRE inside ESP, and `esp(p, h, { spi, seq, next, natt, opened }, p => { … })`. `h` is the outer header and the function adds the inner packet with `Wire.ip4`, `udpOn` or `tcpOn`. `opened: true` shows what the two ends see. Offer it beside the sealed packet, and don't give it to Wireshark. `espBytes(n, natt)` is the size ESP adds up to. List `tunnel` in your page's `scripts` before your own files. `test/tunnel.test.js` shows how to call all of it.

A frame's 802.1Q priority is `pcp` beside `tag`. DSCP is `tos` (the DSCP value times 4) with `tosName`.

## BGP and MPLS
`BgpWire` in `src/js/bgp-wire.js` builds every BGP message. `BgpWire.send(h, { sport, dport, seq, ack }, p => { … })` makes the frame, and inside it `open`, `keepalive`, `notification`, `refresh` and `update` append messages, several if you like. An UPDATE takes `withdrawn`, `attrs` and `routes`. `attrs` come from `BgpWire.A`: `origin`, `asPath`, `nextHop`, `med`, `localPref`, `atomic`, `aggregator`, `communities`, `extCommunities`, `largeCommunities`, `originator`, `clusterList`, `pmsi`, and `reach` and `unreach` for the families `ipv6`, `labeled`, `vpnv4`, `vpnv6` and `evpn`. Sequence and acknowledgment numbers are yours: advance them by the message sizes. Give each packet its own `sport` or `seq`, or Wireshark warns about retransmissions.

`Labels` in `src/js/labels.js` puts MPLS labels between Ethernet and IP: `Labels.frame(h, [{ label, ttl, tc, note }], p => { … })`, outermost first, then `Wire.ip4`, `udpOn` or `tcpOn` for what they carry. List `bgp-wire` or `labels` in `scripts` before your own files. `test/bgp-wire.test.js` shows how to call all of it. Wireshark shows a VNI in an EVPN route as an MPLS label, which is the VNI divided by 16.

## Wireless
Models and packets: `Radio` (`radio.js`) and `RadioPackets` (`radio-packets.js`). Drawing: `Floor` and `Band` (`floor.js`). List the ones you use in `scripts`, in that order. `test/radio.test.js` and `figs/airtime-floor.js` show how to call them.

- `Radio.rssi(from, to, walls)`, `contour`, `best(signal, width)`, `dataTime`, `ackTime`, `contend` (listen before talk, event by event). Places are `{ x, y, dbm, first }` in meters. `first` sets the band: `Radio.FIRST[2.4]`, `[5]` or `[6]`.
- `new Floor(stage, { size, walls, onMove })`, then `set({ things: { AP1: { x, y, dbm, ap: true, note } } })` when something moves and `update([{ from, to, kind: 'data' | 'ack', lost, p }])` for each moment. `kind: 'ack'` is any control or management frame. The filled area is where the sender is heard at −82 dBm, and the outline is −67 dBm. `floor.over` is an empty group for your own drawing. Multiply by `floor.k`.
- `new Band(stage, [36, 40, 44, 48])`, or `{ lo, hi, marks: [{ at, text }] }` in MHz, then `update([{ id, span: [low, high], on }])`.
- `RadioPackets.mgmt(h, type, p => { … })` for any management frame, with `ssid`, `rates`, `rsn` and `element` for its body. `open(h, etherType, name, p => { … })` for a readable data frame, `key(p, { n, … })` for EAPOL-Key, and `data` for an encrypted frame. Judge them with `T.judge(all, { link: 127, prefs: ['wlan.check_checksum:TRUE'] })`.

An AP is a diamond, a controller a rounded rectangle and a client a square. Channels and networks are named, never colored. Yellow stays reserved for the path in use.

Configs are for a Cisco Catalyst 9800 controller (IOS XE), because Juniper Mist and Arista Wi-Fi are run from the cloud. Use `== junos none:` and `== eos none:` to say in words where the same setting lives there.

## Writing
- Plain, short, active sentences. American English. Sentence case. No em dashes, no exclamation marks, no emoji, no filler. Use "they" for a person.
- Say how it fails and how you'd notice. Say what the CCIE trap is, if there is one.
- Explain an abbreviation once.
- Narration is one to three sentences about this moment, with real names and numbers from the model.
- Never claim that something was tested on a device.

## Configs
Find syntax you aren't sure about in the cEOS labs, or with WebSearch in vendor documentation. `## note` explains a line, `##! note` marks one that Batfish can't parse and that you confirmed in documentation. Never use `##!` to silence a line you haven't confirmed. If you can't confirm it, leave the line out. Batfish skips lines inside `wlan`, `wireless` and `ap` blocks without a warning, so mark every line there `##!`. The checker insists on it. `== junos none: text` is for a platform without the feature.

## Check your work
    node --test test/NAME*.test.js
    node tools/look.js NAME --out DIR        then look at the pictures and read the narration it prints
    python tools/check_configs.py CONFIG …   needs Batfish

You are done when all three are clean, you have looked at every picture at both widths, and you have read every narration sentence.

## Time and rounding

A frame can land a hair before the step it belongs to. Clamp before you divide and floor: `Math.max(0, t - start)`. `tools/look.js` reports packets with nowhere to go as problems.

## Tickets
`Ticket` (`src/js/ticket.js`) is the logic of a set of tickets and `TicketFigure` (`src/js/ticket-figure.js`) draws it. List `ticket`, `ticket-figure` in `scripts` before your own files. You write the network, the causes and the answers, and nothing else.

    const M = Ticket.make({
      causes: { trunk: { short: 'Trunk', text: 'VLAN 10 isn’t allowed on the trunk', fix: 'You add VLAN 10 to the trunk' }, … },
      tickets: ['trunk', …],            every cause once, in the order of the ticket numbers
      first: 'page',                    the test that shows the user's complaint. It opens every ticket
      words: { works: 'The page opens', fails: 'The page still doesn’t open' },     no period
      tests: { ping: { at: 'A', label: 'Ping B', cost: 1, cmd: 'ping -c 1 10.0.30.80', ask: 'You ping B …', send: ['A', 'S1'], of: cause => ({ … }) }, … } })

- `of(cause)` is the answer. `of(undefined)` is the healthy network. It returns `{ cls, res, say, out: [lines], bad, path }`. Two causes with the same `cls` can't be told apart by this test, so everything else must be the same too. `res` is the result in at most 18 characters, for a badge. `bad: true` marks output that shows a fault. `path` lists the devices that the answer proves were reached and answered, from the sender on.
- `say` states what the result means and what it doesn't prove. It never names the cause unless the output does.
- `send` is the first hop of a test that sends something. Leave it out for a `show` command.
- Costs are 1 to 5 minutes: 1 on the user's machine, 2 for logging in to a device, 3 or more for a phone call or a trip.
- `M.audit()` lists everything unfair: answers that leak more than `cls`, tests that separate nothing, causes that no test separates, a complaint that wouldn't be noticed. Your test expects `[]`.
- `TicketFigure.mount('X', M, { devices: ['A', 'S1', …], nodes, hosts, links, zones, packets: (step, cause) => [{ key, text, sub, make }] })`. `nodes`, `hosts`, `links` and `zones` are those of `Kit.Topology`. `packets` gets the finished step and the cause, or undefined once it is fixed. Show only what somebody at that place could capture.
- The figure adds its own controls. In the page, `.fighead` holds only the title.

`src/js/trouble.js` is the older, separate form of the same idea, and a good model of how to write answers.
