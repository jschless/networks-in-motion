/* Why an SVI is down: a table whose rows are switches. Not a figure, because nothing here happens over time. */
{
  const box = document.getElementById('ivr-svi');
  if (box) {
    const s = { admin: true, exists: true, link: true, carries: true, stp: true };
    const ROWS = [['exists', 'VLAN 10 exists and is active', 'show vlan brief'], ['admin', 'Vlan10 isn’t shut down', 'show ip interface brief'], ['link', 'A port that should carry it is up', 'show interfaces status'], ['carries', 'That port is in VLAN 10, or is a trunk that allows it', 'show interfaces trunk'], ['stp', 'That port is forwarding in spanning tree', 'show spanning-tree vlan 10']];
    box.innerHTML = `<table><thead><tr><th scope="col">Condition</th><th scope="col">True?</th><th scope="col">Where to look</th></tr></thead><tbody>${ROWS.map(([k, t, c]) => `<tr><th scope="row" id="ivr-svi-${k}-t">${t}</th><td><button type="button" id="ivr-svi-${k}" data-k="${k}" aria-describedby="ivr-svi-${k}-t"></button></td><td>${c}</td></tr>`).join('')}</tbody></table><p id="ivr-svi-say" aria-live="polite"></p><pre id="ivr-svi-cli" tabindex="0" aria-label="Device output"></pre>`;
    const show = () => {
      const r = Intervlan.svi(s);
      ROWS.forEach(([k]) => { const b = document.getElementById('ivr-svi-' + k); b.textContent = s[k] ? 'Yes' : 'No'; b.closest('tr').className = s[k] ? '' : 'hot'; });
      document.getElementById('ivr-svi-say').textContent = r.why;
      document.getElementById('ivr-svi-cli').innerHTML = Kit.cli('D1', 'show ip interface brief | include Interface|Vlan10', [{ text: 'Interface              IP-Address      OK? Method Status                Protocol' }, { hot: !r.up, text: `Vlan10                 10.0.10.1       YES NVRAM  ${r.status.padEnd(22)}${r.protocol}` }]) + '\n\n' +
        Kit.cli('D1', 'show ip route connected | include Vlan10', r.up ? [{ text: 'C        10.0.10.0/24 is directly connected, Vlan10' }, { text: 'L        10.0.10.1/32 is directly connected, Vlan10' }] : []);
    };
    box.addEventListener('click', e => { const b = e.target.closest('button'); if (b) { s[b.dataset.k] = !s[b.dataset.k]; show(); } });
    s.stp = false; show();
  }
}
