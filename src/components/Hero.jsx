import React from 'react';
import clsx from 'clsx';
import { useLocation } from '@docusaurus/router';
import { useColorMode } from '@docusaurus/theme-common';
import Logo from '../pages/components/logo';
import Ray from '../pages/components/Ray';
import styles from '../pages/styles.module.css';

// A separate chunk, so the WebGL code does not hold up the text of the page.
const WashingMachine = React.lazy(() => import('./WashingMachine'));

// ?theme=classic keeps the previous canvas animation. Starts as false to match the
// static HTML, and is set before the first paint after hydration.
const useBeforePaint = typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect;
function useClassicTheme() {
  const { search } = useLocation();
  const [classic, setClassic] = React.useState(false);
  useBeforePaint(() => {
    setClassic(new URLSearchParams(search).get('theme') === 'classic');
  }, [search]);
  return classic;
}

export default function Hero({ children }) {
  const isDarkTheme = useColorMode().colorMode === 'dark';
  const wanted = useClassicTheme();
  // No WebGL2, or too slow: the previous animation.
  const [failed, setFailed] = React.useState(false);
  const onFail = React.useCallback(() => setFailed(true), []);
  const classic = wanted || failed;
  return (
    <header id="hero" className={clsx("hero hero--primary", styles.heroBanner, !classic && styles.heroMachine)}>
      {classic ? (
        <>
          <Ray />
          <Logo isDarkTheme={isDarkTheme} />
        </>
      ) : (
        <React.Suspense fallback={null}>
          <WashingMachine isDarkTheme={isDarkTheme} onFail={onFail} />
        </React.Suspense>
      )}
      <div className="container" style={{ zIndex: 1, pointerEvents: "none" }}>
        {children}
      </div>
    </header>
  );
}
