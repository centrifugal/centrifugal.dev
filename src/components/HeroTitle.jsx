import React from 'react';
import clsx from 'clsx';
import pageStyles from '../pages/styles.module.css';
import styles from './HeroTitle.module.css';

export default function HeroTitle({ pro }) {
  return (
    <div className={styles.title}>
      CENTRIFUGO
      {pro && <span className={clsx(pageStyles.proSuffix, styles.pro)}>PRO</span>}
    </div>
  );
}
