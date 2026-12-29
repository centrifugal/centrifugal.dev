import React, { useState } from 'react';

// A client subscribes, before and now, on the same time scale. Before: the node
// adds it to presence, waits for the reply, then publishes the join. Now: one
// call does both. The "connection lost" mode shows what is left after a failure.
//
// Pure CSS animation, no JS timers: safe under SSR. With prefers-reduced-motion
// the final state is shown.

const C = {
  bg: '#17171b',
  node: '#5bef7b',
  dead: '#ef5b5b',
  redis: '#f5c451',
  call: '#5b8def',
  join: '#ef9a5b',
  muted: '#9a9a9a',
  text: '#ddd',
  slot: '#23242b',
};

const font = 'system-ui, sans-serif';
const LOOP = 7; // seconds
const TRIP = 0.9; // one way
const START = 0.4;
const T = [0, 1, 2, 3, 4].map((i) => START + i * TRIP);
const END = 6.6; // the state is cleared, and the loop starts again

const pct = (t) => `${((100 * t) / LOOP).toFixed(2)}%`;

// Shown from t until the end of the loop.
const show = (name, t) => `
  @keyframes ${name} {
    0%, ${pct(t)} { opacity: 0 }
    ${pct(t + 0.15)}, ${pct(END)} { opacity: 1 }
    ${pct(END + 0.2)}, 100% { opacity: 0 }
  }`;

// Moves by dx, dy from t1 to t2, invisible at other times.
const move = (name, t1, t2, dx, dy) => `
  @keyframes ${name} {
    0%, ${pct(t1)} { opacity: 0; transform: translate(0, 0) }
    ${pct(t1 + 0.05)} { opacity: 1 }
    ${pct(t2 - 0.05)} { opacity: 1 }
    ${pct(t2)}, 100% { opacity: 0; transform: translate(${dx}px, ${dy}px) }
  }`;

// Grows from t1 to t2.
const grow = (name, t1, t2) => `
  @keyframes ${name} {
    0%, ${pct(t1)} { transform: scaleX(0); opacity: 1 }
    ${pct(t2)}, ${pct(END)} { transform: scaleX(1); opacity: 1 }
    ${pct(END + 0.2)}, 100% { transform: scaleX(1); opacity: 0 }
  }`;

const HALF = TRIP / 2;
const css = `
  .pjba-a { animation-duration: ${LOOP}s; animation-iteration-count: infinite; animation-timing-function: linear; animation-fill-mode: both; }
  .pjba-bar { transform-box: fill-box; transform-origin: left center; }
  .pjba-btn { font: 600 13px ${font}; padding: 6px 12px; border-radius: 7px; border: 1px solid #44464f; background: transparent; color: ${C.text}; cursor: pointer; }
  .pjba-btn[aria-pressed="true"] { background: ${C.call}; border-color: ${C.call}; color: #fff; }
  .pjba-btn:focus-visible { outline: 2px solid ${C.redis}; outline-offset: 2px; }
  ${T.map((t, i) => show(`pjba-show${i}`, t)).join('')}
  ${show('pjba-lost0', T[0] + HALF)}
  ${show('pjba-lost2', T[2] + HALF)}
  ${show('pjba-sent1', T[1] + TRIP)}
  ${show('pjba-sent3', T[3] + TRIP)}
  ${move('pjba-add', T[0], T[1], 190, -17)}
  ${move('pjba-addback', T[1], T[2], -190, 17)}
  ${move('pjba-join', T[2], T[3], 190, 17)}
  ${move('pjba-joinback', T[3], T[4], -190, -17)}
  ${move('pjba-joinlost', T[2], T[2] + HALF, 95, 8.5)}
  ${move('pjba-both', T[0], T[1], 190, 0)}
  ${move('pjba-bothback', T[1], T[2], -190, 0)}
  ${move('pjba-bothlost', T[0], T[0] + HALF, 95, 0)}
  ${move('pjba-event3', T[3], T[3] + TRIP, 126, 0)}
  ${move('pjba-event1', T[1], T[1] + TRIP, 126, 0)}
  ${grow('pjba-rtt1', T[0], T[2])}
  ${grow('pjba-rtt2', T[2], T[4])}
  @media (prefers-reduced-motion: reduce) {
    .pjba-a { animation: none !important; }
    .pjba-packet { opacity: 0; }
  }
`;

