import React from 'react';
import clsx from 'clsx';
import { useLocation } from '@docusaurus/router';
import { useColorMode } from '@docusaurus/theme-common';
import Logo from '../pages/components/logo';
import Ray from '../pages/components/Ray';
import styles from '../pages/styles.module.css';

// A separate chunk, so the WebGL code does not hold up the text of the page.
const WashingMachine = React.lazy(() => import('./WashingMachine'));

// The choice of the visitor, made with the button in the corner.
const STORAGE_KEY = 'hero';

function readChoice() {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch (e) {
    return null; // storage is blocked
  }
}

function saveChoice(value) {
  try {
    window.localStorage.setItem(STORAGE_KEY, value);
  } catch (e) {
    // The choice then works until the page is left.
  }
}

// The previous canvas animation is used with ?theme=classic or when the visitor
// chose it. Starts as false to match the static HTML, and is set before the
// first paint after hydration.
const useBeforePaint = typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect;
function useClassicTheme() {
  const { search } = useLocation();
  const [classic, setClassic] = React.useState(false);
  useBeforePaint(() => {
    setClassic(new URLSearchParams(search).get('theme') === 'classic' || readChoice() === 'classic');
  }, [search]);
  const toggle = () => {
    saveChoice(classic ? 'machine' : 'classic');
    setClassic(!classic);
  };
  return [classic, toggle];
}

// A washing machine, crossed out while it is on.
function ThemeButton({ classic, onClick }) {
  const label = classic ? 'Turn on the washing machine' : 'Switch to a calmer background';
  return (
    <button type="button" className={styles.heroSwitch} onClick={onClick} aria-label={label} title={label}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="4" y="3" width="16" height="18" rx="2.5" />
        <circle cx="12" cy="13.5" r="4.5" />
        <path d="M7.5 6.2h.01M10.5 6.2h.01" />
        {!classic && <path d="M2.5 2.5l19 19" />}
      </svg>
    </button>
  );
}

export default function Hero({ children }) {
  const isDarkTheme = useColorMode().colorMode === 'dark';
  const [wanted, toggle] = useClassicTheme();
  // No WebGL2, or too slow: a still picture of the classic version. It moves only
  // for visitors who chose it.
  const [failed, setFailed] = React.useState(null); // null, 'slow' or 'broken'
  const onFail = React.useCallback((reason) => setFailed(reason || 'broken'), []);
  const classic = wanted || Boolean(failed);
  const onSwitch = () => {
    // It was too slow, but the visitor may want to try again.
    if (failed) setFailed(null);
    if (!failed || wanted) toggle();
  };
  return (
    <header id="hero" className={clsx("hero hero--primary", styles.heroBanner, !classic && styles.heroMachine)}>
      {classic ? (
        <>
          <Ray still={!wanted} />
          <Logo isDarkTheme={isDarkTheme} still={!wanted} />
        </>
      ) : (
        <React.Suspense fallback={null}>
          <WashingMachine isDarkTheme={isDarkTheme} onFail={onFail} />
        </React.Suspense>
      )}
      <div className="container" style={{ zIndex: 1, pointerEvents: "none" }}>
        {children}
      </div>
      {failed !== 'broken' && <ThemeButton classic={classic} onClick={onSwitch} />}
    </header>
  );
}
