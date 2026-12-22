import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CircleAlert, LogOut, RefreshCw } from 'lucide-react';
import { Brand } from '@/components/brand';
import { getHostDashboard } from '@/lib/admin';
import { getHostSession } from '@/lib/admin-auth';
import { friendlyMessage } from '@/lib/errors';
import { logoutHostAction } from './actions';
import { HostDashboard } from './host-dashboard';

export const metadata: Metadata = { title: '主持人控制台' };
export const dynamic = 'force-dynamic';

export default async function HostPage() {
  const session = await getHostSession();
  if (!session) redirect('/login');

  try {
    const dashboard = await getHostDashboard();
    return <HostDashboard initialData={dashboard} hostName={session.username} />;
  } catch (error) {
    const message = friendlyMessage(error);
    return (
      <div className="host-shell host-shell--plain">
        <header className="topbar host-topbar">
          <Brand href="/" />
          <div className="topbar-actions">
            <form action={logoutHostAction}>
              <button className="icon-btn" type="submit" aria-label="退出主持人账号" title="退出主持人账号">
                <LogOut size={18} aria-hidden="true" />
              </button>
            </form>
          </div>
        </header>
        <main className="setup-error">
          <div className="setup-error-icon" aria-hidden="true">
            <CircleAlert size={30} />
          </div>
          <h1>控制台暂时连不上答题数据库</h1>
          <p className="setup-error-message">{message}</p>
          <div className="setup-error-actions">
            <Link className="btn btn-dark" href="/host">
              <RefreshCw size={18} aria-hidden="true" />
              重新连接
            </Link>
            <Link className="btn btn-ghost" href="/login">
              返回登录
            </Link>
          </div>
        </main>
      </div>
    );
  }
}
