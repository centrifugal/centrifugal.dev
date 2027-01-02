import React from 'react';
import styles from './Ray.module.css';

export default function Ray({ className, still }) {
  return (
    <div className={`${styles.rayContainer} ${className || ''}`}>
      <div className={styles.ray}>
        <div className={styles.blend}>
          <div className={`${styles.stripes} ${still ? styles.still : ''}`} />
        </div>
      </div>
    </div>
  );
}
