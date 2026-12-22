'use client';

import { useEffect, useRef } from 'react';

type Cancellable = { cancel: () => unknown };

/** Confetti and fireworks played only while the settlement dialog is open. */
export function Celebration({ active }: { active: boolean }) {
  const layerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    layer.replaceChildren();
    if (!active) return;

    const container = layer;
    let cancelled = false;
    const animations: Cancellable[] = [];
    const random = (min: number, max: number) => min + Math.random() * (max - min);
    const colors = ['#ff5b35', '#d7ef72', '#ffd166', '#67c8ff', '#ff9ac1', '#fffdf8'];

    async function play() {
      const { animate } = await import('animejs');
      if (cancelled) return;

      const width = container.clientWidth || 480;
      const height = container.clientHeight || 420;

      for (let i = 0; i < 48; i += 1) {
        const piece = document.createElement('i');
        const round = i % 4 === 0;
        piece.className = 'confetti-piece';
        piece.style.left = `${random(2, 98)}%`;
        piece.style.top = '-20px';
        piece.style.width = `${round ? random(7, 12) : random(6, 10)}px`;
        piece.style.height = `${round ? random(7, 12) : random(12, 22)}px`;
        piece.style.borderRadius = round ? '50%' : '2px';
        piece.style.background = colors[i % colors.length];
        container.appendChild(piece);
        animations.push(
          animate(piece, {
            x: [0, random(-110, 110)],
            y: [0, height + random(50, 150)],
            rotate: [random(-80, 80), random(-820, 820)],
            opacity: [1, 0],
            duration: random(1700, 2800),
            delay: random(0, 480),
            ease: 'outQuad',
          }),
        );
      }

      const bursts = [
        { x: 0.18, y: 0.24, color: '#ff5b35', delay: 120 },
        { x: 0.82, y: 0.2, color: '#d7ef72', delay: 280 },
        { x: 0.5, y: 0.1, color: '#ffd166', delay: 440 },
      ];

      for (const burst of bursts) {
        const count = 16;
        for (let i = 0; i < count; i += 1) {
          const ray = document.createElement('i');
          ray.className = 'firework-ray';
          ray.style.left = `${burst.x * width}px`;
          ray.style.top = `${burst.y * height}px`;
          ray.style.background = burst.color;
          ray.style.width = `${random(4, 7)}px`;
          ray.style.height = `${random(4, 7)}px`;
          container.appendChild(ray);

          const angle = (i / count) * Math.PI * 2 + random(-0.12, 0.12);
          const distance = random(58, 112);
          animations.push(
            animate(ray, {
              x: [0, Math.cos(angle) * distance],
              y: [0, Math.sin(angle) * distance],
              opacity: [1, 0],
              scale: [0.4, 1.25],
              duration: random(900, 1350),
              delay: burst.delay + random(0, 90),
              ease: 'outExpo',
            }),
          );
        }
      }
    }

    void play();

    return () => {
      cancelled = true;
      animations.forEach((animation) => animation.cancel());
      container.replaceChildren();
    };
  }, [active]);

  return <div ref={layerRef} className="celebration" aria-hidden="true" />;
}
