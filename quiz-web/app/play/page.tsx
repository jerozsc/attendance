import type { Metadata } from 'next';
import PlayClient from './play-client';

export const metadata: Metadata = { title: '答题端' };

export default function PlayPage() {
  return <PlayClient />;
}