const anim = (name) => ({ animationName: `pjba-${name}` });

function Packet({ x, y, label, color, name, w = 44 }) {
  return (
    <g className="pjba-a pjba-packet" style={anim(name)}>
      <rect x={x - w / 2} y={y - 10} width={w} height="20" rx="6" fill={color} />
      <text x={x} y={y + 4} fontSize="11" fontWeight="600" fill="#111" textAnchor="middle" fontFamily={font}>{label}</text>
    </g>
  );
}

function Lost({ x, y, name }) {
  return (
    <g className="pjba-a" style={anim(name)} stroke={C.dead} strokeWidth="3" strokeLinecap="round">
      <line x1={x - 7} y1={y - 7} x2={x + 7} y2={y + 7} />
      <line x1={x + 7} y1={y - 7} x2={x - 7} y2={y + 7} />
    </g>
  );
}

function Slot({ y, label, done, name }) {
  return (
    <g>
      <rect x="352" y={y} width="136" height="28" rx="6" fill={C.bg} stroke="#55575f" />
      <text x="362" y={y + 18} fontSize="12" fill={C.muted} fontFamily={font}>{label}</text>
      {name && (
        <g className="pjba-a" style={anim(name)}>
          <rect x="352" y={y} width="136" height="28" rx="6" fill={C.bg} stroke={C.node} strokeWidth="1.6" />
          <text x="420" y={y + 18} fontSize="12" fontWeight="600" fill={C.node} textAnchor="middle" fontFamily={font}>{done}</text>
        </g>
      )}
    </g>
  );
}

function Lane({ y, title, presence, pubsub, received, result, children }) {
  return (
    <g transform={`translate(0 ${y})`}>
      <text x="20" y="22" fontSize="15" fontWeight="bold" fill={C.text} fontFamily={font}>{title}</text>
      <line x1="126" y1="84" x2="338" y2="84" stroke="#3a3c45" strokeWidth="1.5" strokeDasharray="4 4" />
      <line x1="502" y1="101" x2="590" y2="101" stroke="#3a3c45" strokeWidth="1.5" strokeDasharray="4 4" />

      <rect x="20" y="62" width="106" height="44" rx="8" fill={C.slot} stroke={C.node} strokeWidth="1.5" />
      <text x="73" y="81" fontSize="12.5" fontWeight="600" fill={C.node} textAnchor="middle" fontFamily={font}>Centrifugo</text>
      <text x="73" y="96" fontSize="11" fill={C.muted} textAnchor="middle" fontFamily={font}>node</text>

      <rect x="340" y="24" width="160" height="104" rx="9" fill={C.slot} stroke={C.redis} strokeWidth="1.8" />
      <text x="420" y="43" fontSize="13" fontWeight="bold" fill={C.redis} textAnchor="middle" fontFamily={font}>Redis</text>
      <Slot y={53} label="presence" done="client added" name={presence} />
      <Slot y={87} label="PUB/SUB" done="join sent" name={pubsub} />

      <rect x="592" y="79" width="108" height="44" rx="8" fill={C.slot} stroke="#55575f" strokeWidth="1.5" />
      <text x="646" y={received ? 97 : 105} fontSize="12.5" fill={C.text} textAnchor="middle" fontFamily={font}>subscribers</text>
      {received && (
        <text className="pjba-a" style={anim(received)} x="646" y="113" fontSize="11.5" fontWeight="600" fill={C.join} textAnchor="middle" fontFamily={font}>got join</text>
      )}
      {children}
      <text className="pjba-a" style={anim(result.name)} x="340" y="154" fontSize="13" fontWeight="600" fill={result.color} fontFamily={font}>{result.text}</text>
    </g>
  );
}

