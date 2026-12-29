import React from 'react';

// A client subscribes. Before: the node adds it to presence and publishes the
// join in two separate Redis calls, which can succeed one without the other.
// Now: one script does both, in one round trip.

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

function Panel({ x, title, children }) {
  return (
    <g>
      <text x={x + 20} y="30" fontSize="13" fontWeight="bold" fill={C.text} fontFamily={font}>{title}</text>
      {/* node */}
      <rect x={x + 20} y="92" width="96" height="40" rx="7" fill={C.slot} stroke={C.node} strokeWidth="1.4" />
      <text x={x + 68} y="116" fontSize="11.5" fill={C.node} textAnchor="middle" fontFamily={font}>node</text>
      {/* Redis */}
      <rect x={x + 216} y="56" width="120" height="112" rx="9" fill={C.slot} stroke={C.redis} strokeWidth="1.8" />
      <text x={x + 276} y="78" fontSize="12.5" fontWeight="bold" fill={C.redis} textAnchor="middle" fontFamily={font}>Redis</text>
      <rect x={x + 230} y="90" width="92" height="26" rx="5" fill={C.bg} stroke={C.muted} strokeWidth="1" />
      <text x={x + 276} y="107" fontSize="10.5" fill={C.text} textAnchor="middle" fontFamily={font}>presence</text>
      <rect x={x + 230} y="126" width="92" height="26" rx="5" fill={C.bg} stroke={C.muted} strokeWidth="1" />
      <text x={x + 276} y="143" fontSize="10.5" fill={C.text} textAnchor="middle" fontFamily={font}>PUB/SUB</text>
      {children}
    </g>
  );
}

export default function PresenceJoinBeforeAfterDiagram() {
  return (
    <svg
      viewBox="0 0 720 210"
      xmlns="http://www.w3.org/2000/svg"
      style={{ width: '100%', height: 'auto', borderRadius: '10px', backgroundColor: C.bg, margin: '1.2rem 0' }}
    >
      <defs>
        <marker id="pjba-blue" markerWidth="9" markerHeight="7" refX="8" refY="3.5" orient="auto">
          <polygon points="0 0, 9 3.5, 0 7" fill={C.call} />
        </marker>
      </defs>

      <Panel x={0} title="Before: two calls">
        <line x1="116" y1="104" x2="228" y2="103" stroke={C.call} strokeWidth="1.5" markerEnd="url(#pjba-blue)" />
        <text x="170" y="96" fontSize="9.5" fill={C.muted} textAnchor="middle" fontFamily={font}>1. add</text>
        <line x1="116" y1="122" x2="228" y2="139" stroke={C.call} strokeWidth="1.5" markerEnd="url(#pjba-blue)" />
        <text x="164" y="146" fontSize="9.5" fill={C.muted} textAnchor="middle" fontFamily={font}>2. join</text>
        <text x="178" y="192" fontSize="10.5" fill={C.muted} textAnchor="middle" fontFamily={font}>either can fail without the other</text>
      </Panel>

      <line x1="360" y1="20" x2="360" y2="196" stroke={C.slot} strokeWidth="1.5" />

      <Panel x={372} title="Now: one script">
        <rect x="502" y="98" width="70" height="28" rx="6" fill={C.bg} stroke={C.call} strokeWidth="1.4" />
        <text x="537" y="116" fontSize="10" fill={C.call} textAnchor="middle" fontFamily={font}>add + join</text>
        <line x1="488" y1="112" x2="500" y2="112" stroke={C.call} strokeWidth="1.5" />
        <line x1="572" y1="112" x2="586" y2="112" stroke={C.call} strokeWidth="1.5" markerEnd="url(#pjba-blue)" />
        <text x="550" y="192" fontSize="10.5" fill={C.muted} textAnchor="middle" fontFamily={font}>both or neither, one round trip</text>
      </Panel>
    </svg>
  );
}
