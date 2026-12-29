/* Shared by the OSPF figures. */
window.OspfFig = (() => {
  const { ROUTERS, LINKS, spf, cutLink, adjacency, neighbours } = OSPF;
  const RID = Object.fromEntries(ROUTERS.map((r, i) => [r, Array(4).fill(i + 1).join('.')]));
  const nodes = { R1: { x: 0.2, y: 0.5 }, R2: { x: 0.39, y: 0.2, up: 1 }, R3: { x: 0.39, y: 0.8 }, R4: { x: 0.62, y: 0.2, up: 1 }, R5: { x: 0.62, y: 0.8 }, R6: { x: 0.81, y: 0.5 } };
  const hosts = [{ id: 'A', at: 'R1', x: 0.05, y: 0.5 }, { id: 'B', at: 'R6', x: 0.95, y: 0.5 }];
  const names = a => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
  const dur = ms => (ms >= 1000 ? +(ms / 1000).toFixed(2) + ' s' : ms + ' ms');
  const port = (r, n) => 'GigabitEthernet0/' + (neighbours(LINKS, r).findIndex(x => x.to === n) + 1);
  const subnet = (r, n) => [r, n].sort().map(x => x[1]).join('');
  /* IOS-style route lines. The metric includes 1 for the destination router's loopback. */
  const routeLines = (d, cost, hops, r, age, hot) => hops.map((h, i) => {
    const head = i ? ' '.repeat(18) : `O        ${RID[d]} `;
    return { hot, text: `${head}[110/${cost + 1}] via 10.0.${subnet(r, h)}.${h[1]}, ${age}, ${port(r, h)}` };
  });

  return { ROUTERS, LINKS, spf, cutLink, adjacency, neighbours, RID, nodes, hosts, names, dur, port, subnet, routeLines };
})();
