import React from 'react';

// Centrifugo PRO: while a presence call to a Redis shard is in flight, the
// calls of other clients wait and then go together as one script call.

const C = {
  bg: '#17171b',
  node: '#5bef7b',
  redis: '#f5c451',
  call: '#5b8def',
  muted: '#888',
  text: '#ccc',
  slot: '#23242b',
};

const font = 'system-ui, sans-serif';

export default function PresenceGroupingDiagram() {
  const clients = [70, 100, 130, 160, 190];
  return (
    <svg
      viewBox="0 0 720 240"
      xmlns="http://www.w3.org/2000/svg"
      style={{ width: '100%', height: 'auto', borderRadius: '10px', backgroundColor: C.bg, margin: '1.2rem 0' }}
    >
      <defs>
        <marker id="pgr-blue" markerWidth="9" markerHeight="7" refX="8" refY="3.5" orient="auto">
          <polygon points="0 0, 9 3.5, 0 7" fill={C.call} />
        </marker>
      </defs>

      <text x="20" y="28" fontSize="13" fontWeight="bold" fill={C.text} fontFamily={font}>
        Centrifugo PRO: presence calls of many clients go as one
      </text>

      {/* clients */}
      {clients.map((y, i) => (
        <g key={i}>
          <rect x="24" y={y - 12} width="104" height="24" rx="6" fill={C.slot} stroke={C.muted} strokeWidth="1" />
          <text x="76" y={y + 4} fontSize="10.5" fill={C.text} textAnchor="middle" fontFamily={font}>
            {['subscribe', 'unsubscribe', 'update', 'subscribe', 'update'][i]}
          </text>
          <line x1="128" y1={y} x2="226" y2="130" stroke={C.call} strokeWidth="1.2" opacity="0.8" />
        </g>
      ))}

      {/* group on the node */}
      <rect x="228" y="92" width="150" height="76" rx="9" fill={C.slot} stroke={C.node} strokeWidth="1.6" />
      <text x="303" y="118" fontSize="11.5" fill={C.node} textAnchor="middle" fontFamily={font}>node: group</text>
      <text x="303" y="136" fontSize="9.5" fill={C.muted} textAnchor="middle" fontFamily={font}>waits while two calls</text>
      <text x="303" y="150" fontSize="9.5" fill={C.muted} textAnchor="middle" fontFamily={font}>are in flight</text>

      {/* one call to Redis */}
      <line x1="378" y1="130" x2="554" y2="130" stroke={C.call} strokeWidth="2.2" markerEnd="url(#pgr-blue)" />
      <text x="466" y="120" fontSize="10" fill={C.call} textAnchor="middle" fontFamily={font}>one script call</text>
      <text x="466" y="148" fontSize="9.5" fill={C.muted} textAnchor="middle" fontFamily={font}>up to 256 clients</text>

      <rect x="556" y="100" width="140" height="60" rx="9" fill={C.slot} stroke={C.redis} strokeWidth="1.8" />
      <text x="626" y="126" fontSize="12.5" fontWeight="bold" fill={C.redis} textAnchor="middle" fontFamily={font}>Redis</text>
      <text x="626" y="144" fontSize="9.5" fill={C.muted} textAnchor="middle" fontFamily={font}>presence + join/leave</text>

      <text x="360" y="216" fontSize="10.5" fill={C.muted} textAnchor="middle" fontFamily={font}>
        nothing in flight: a call goes at once, no added latency
      </text>
    </svg>
  );
}
