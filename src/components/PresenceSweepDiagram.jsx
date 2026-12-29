import React from 'react';

// Node 1 crashes: its clients' presence entries are no longer refreshed and
// expire. The sweep of another node removes them and publishes their leaves,
// which reach the subscribers on every node.

const C = {
  bg: '#17171b',
  node: '#5bef7b',
  dead: '#ef5b5b',
  redis: '#f5c451',
  call: '#5b8def',
  leave: '#ef9a5b',
  muted: '#888',
  text: '#ccc',
  slot: '#23242b',
};

const font = 'system-ui, sans-serif';

export default function PresenceSweepDiagram() {
  const entries = [
    { y: 92, label: 'client A', expired: true },
    { y: 118, label: 'client B', expired: true },
    { y: 144, label: 'client C', expired: false },
  ];
  return (
    <svg
      viewBox="0 0 720 236"
      xmlns="http://www.w3.org/2000/svg"
      style={{ width: '100%', height: 'auto', borderRadius: '10px', backgroundColor: C.bg, margin: '1.2rem 0' }}
    >
      <defs>
        <marker id="psw-blue" markerWidth="9" markerHeight="7" refX="8" refY="3.5" orient="auto">
          <polygon points="0 0, 9 3.5, 0 7" fill={C.call} />
        </marker>
        <marker id="psw-orange" markerWidth="9" markerHeight="7" refX="8" refY="3.5" orient="auto">
          <polygon points="0 0, 9 3.5, 0 7" fill={C.leave} />
        </marker>
      </defs>

      <text x="20" y="28" fontSize="13" fontWeight="bold" fill={C.text} fontFamily={font}>
        With presence_leave_on_expire: another node publishes the leaves
      </text>

      {/* crashed node */}
      <rect x="24" y="64" width="110" height="40" rx="7" fill={C.slot} stroke={C.dead} strokeWidth="1.4" strokeDasharray="4 3" />
      <text x="79" y="88" fontSize="11.5" fill={C.dead} textAnchor="middle" fontFamily={font}>node 1 (crashed)</text>
      <text x="79" y="124" fontSize="9.5" fill={C.muted} textAnchor="middle" fontFamily={font}>clients A, B: no more</text>
      <text x="79" y="137" fontSize="9.5" fill={C.muted} textAnchor="middle" fontFamily={font}>presence updates</text>

      {/* Redis presence */}
      <rect x="250" y="52" width="170" height="132" rx="9" fill={C.slot} stroke={C.redis} strokeWidth="1.8" />
      <text x="335" y="74" fontSize="12.5" fontWeight="bold" fill={C.redis} textAnchor="middle" fontFamily={font}>Redis presence</text>
      {entries.map((e) => (
        <g key={e.label}>
          <rect x="266" y={e.y - 2} width="138" height="22" rx="5" fill={C.bg} stroke={e.expired ? C.dead : C.muted} strokeWidth="1" />
          <text x="276" y={e.y + 13} fontSize="10.5" fill={e.expired ? C.dead : C.text} fontFamily={font}>{e.label}</text>
          <text x="394" y={e.y + 13} fontSize="9.5" fill={e.expired ? C.dead : C.muted} textAnchor="end" fontFamily={font}>
            {e.expired ? 'expired' : 'live'}
          </text>
        </g>
      ))}

      {/* sweeping node */}
      <rect x="560" y="64" width="136" height="40" rx="7" fill={C.slot} stroke={C.node} strokeWidth="1.4" />
      <text x="628" y="88" fontSize="11.5" fill={C.node} textAnchor="middle" fontFamily={font}>node 2: sweep</text>
      <line x1="558" y1="84" x2="422" y2="98" stroke={C.call} strokeWidth="1.5" markerEnd="url(#psw-blue)" />
      <text x="490" y="116" fontSize="9.5" fill={C.muted} textAnchor="middle" fontFamily={font}>one script call:</text>
      <text x="490" y="129" fontSize="9.5" fill={C.muted} textAnchor="middle" fontFamily={font}>remove expired,</text>
      <text x="490" y="142" fontSize="9.5" fill={C.muted} textAnchor="middle" fontFamily={font}>publish their leaves</text>

      {/* leaves to subscribers */}
      <rect x="560" y="164" width="136" height="40" rx="7" fill={C.slot} stroke={C.node} strokeWidth="1.4" />
      <text x="628" y="188" fontSize="11.5" fill={C.node} textAnchor="middle" fontFamily={font}>subscribers</text>
      <line x1="422" y1="166" x2="558" y2="182" stroke={C.leave} strokeWidth="1.5" markerEnd="url(#psw-orange)" />
      <text x="490" y="194" fontSize="9.5" fill={C.leave} textAnchor="middle" fontFamily={font}>leave A, leave B</text>
      <text x="335" y="214" fontSize="10.5" fill={C.muted} textAnchor="middle" fontFamily={font}>usually within presence_ttl + 30 seconds after the crash</text>
    </svg>
  );
}
