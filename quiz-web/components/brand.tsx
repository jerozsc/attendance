import Link from 'next/link';

export function Brand({
  href = '/',
  className = '',
}: {
  href?: string;
  className?: string;
}) {
  return (
    <Link href={href} className={`brand ${className}`} aria-label="答题现场 首页">
      <span className="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" role="presentation">
          <path d="M13.6 2.2 5.3 13h5.2l-1 8.8L18.8 10h-5.3l.1-7.8Z" fill="currentColor" />
        </svg>
      </span>
      <span className="brand-copy">
        <span className="brand-name">答题现场</span>
      </span>
    </Link>
  );
}
