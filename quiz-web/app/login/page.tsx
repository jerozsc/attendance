import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { Brand } from '@/components/brand';
import { getHostSession } from '@/lib/admin-auth';
import { LoginSupport } from './login-form';

export const metadata: Metadata = { title: '主持人登录' };
export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  if (await getHostSession()) redirect('/host');

  return (
    <div className="login-page">
      <header className="simple-nav">
        <Brand />
        <Link href="/" className="text-link">
          <ArrowLeft size={16} aria-hidden="true" />
          返回入口
        </Link>
      </header>

      <main className="login-grid">
        <section className="login-poster">
          <h1>
            只给主持人的
            <br />
            <em>控制入口。</em>
          </h1>
        </section>

        <section className="login-card" aria-label="主持人登录表单">
          <LoginSupport />
        </section>
      </main>
    </div>
  );
}