function Rtt({ x, name, label }) {
  return (
    <g>
      <rect x={x} y="141" width="140" height="18" rx="5" fill={C.slot} />
      <rect className="pjba-a pjba-bar" style={anim(name)} x={x} y="141" width="140" height="18" rx="5" fill={C.call} />
      <text x={x + 70} y="154" fontSize="11" fontWeight="600" fill="#fff" textAnchor="middle" fontFamily={font}>{label}</text>
    </g>
  );
}

export default function PresenceJoinBeforeAfterDiagram({ initialLost = false }) {
  const [lost, setLost] = useState(initialLost);
  const label = lost
    ? 'The connection to Redis is lost. Before: the client is in presence, but its join is not sent. Now: neither is done.'
    : 'A client subscribes. Before: two calls to Redis, one after another. Now: one call adds the client to presence and sends the join.';
  return (
    <div style={{ borderRadius: '10px', backgroundColor: C.bg, margin: '1.2rem 0', padding: '12px 12px 4px' }}>
      <style dangerouslySetInnerHTML={{ __html: css }} />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', padding: '0 4px 8px' }}>
        <button type="button" className="pjba-btn" aria-pressed={!lost} onClick={() => setLost(false)}>Client subscribes</button>
        <button type="button" className="pjba-btn" aria-pressed={lost} onClick={() => setLost(true)}>Connection to Redis is lost</button>
      </div>
      <div style={{ overflowX: 'auto' }}>
      {/* the key restarts all animations together when the mode changes */}
      <svg key={lost ? 'lost' : 'ok'} viewBox="0 0 720 352" role="img" aria-label={label} style={{ width: '100%', minWidth: '560px', height: 'auto', display: 'block' }}>
        {lost ? (
          <>
            <Lane y={0} title="Before: two calls" presence="show1" result={{ name: 'lost2', color: C.dead, text: 'In presence, but nobody got a join' }}>
              <Packet x={126} y={84} label="add" color={C.call} name="add" />
              <Packet x={316} y={67} label="ok" color={C.node} name="addback" w={30} />
              <Packet x={126} y={84} label="join" color={C.join} name="joinlost" />
              <Lost x={221} y={92} name="lost2" />
            </Lane>
            <line x1="20" y1="174" x2="700" y2="174" stroke="#2c2e36" />
            <Lane y={184} title="v6.11.0: one call" result={{ name: 'lost0', color: C.node, text: 'Nothing changed, the client will try again' }}>
              <Packet x={126} y={84} label="add + join" color={C.call} name="bothlost" w={74} />
              <Lost x={221} y={84} name="lost0" />
            </Lane>
          </>
        ) : (
          <>
            <Lane y={0} title="Before: two calls" presence="show1" pubsub="show3" received="sent3" result={{ name: 'show4', color: C.redis, text: 'Done after 2 round trips' }}>
              <Rtt x={20} name="rtt1" label="round trip 1" />
              <Rtt x={166} name="rtt2" label="round trip 2" />
              <Packet x={126} y={84} label="add" color={C.call} name="add" />
              <Packet x={316} y={67} label="ok" color={C.node} name="addback" w={30} />
              <Packet x={126} y={84} label="join" color={C.join} name="join" />
              <Packet x={316} y={101} label="ok" color={C.node} name="joinback" w={30} />
              <Packet x={490} y={101} label="join" color={C.join} name="event3" />
            </Lane>
            <line x1="20" y1="174" x2="700" y2="174" stroke="#2c2e36" />
            <Lane y={184} title="v6.11.0: one call" presence="show1" pubsub="show1" received="sent1" result={{ name: 'show2', color: C.node, text: 'Done after 1 round trip' }}>
              <Rtt x={20} name="rtt1" label="round trip 1" />
              <Packet x={126} y={84} label="add + join" color={C.call} name="both" w={74} />
              <Packet x={316} y={84} label="ok" color={C.node} name="bothback" w={30} />
              <Packet x={490} y={101} label="join" color={C.join} name="event1" />
            </Lane>
          </>
        )}
      </svg>
      </div>
    </div>
  );
}
