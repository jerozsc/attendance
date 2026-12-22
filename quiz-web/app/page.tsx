import Link from 'next/link';
import { ArrowRight, ArrowUpRight, Check, Presentation, UserRound } from 'lucide-react';
import { Brand } from '@/components/brand';

export default function HomePage() {
  return (
    <div className="landing">
      <header className="landing-nav">
        <Brand />
        <Link href="/login" className="text-link text-link--muted">
          主持人登录
          <ArrowUpRight size={15} aria-hidden="true" />
        </Link>
      </header>

      <main>
        <section className="landing-hero">
          <div className="hero-copy">
            <h1>
              题目一响，
              <br />
              <span className="hero-em">全场抢答。</span>
            </h1>
            <p className="hero-lead">发题、抢答、公布答案，一个网页完成。</p>
            <div className="hero-actions">
              <Link href="/host" className="btn btn-dark btn-lg">
                我是主持人
                <ArrowUpRight size={19} aria-hidden="true" />
              </Link>
              <Link href="/play" className="btn btn-paper btn-lg">
                我是答题者
                <ArrowRight size={19} aria-hidden="true" />
              </Link>
            </div>
          </div>

          <div className="hero-art" aria-hidden="true">
            <div className="hero-sun" />
            <div className="hero-grid-lines" />
            <div className="hero-poster">
              <p className="poster-q">「复活卡」会在什么时候自动使用？</p>
              <div className="poster-options">
                <div className="poster-option">
                  <span className="poster-key">A</span>
                  <span>答对题目的时候</span>
                </div>
                <div className="poster-option poster-option--selected">
                  <span className="poster-key">B</span>
                  <span>答错或未作答，且还有复活卡</span>
                  <span className="poster-check"><Check size={15} /></span>
                </div>
                <div className="poster-option">
                  <span className="poster-key">C</span>
                  <span>倒计时结束的时候</span>
                </div>
                <div className="poster-option">
                  <span className="poster-key">D</span>
                  <span>刚进入等待页的时候</span>
                </div>
              </div>
            </div>
            <div className="hero-dial">
              <div><strong>10</strong><em>秒</em></div>
            </div>
          </div>
        </section>

        <section className="roles" aria-label="选择身份">
          <div className="section-heading">
            <h2>选择你的身份</h2>
          </div>

          <div className="role-grid">
            <Link href="/host" className="role-card role-card--host">
              <div className="role-card-top">
                <span className="role-no">01</span>
                <span className="role-icon"><Presentation size={24} aria-hidden="true" /></span>
              </div>
              <div className="role-card-copy">
                <h3>主持人</h3>
              </div>
              <div className="role-card-foot">
                <span>进入控制台</span>
                <span className="role-arrow"><ArrowUpRight size={21} aria-hidden="true" /></span>
              </div>
            </Link>

            <Link href="/play" className="role-card role-card--player">
              <div className="role-card-top">
                <span className="role-no">02</span>
                <span className="role-icon"><UserRound size={24} aria-hidden="true" /></span>
              </div>
              <div className="role-card-copy">
                <h3>答题者</h3>
              </div>
              <div className="role-card-foot">
                <span>开始答题</span>
                <span className="role-arrow"><ArrowRight size={21} aria-hidden="true" /></span>
              </div>
            </Link>
          </div>
        </section>
      </main>

      <footer className="landing-foot">
        <Brand href="/" />
        <span>© 2026 答题现场</span>
      </footer>
    </div>
  );
}
