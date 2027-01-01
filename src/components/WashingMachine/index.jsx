import React from 'react';
import { createWashingMachine } from './engine';
import styles from './styles.module.css';

// Hero background of ?theme=real: the inside of a working washing machine.
// With `blood` (?theme=blood) the same machine is full of it, drawn with dots.
export default function WashingMachine({ isDarkTheme, blood, onFail }) {
  const canvas = React.useRef(null);
  const machine = React.useRef(null);

  React.useEffect(() => {
    const el = canvas.current;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const m = createWashingMachine(el, { light: !isDarkTheme, still, blood, onFail });
    if (!m) {
      onFail();
      return undefined;
    }
    machine.current = m;
    el.washingMachine = m;

    // The scene gets calmer behind the text, so it has to know its size.
    const content = el.parentElement.querySelector('.container');
    const measure = () => m.setText(
      Math.min(el.clientWidth * 0.62, 300),
      content ? content.clientHeight / 2 : 160,
    );
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (content) ro.observe(content);

    return () => {
      ro.disconnect();
      machine.current = null;
      m.destroy();
    };
  }, []);

  React.useEffect(() => {
    if (machine.current) machine.current.setLight(!isDarkTheme);
  }, [isDarkTheme]);

  return <canvas ref={canvas} className={blood ? styles.dots : styles.canvas} aria-hidden="true" />;
}
