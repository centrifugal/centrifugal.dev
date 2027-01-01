import React from 'react';
import clsx from 'clsx';
import { useLocation } from '@docusaurus/router';
import { useColorMode } from '@docusaurus/theme-common';
import Logo from '../pages/components/logo';
import Ray from '../pages/components/Ray';
import styles from '../pages/styles.module.css';

// Loaded only with ?theme=real or ?theme=blood, other visitors do not download it.
const WashingMachine = React.lazy(() => import('./WashingMachine'));

// 'real' or 'blood' from ?theme=, or null for the classic animation. Starts as
// null to match the static HTML, and is set before the first paint after hydration.
const useBeforePaint = typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect;
function useHeroTheme() {
  const { search } = useLocation();
  const [theme, setTheme] = React.useState(null);
  useBeforePaint(() => {
    const value = new URLSearchParams(search).get('theme');
    setTheme(value === 'real' || value === 'blood' ? value : null);
  }, [search]);
  return theme;
}

export default function Hero({ children }) {
  const isDarkTheme = useColorMode().colorMode === 'dark';
  const wanted = useHeroTheme();
  // No WebGL2: stay with the classic animation.
  const [failed, setFailed] = React.useState(false);
  const onFail = React.useCallback(() => setFailed(true), []);
  const theme = failed ? null : wanted;
  return (
    <header id="hero" className={clsx("hero hero--primary", styles.heroBanner, theme && styles.heroReal, theme === 'blood' && styles.heroBlood)}>
      {theme ? (
        <React.Suspense fallback={null}>
          <WashingMachine key={theme} blood={theme === 'blood'} isDarkTheme={isDarkTheme} onFail={onFail} />
        </React.Suspense>
      ) : (
        <>
          <Ray />
          <Logo isDarkTheme={isDarkTheme} />
        </>
      )}
      <div className="container" style={{ zIndex: 1, pointerEvents: "none" }}>
        {children}
      </div>
    </header>
  );
}
