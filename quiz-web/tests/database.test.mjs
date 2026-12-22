import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

// Loads the same local-only secret the Next.js host server uses. Never committed.
function hostSecret() {
  if (process.env.HOST_DB_SECRET) return process.env.HOST_DB_SECRET;
  const path = new URL('../.env.local', import.meta.url);
  if (!fs.existsSync(path)) return null;
  const line = fs.readFileSync(path, 'utf8').split(/\r?\n/).find((l) => l.startsWith('HOST_DB_SECRET='));
  return line ? line.slice('HOST_DB_SECRET='.length).trim() : null;
}

const secret = hostSecret();
const U = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const migrationsDir = new URL('../supabase/migrations/', import.meta.url);
const migrationFiles = () => fs.readdirSync(migrationsDir).filter((name) => /\.(sql|txt)$/i.test(name)).sort();

async function asUser(db, uid) {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [uid ?? '']);
}

async function call(db, sql, params = []) {
  const { rows } = await db.query(sql, params);
  const value = rows[0]?.result;
  return typeof value === 'string' ? JSON.parse(value) : value;
}

test('quiz schema, rules and API guards work end to end', { skip: !secret && 'HOST_DB_SECRET / .env.local not available' }, async () => {
  assert.ok(secret, 'HOST_DB_SECRET is required');
  const db = new PGlite();
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    insert into auth.users (id) values
      ('${U(1)}'), ('${U(2)}'), ('${U(3)}'), ('${U(4)}'), ('${U(5)}'), ('${U(6)}');
  `);
  // Apply the base schema and every incremental patch in filename order (.sql and copied .txt both work).
  for (const file of migrationFiles()) {
    await db.exec(fs.readFileSync(new URL(file, migrationsDir), 'utf8'));
  }

  const host = (fn, ...params) => call(db, `select public.${fn}(${params.map((_, i) => `$${i + 1}`).join(', ')}) as result`, params);
  await assert.rejects(() => host('host_dashboard', 'wrong-secret'), /主持人身份校验失败/);

  let dashboard = await host('host_dashboard', secret);
  assert.equal(dashboard.activity.status, 'waiting');
  assert.equal(dashboard.activity.duration_seconds, 10);
  assert.deepEqual(dashboard.questions, []);

  await assert.rejects(() => host('host_set_duration', secret, 4), /5–120/);
  await assert.rejects(() => host('host_set_duration', secret, 121), /5–120/);
  dashboard = await host('host_set_duration', secret, 15);
  assert.equal(dashboard.activity.duration_seconds, 15);

  const options1 = [
    { key: 'A', text: '选项一' }, { key: 'B', text: '选项二' }, { key: 'C', text: '选项三' }, { key: 'D', text: '选项四' },
  ];
  dashboard = await host('host_create_question', secret, '第一题：正确答案是 B？', JSON.stringify(options1), 'B');
  const q1 = dashboard.questions[0];
  assert.equal(q1.correct_option, 'B');
  await assert.rejects(
    () => host('host_create_question', secret, '坏题', JSON.stringify([{ key: 'A', text: '只有一个' }]), 'C'),
    /正确答案必须是已填写的选项之一/,
  );
  await assert.rejects(
    () => host('host_create_question', secret, '重复编号', JSON.stringify([{ key: 'A', text: '1' }, { key: 'A', text: '2' }]), 'A'),
    /选项编号不能重复/,
  );
  await assert.rejects(() => host('host_create_question', secret, '   ', JSON.stringify(options1), 'A'), /请输入题目内容/);

  dashboard = await host('host_create_question', secret, '第二题：正确答案是 C？', JSON.stringify(options1.slice(0, 3)), 'C');
  const q2 = dashboard.questions.find((q) => q.content.startsWith('第二题'));
  assert.ok(q2);
  assert.equal(dashboard.questions.length, 2);

  await assert.rejects(() => host('host_set_revive_cards', secret, '', 1), /工号/);
  await assert.rejects(() => host('host_set_revive_cards', secret, 'E001', 0), /1–100/);
  await assert.rejects(() => host('host_set_revive_cards', secret, 'E001', 101), /1–100/);
  await host('host_set_revive_cards', secret, ' E001 ', 1);
  await host('host_set_revive_cards', secret, 'E003', 2);
  await host('host_set_revive_cards', secret, 'E005', 1);
  await host('host_set_revive_cards', secret, 'E006', 2);

  const register = (n, dept, name, no) => {
    asUser(db, U(n));
    return call(db, 'select public.register_participant($1, $2, $3) as result', [dept, name, no]);
  };
  const state = async (n) => { await asUser(db, U(n)); return call(db, 'select public.get_play_state() as result'); };
  const submit = (n, q, option) => { asUser(db, U(n)); return call(db, 'select public.submit_answer($1, $2) as result', [q, option]); };

  let me1 = await register(1, '研发部', '张三', ' E001 ');
  assert.equal(me1.employee_no, 'E001');
  assert.equal(me1.revive_cards, 1);
  assert.equal(me1.name, '张三');
  let me2 = await register(2, '市场部', '李四', 'E002');
  assert.equal(me2.revive_cards, 0);
  const me3 = await register(3, '产品部', '王五', 'E003');
  assert.equal(me3.revive_cards, 2);
  await assert.rejects(() => register(4, '', '赵六', 'E004'), /请填写部门/);
  const me4 = await register(4, '运营部', '赵六', 'E004');
  assert.equal(me4.eliminated, false);
  const me5 = await register(5, '财务部', '钱七', 'E005');
  assert.equal(me5.revive_cards, 1);
  // E006 has revive cards pre-assigned by the host, but has not registered yet (no auth user).

  let state1 = await state(1);
  assert.equal(state1.activity.status, 'waiting');
  assert.equal(state1.question, null);
  assert.equal(state1.me.employee_no, 'E001');
  await asUser(db, '');
  await assert.rejects(() => call(db, 'select public.get_play_state() as result'), /请先建立答题会话/);

  dashboard = await host('host_publish_question', secret, q1.id);
  assert.equal(dashboard.activity.status, 'counting');
  assert.equal(dashboard.activity.current_question_id, q1.id);
  assert.equal(dashboard.activity.revealed_at, null);
  assert.equal(dashboard.questions.find((q) => q.id === q1.id).round_position, 1, 'first published question of a round is number 1');
  const end = new Date(dashboard.activity.countdown_end).getTime();
  assert.ok(end > Date.now() + 10_000 && end < Date.now() + 20_000, 'deadline uses the stored 15 seconds');
  await assert.rejects(() => host('host_publish_question', secret, q2.id), /尚未公布答案/);
  await assert.rejects(() => host('host_delete_question', secret, q1.id), /正在使用/);

  state1 = await state(1);
  assert.equal(state1.question.id, q1.id);
  assert.equal(state1.question.position, 1);
  assert.equal(state1.question.total_questions, 2);
  assert.equal(state1.review, null);
  assert.equal('correct_option' in state1.question, false, 'correct answer never reaches participants early');
  assert.equal(state1.my_answer, null);

  const submitted1 = await submit(1, q1.id, 'A');
  assert.equal(submitted1.my_answer.selected_option, 'A');
  assert.equal(submitted1.my_answer.is_correct, null, 'cannot learn correctness before reveal');
  assert.equal(submitted1.review, null);
  await assert.rejects(() => submit(1, q1.id, 'B'), /已提交过本题答案/);
  await assert.rejects(() => submit(2, q1.id, 'E'), /选项无效/);
  await assert.rejects(() => submit(2, q2.id, 'C'), /当前题目不可作答/);

  await submit(2, q1.id, 'C'); // wrong, no revive card
  await submit(3, q1.id, 'B'); // correct, keeps 2 cards
  // U4 and U5 deliberately submit nothing for Q1; U4 has no card, U5 has one.

  // Force the deadline into the past to prove the server enforces it.
  await db.query("update public.activities set countdown_end = now() - interval '1 second' where id = 1");
  await asUser(db, U(4));
  await assert.rejects(() => submit(4, q1.id, 'A'), /答题时间已结束，无法提交/);

  dashboard = await host('host_dashboard', secret);
  const dq1 = dashboard.questions.find((q) => q.id === q1.id);
  assert.equal(dq1.answer_count, 3);
  assert.equal(dq1.correct_count, 1);

  await assert.rejects(() => host('host_reveal_answer', 'wrong'), /主持人身份校验失败/);
  dashboard = await host('host_reveal_answer', secret);
  assert.equal(dashboard.activity.status, 'reviewing');
  assert.ok(dashboard.activity.revealed_at);

  state1 = await state(1);
  assert.equal(state1.my_answer.is_correct, false);
  assert.equal(state1.me.revive_cards, 0);
  assert.equal(state1.me.eliminated, false, 'one card was spent and still eligible');
  assert.equal(state1.review.correct_option, 'B');
  assert.equal(state1.review.total_count, 3);
  assert.deepEqual(
    Object.fromEntries(Object.entries(state1.review.option_counts).filter(([k]) => ['A', 'B', 'C'].includes(k)).map(([k, v]) => [k, Number(v)])),
    { A: 1, B: 1, C: 1 },
  );

  let state2 = await state(2);
  assert.equal(state2.me.eliminated, true, 'wrong with zero cards loses eligibility');
  assert.equal(state2.my_answer.is_correct, false);
  const state3 = await state(3);
  assert.equal(state3.my_answer.is_correct, true);
  assert.equal(state3.me.revive_cards, 2);
  const state4 = await state(4);
  assert.equal(state4.my_answer, null);
  assert.equal(state4.me.revive_cards, 0);
  assert.equal(state4.me.eliminated, true, 'unanswered with zero cards loses eligibility');

  const state5First = await state(5);
  assert.equal(state5First.my_answer, null);
  assert.equal(state5First.me.revive_cards, 0);
  assert.equal(state5First.me.eliminated, false, 'unanswered with one card spends it but stays eligible');

  const unregistered = (await db.query("select auth_user_id, revive_cards, eliminated from public.participants where employee_no = 'E006'")).rows[0];
  assert.equal(unregistered.auth_user_id, null, 'host pre-assigned card does not register the participant');
  assert.equal(unregistered.revive_cards, 2, 'unanswered rule does not touch not-yet-registered rows');
  assert.equal(unregistered.eliminated, false);

  const hist1 = await (async () => { await asUser(db, U(1)); return call(db, 'select public.get_my_history() as result'); })();
  assert.equal(hist1.length, 1);
  assert.equal(hist1[0].question_no, 1);
  assert.equal(hist1[0].is_correct, false);
  assert.equal(hist1[0].selected_content, '选项一');
  const hist3 = await (async () => { await asUser(db, U(3)); return call(db, 'select public.get_my_history() as result'); })();
  assert.equal(hist3[0].is_correct, true);
  const hist4 = await (async () => { await asUser(db, U(4)); return call(db, 'select public.get_my_history() as result'); })();
  assert.deepEqual(hist4, []);

  await assert.rejects(() => submit(2, q1.id, 'B'), /当前题目不可作答/);
  await assert.rejects(() => host('host_publish_question', secret, q1.id), /已经发布过，不能重复发布/);
  dashboard = await host('host_publish_question', secret, q2.id);
  assert.equal(dashboard.questions.find((q) => q.id === q2.id).round_position, 2);
  await asUser(db, U(2));
  await assert.rejects(() => submit(2, q2.id, 'C'), /您已失去本轮答题资格/);
  await submit(1, q2.id, 'A'); // wrong, no card left → eliminated after reveal
  await submit(3, q2.id, 'C'); // correct
  await assert.rejects(() => submit(4, q2.id, 'B'), /您已失去本轮答题资格/);
  await submit(5, q2.id, 'C'); // spent the missed-question card, then answered correctly → still eligible
  await host('host_reveal_answer', secret);

  state1 = await state(1);
  assert.equal(state1.me.eliminated, true);
  assert.equal(state1.me.revive_cards, 0);
  assert.equal(state1.question.position, 2);
  state2 = await state(2);
  assert.equal(state2.me.eliminated, true);
  const state3b = await state(3);
  assert.equal(state3b.me.eliminated, false);
  assert.equal(state3b.me.revive_cards, 2);
  const state4b = await state(4);
  assert.equal(state4b.me.eliminated, true);
  const state5b = await state(5);
  assert.equal(state5b.me.eliminated, false);
  assert.equal(state5b.me.revive_cards, 0);
  assert.equal(state5b.my_answer.is_correct, true);

  // Publishing before reveal, after cards, and resetting preserves the intended state.
  await host('host_set_revive_cards', secret, 'E001', 3);
  state1 = await state(1);
  assert.equal(state1.me.revive_cards, 3);
  assert.equal(state1.me.eliminated, false, 'granting a revive card restores eligibility');

  dashboard = await host('host_create_question', secret, '第三题：正确答案是 D？', JSON.stringify(options1), 'D');
  const q3 = dashboard.questions.find((q) => q.content.startsWith('第三题'));
  await host('host_publish_question', secret, q3.id);
  await submit(1, q3.id, 'A');
  await host('host_reveal_answer', secret);

  state1 = await state(1);
  assert.equal(state1.me.eliminated, false);
  assert.equal(state1.me.revive_cards, 2, 'second wrong answer spent another card');
  const state3c = await state(3);
  assert.equal(state3c.me.eliminated, false);
  assert.equal(state3c.me.revive_cards, 1, 'correct earlier, but unanswered Q3 still spends one card');
  const state5c = await state(5);
  assert.equal(state5c.me.eliminated, true, 'unanswered with no cards after Q2 spends nothing but loses eligibility');
  assert.equal(state5c.me.revive_cards, 0);
  assert.equal(state5c.my_answer, null);
  const unregisteredAfterQ3 = (await db.query("select revive_cards, eliminated from public.participants where employee_no = 'E006'")).rows[0];
  assert.equal(unregisteredAfterQ3.revive_cards, 2, 'unregistered row still untouched after more reveals');
  assert.equal(unregisteredAfterQ3.eliminated, false);

  dashboard = await host('host_reset_activity', secret);
  assert.equal(dashboard.activity.status, 'waiting');
  assert.equal(dashboard.activity.current_question_id, null);
  assert.equal(dashboard.activity.countdown_end, null);
  assert.equal(dashboard.activity.duration_seconds, 15, 'duration setting survives reset');
  assert.equal(dashboard.questions.length, 3, 'questions survive reset');
  assert.equal(dashboard.questions.every((q) => q.answer_count === 0 && q.correct_count === 0), true);
  assert.equal(dashboard.questions.every((q) => q.published_at === null), true, 'reset clears published labels for the next round');
  assert.equal(dashboard.questions.every((q) => q.round_position === null), true, 'reset clears round-relative numbering');
  const resetState1 = await state(1);
  assert.equal(resetState1.me.eliminated, false);
  assert.equal(resetState1.me.revive_cards, 2, 'remaining cards survive reset');
  assert.deepEqual(await call(db, 'select public.get_my_history() as result'), []);

  // Same browser cannot silently switch employee number; a new browser can resume with matching details.
  await assert.rejects(() => register(1, '研发部', '张三', 'E009'), /当前会话已登记工号 E001/);
  const oldParticipantId = resetState1.me.id;
  await asUser(db, U(6));
  await assert.rejects(() => call(db, 'select public.register_participant($1, $2, $3) as result', ['研发部', '冒名者', 'E001']), /请核对部门与姓名/);
  await asUser(db, U(6));
  const resumed = await call(db, 'select public.register_participant($1, $2, $3) as result', ['研发部', '张三', 'E001']);
  assert.equal(resumed.id, oldParticipantId);
  state1 = await state(1);
  assert.equal(state1.me, null, 'old browser lost the binding after rebind');
  const resumedState = await state(6);
  assert.equal(resumedState.me.id, oldParticipantId);
  assert.equal(resumedState.me.revive_cards, 2);
  assert.equal(resumedState.me.eliminated, false);

  // Initializing starts a new round: every bank question may be published again, and numbering restarts at 1.
  await host('host_reset_activity', secret);
  dashboard = await host('host_publish_question', secret, q2.id);
  assert.equal(dashboard.activity.status, 'counting');
  assert.equal(typeof dashboard.questions.find((q) => q.id === q2.id).published_at, 'string');
  assert.equal(dashboard.questions.find((q) => q.id === q2.id).round_position, 1, 'question 2 of the bank is question 1 of the new round');
  const newRoundState = await state(6);
  assert.equal(newRoundState.question.id, q2.id);
  assert.equal(newRoundState.question.position, 1, 'participant numbering restarts at 1 after reset');
  assert.equal(newRoundState.question.total_questions, 3);
  await assert.rejects(() => host('host_publish_question', secret, q2.id), /已经发布过，不能重复发布/);

  // Database privileges: anon/authenticated cannot touch tables directly.
  await asUser(db, U(3));
  await db.exec('set role authenticated');
  await assert.rejects(() => db.query('select public._round_settlement_summary() as result'), /permission denied/i);
  await assert.rejects(() => db.query('select * from public.questions'), /permission denied/i);
  await assert.rejects(() => db.query('select * from public.question_keys'), /permission denied/i);
  await assert.rejects(() => db.query('select * from public.answers'), /permission denied/i);
  await assert.rejects(() => db.query('select * from public.answer_drafts'), /permission denied/i);
  await assert.rejects(() => db.query('select * from public.revive_uses'), /permission denied/i);
  await assert.rejects(() => db.query('select * from public.participants'), /permission denied/i);
  const watchable = await db.query('select status from public.activities where id = 1');
  assert.equal(watchable.rows.length, 1, 'authenticated participants may watch only public activity state');
  await db.exec('reset role');

  await asUser(db, '');
  await db.exec('set role anon');
  await assert.rejects(() => db.query('select * from public.activities'), /permission denied/i);
  await assert.rejects(() => db.query('select * from public.questions'), /permission denied/i);
  await db.exec('reset role');

  await db.close();
});

test('saved selections auto-finalize at the deadline and publishing is one-time', { skip: !secret && 'HOST_DB_SECRET / .env.local not available' }, async () => {
  assert.ok(secret, 'HOST_DB_SECRET is required');
  const db = new PGlite();
  const options = [
    { key: 'A', text: '选项一' }, { key: 'B', text: '选项二' }, { key: 'C', text: '选项三' }, { key: 'D', text: '选项四' },
  ];
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    insert into auth.users (id) values ('${U(1)}'), ('${U(2)}'), ('${U(3)}');
  `);
  for (const file of migrationFiles()) {
    await db.exec(fs.readFileSync(new URL(file, migrationsDir), 'utf8'));
  }

  const host = (fn, ...params) => call(db, `select public.${fn}(${params.map((_, i) => `$${i + 1}`).join(', ')}) as result`, params);
  const state = async (n) => { await asUser(db, U(n)); return call(db, 'select public.get_play_state() as result'); };
  const selectOption = async (n, q, option) => {
    await asUser(db, U(n));
    return call(db, 'select public.save_selection($1, $2) as result', [q, option]);
  };
  const submit = async (n, q, option) => {
    await asUser(db, U(n));
    return call(db, 'select public.submit_answer($1, $2) as result', [q, option]);
  };
  const finalizeAs = async (n) => {
    await asUser(db, U(n));
    return call(db, 'select public.finalize_expired_answer() as result');
  };
  const register = async (n, dept, name, no) => {
    await asUser(db, U(n));
    return call(db, 'select public.register_participant($1, $2, $3) as result', [dept, name, no]);
  };

  let dashboard = await host('host_create_question', secret, '自动交卷测试：正确答案是 B？', JSON.stringify(options), 'B');
  const q1 = dashboard.questions[0];
  assert.equal(q1.published_at, null, 'new question starts unpublished');
  dashboard = await host('host_publish_question', secret, q1.id);
  assert.equal(typeof dashboard.questions[0].published_at, 'string', 'publish marks the question');
  assert.equal(dashboard.questions[0].round_position, 1);

  await register(1, '研发部', '甲', 'D001');
  await register(2, '研发部', '乙', 'D002');
  await register(3, '研发部', '丙', 'D003');

  // First click A, then click C: the last selected option wins, without pressing submit.
  await selectOption(1, q1.id, 'A');
  await selectOption(1, q1.id, 'C');
  let state1 = await state(1);
  assert.equal(state1.my_answer, null, 'a saved selection is not yet a finalized answer');
  assert.equal(state1.my_selection.selected_option, 'C', 'the last selected option replaces the earlier one');
  state1 = await state(1);
  assert.equal(state1.my_selection.selected_option, 'C', 'the selected option survives a state reload');

  // User 2 picks the correct option B as a draft and never presses submit either.
  await selectOption(2, q1.id, 'B');
  let state2 = await state(2);
  assert.equal(state2.my_answer, null);
  assert.equal(state2.my_selection.selected_option, 'B');

  await assert.rejects(() => selectOption(1, q1.id, 'E'), /选项无效/);

  // Before the deadline, finalize is a no-op: only an explicit submit should finalize early.
  let earlyFinalize = await finalizeAs(1);
  assert.equal(earlyFinalize.my_answer, null, 'early finalize does not submit before time is up');
  assert.equal(earlyFinalize.my_selection.selected_option, 'C');

  await db.query("update public.activities set countdown_end = now() - interval '1 second' where id = 1");
  await assert.rejects(() => selectOption(1, q1.id, 'D'), /答题时间已结束，无法提交/);

  // User 1's timer hits zero: C becomes the finalized answer automatically.
  let finalized1 = await finalizeAs(1);
  assert.equal(finalized1.my_selection, null);
  assert.equal(finalized1.my_answer.selected_option, 'C');
  assert.equal(finalized1.my_answer.is_correct, null, 'correctness stays hidden until reveal');
  const finalizedAgain = await finalizeAs(1);
  assert.equal(finalizedAgain.my_answer.selected_option, 'C', 'finalize is idempotent');
  assert.equal(finalizedAgain.my_answer.submitted_at, finalized1.my_answer.submitted_at);
  await assert.rejects(() => submit(1, q1.id, 'D'), /答题时间已结束，无法提交/);

  dashboard = await host('host_dashboard', secret);
  let qState = dashboard.questions.find((q) => q.id === q1.id);
  assert.equal(qState.answer_count, 1, 'finalized auto-submission is counted');
  assert.equal(qState.correct_count, 0);

  // User 2 never calls finalize: host reveal must still finalize their saved B draft as correct.
  dashboard = await host('host_reveal_answer', secret);
  state1 = await state(1);
  assert.equal(state1.my_answer.selected_option, 'C');
  assert.equal(state1.my_answer.is_correct, false);
  assert.equal(state1.me.eliminated, true, 'wrong auto-submitted answer with no cards loses eligibility');
  state2 = await state(2);
  assert.equal(state2.my_answer.selected_option, 'B');
  assert.equal(state2.my_answer.is_correct, true, 'saved draft is graded on host reveal');
  assert.equal(state2.me.eliminated, false);
  const state3 = await state(3);
  assert.equal(state3.my_answer, null, 'a participant who never selected anything stays unanswered');
  assert.equal(state3.my_selection, null);
  assert.equal(state3.me.eliminated, true, 'unanswered still counts as wrong for revive cards');

  qState = (await host('host_dashboard', secret)).questions.find((q) => q.id === q1.id);
  assert.equal(qState.answer_count, 2);
  assert.equal(qState.correct_count, 1);

  // The round is not over until reset: revealing does not clear published labels or allow republishing.
  await assert.rejects(() => host('host_publish_question', secret, q1.id), /已经发布过，不能重复发布/);

  // Clear the round: drafts/answers vanish and every bank question's published label is cleared.
  dashboard = await host('host_reset_activity', secret);
  assert.equal(dashboard.questions[0].published_at, null, 'reset clears the published label');
  assert.equal(dashboard.questions[0].round_position, null, 'reset clears round numbering');
  assert.equal((await db.query('select count(*)::int as n from public.answer_drafts')).rows[0].n, 0);
  assert.equal((await db.query('select count(*)::int as n from public.answers')).rows[0].n, 0);
  dashboard = await host('host_publish_question', secret, q1.id);
  assert.equal(dashboard.activity.status, 'counting', 'a question from the previous round can be published again');
  assert.equal(typeof dashboard.questions[0].published_at, 'string');
  assert.equal(dashboard.questions[0].round_position, 1, 'republished question starts at number 1 in the new round');
  await assert.rejects(() => host('host_publish_question', secret, q1.id), /已经发布过，不能重复发布/);

  // Reset again to start another clean round for the explicit-submit check below.
  dashboard = await host('host_reset_activity', secret);
  assert.equal(dashboard.questions[0].published_at, null);
  assert.equal(dashboard.questions[0].round_position, null);

  // A brand-new question can be published, selected (last wins) and then submitted explicitly.
  dashboard = await host('host_create_question', secret, '提交测试：正确答案是 A？', JSON.stringify(options), 'A');
  const q2 = dashboard.questions.find((q) => q.content.startsWith('提交测试'));
  assert.equal(q2.published_at, null);
  dashboard = await host('host_publish_question', secret, q2.id);
  assert.equal(dashboard.questions.find((q) => q.id === q2.id).round_position, 1);
  await selectOption(1, q2.id, 'A');
  await selectOption(1, q2.id, 'D');
  const submitted = await submit(1, q2.id, 'D');
  assert.equal(submitted.my_answer.selected_option, 'D', 'explicit submit finalizes the chosen option');
  assert.equal(submitted.my_selection, null);
  assert.equal(submitted.my_answer.is_correct, null);
  await assert.rejects(() => selectOption(1, q2.id, 'A'), /已提交过本题答案，不能修改/);
  await assert.rejects(() => submit(1, q2.id, 'A'), /已提交过本题答案/);

  await db.close();
});

test('host round settlement counts revive-card passes and splits the prize pool equally', { skip: !secret && 'HOST_DB_SECRET / .env.local not available' }, async () => {
  assert.ok(secret, 'HOST_DB_SECRET is required');
  const db = new PGlite();
  const options = [
    { key: 'A', text: '选项一' }, { key: 'B', text: '选项二' }, { key: 'C', text: '选项三' },
  ];
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    insert into auth.users (id) values
      ('${U(1)}'), ('${U(2)}'), ('${U(3)}'), ('${U(4)}'), ('${U(5)}');
  `);
  for (const file of migrationFiles()) {
    await db.exec(fs.readFileSync(new URL(file, migrationsDir), 'utf8'));
  }

  const host = (fn, ...params) => call(db, `select public.${fn}(${params.map((_, i) => `$${i + 1}`).join(', ')}) as result`, params);
  const register = async (n, dept, name, no) => {
    await asUser(db, U(n));
    return call(db, 'select public.register_participant($1, $2, $3) as result', [dept, name, no]);
  };
  const submit = async (n, q, option) => {
    await asUser(db, U(n));
    return call(db, 'select public.submit_answer($1, $2) as result', [q, option]);
  };
  const state = async (n) => {
    await asUser(db, U(n));
    return call(db, 'select public.get_play_state() as result');
  };
  const summary = () => host('host_round_summary', secret);
  const names = (result) => result.participants.map((p) => p.name).sort();

  await assert.rejects(() => host('host_round_summary', 'wrong-secret'), /主持人身份校验失败/);
  let result = await summary();
  assert.deepEqual(result, {
    question_count: 0,
    qualified_count: 0,
    prize_pool: 0,
    per_person_amount: 0,
    participants: [],
  });

  let dashboard = await host('host_create_question', secret, '结算第一题（正确 A）', JSON.stringify(options), 'A');
  const q1 = dashboard.questions[0];
  dashboard = await host('host_create_question', secret, '结算第二题（正确 A）', JSON.stringify(options), 'A');
  const q2 = dashboard.questions.find((q) => q.content.startsWith('结算第二题'));
  dashboard = await host('host_create_question', secret, '结算第三题（正确 A）', JSON.stringify(options), 'A');
  const q3 = dashboard.questions.find((q) => q.content.startsWith('结算第三题'));

  await register(1, '研发部', '甲', 'S001');
  await register(2, '研发部', '乙', 'S002');
  await register(3, '市场部', '丙', 'S003');
  await register(4, '市场部', '丁', 'S004');
  await register(5, '产品部', '戊', 'S006');
  await host('host_set_revive_cards', secret, 'S001', 10);
  await host('host_set_revive_cards', secret, 'S002', 10);
  await host('host_set_revive_cards', secret, 'S004', 1);
  // Pre-created host row without registration must never appear in the summary.
  await host('host_set_revive_cards', secret, 'S005', 2);
  await host('host_set_duration', secret, 120);

  await assert.rejects(() => host('host_set_prize_pool', secret, -1), /0–1000000/);
  await assert.rejects(() => host('host_set_prize_pool', secret, 1.234), /两位小数/);
  await assert.rejects(() => host('host_set_prize_pool', secret, 1000000.01), /0–1000000/);
  dashboard = await host('host_set_prize_pool', secret, 50);
  assert.equal(Number(dashboard.activity.prize_pool), 50);

  // Q1: 甲、乙、丙、戊 correct; 丁 wrong but has 1 revive card, so 丁 passes via revive card.
  await host('host_publish_question', secret, q1.id);
  await submit(1, q1.id, 'A');
  await submit(2, q1.id, 'A');
  await submit(3, q1.id, 'A');
  await submit(4, q1.id, 'B');
  await submit(5, q1.id, 'A');
  await host('host_reveal_answer', secret);
  result = await summary();
  assert.equal(result.question_count, 1);
  assert.equal(result.qualified_count, 5, 'wrong answer with a revive card still counts as clearing the question');
  assert.deepEqual(names(result), ['丙', '丁', '乙', '戊', '甲'].sort());
  assert.equal(Number(result.prize_pool), 50);
  assert.equal(Number(result.per_person_amount), 10, '50 split across 5 qualifiers is 10 each');
  let reviveUseNames = (await db.query(`
    select p.name from public.revive_uses r
    join public.participants p on p.id = r.participant_id
    order by p.name
  `)).rows.map((row) => row.name);
  assert.deepEqual(reviveUseNames, ['丁']);

  // Q2: 丙 has no revive card and is wrong, so 丙 is eliminated; the other four clear Q2.
  await host('host_publish_question', secret, q2.id);
  await submit(1, q2.id, 'A');
  await submit(2, q2.id, 'A');
  await submit(3, q2.id, 'B');
  await submit(4, q2.id, 'A');
  await submit(5, q2.id, 'A');
  await host('host_reveal_answer', secret);
  result = await summary();
  assert.equal(result.question_count, 2);
  assert.equal(result.qualified_count, 4);
  assert.deepEqual(names(result), ['丁', '乙', '戊', '甲'].sort());
  assert.equal(Number(result.per_person_amount), 12.5, '50 split across 4 qualifiers is 12.5 each');

  // Q3: 乙 leaves it unanswered but has revive cards, so 乙 passes via revive card.
  // 丙 is already eliminated and cannot answer; 甲、丁、戊 answer correctly.
  await host('host_publish_question', secret, q3.id);
  await submit(1, q3.id, 'A');
  await assert.rejects(() => submit(3, q3.id, 'A'), /您已失去本轮答题资格/);
  await submit(4, q3.id, 'A');
  await submit(5, q3.id, 'A');
  await host('host_reveal_answer', secret);
  result = await summary();
  assert.equal(result.question_count, 3);
  assert.equal(result.qualified_count, 4, 'correct answer and revive-card passes both qualify');
  assert.deepEqual(names(result), ['丁', '乙', '戊', '甲'].sort());
  assert.equal(Number(result.prize_pool), 50);
  assert.equal(Number(result.per_person_amount), 12.5);
  for (const participant of result.participants) {
    assert.deepEqual(Object.keys(participant).sort(), ['department', 'employee_no', 'id', 'name']);
  }
  assert.equal(result.participants.every((p) => typeof p.name === 'string' && typeof p.department === 'string'), true);
  assert.equal(result.participants.every((p) => p.name !== '丙'), true, 'eliminated participant is not a qualifier');
  assert.equal(result.participants.some((p) => p.name === '丁'), true, 'prior wrong answer with revive-card pass is included');
  assert.equal(result.participants.some((p) => p.name === '乙'), true, 'unanswered with revive-card pass is included');
  reviveUseNames = (await db.query(`
    select p.name from public.revive_uses r
    join public.participants p on p.id = r.participant_id
    order by p.name
  `)).rows.map((row) => row.name);
  assert.deepEqual(reviveUseNames.sort(), ['丁', '乙'].sort());

  // Before the host clicks settle, participants do not receive a settlement.
  let participantState = await state(1);
  assert.equal(participantState.settlement, null);
  await assert.rejects(() => host('host_settle_round', 'wrong-secret'), /主持人身份校验失败/);

  // Settling stamps the activity row and broadcasts the same settlement to participants.
  let settled = await host('host_settle_round', secret);
  assert.equal(settled.qualified_count, 4);
  assert.equal(Number(settled.prize_pool), 50);
  assert.equal(Number(settled.per_person_amount), 12.5);
  participantState = await state(1);
  assert.ok(participantState.settlement, 'participants receive the settlement after the host clicks it');
  assert.equal(participantState.settlement.qualified_count, 4);
  assert.equal(Number(participantState.settlement.prize_pool), 50);
  assert.equal(Number(participantState.settlement.per_person_amount), 12.5);
  assert.equal(typeof participantState.settlement.settled_at, 'string');
  assert.deepEqual(names(participantState.settlement), names(result));
  const anotherParticipantState = await state(5);
  assert.equal(anotherParticipantState.settlement.settled_at, participantState.settlement.settled_at, 'all participants receive the same settlement');

  // Clicking settle again re-broadcasts with a newer settled_at.
  await host('host_settle_round', secret);
  const rebroadcastState = await state(1);
  assert.equal(rebroadcastState.settlement.settled_at >= participantState.settlement.settled_at, true);

  // Publishing a new question closes the previous settlement; resetting also clears it.
  dashboard = await host('host_create_question', secret, '结算后新题（正确 A）', JSON.stringify(options), 'A');
  const q4 = dashboard.questions.find((q) => q.content.startsWith('结算后新题'));
  await host('host_publish_question', secret, q4.id);
  participantState = await state(1);
  assert.equal(participantState.settlement, null, 'publishing a new question closes the settlement');
  await host('host_reset_activity', secret);

  // Resetting ends the round, clearing published questions, revive-use records and the prize pool.
  result = await summary();
  assert.deepEqual(result, {
    question_count: 0,
    qualified_count: 0,
    prize_pool: 0,
    per_person_amount: 0,
    participants: [],
  });
  assert.equal((await db.query('select count(*)::int as n from public.revive_uses')).rows[0].n, 0);
  assert.equal((await state(1)).settlement, null, 'reset also closes the settlement');

  // Authenticated participants must not be able to read the host summary RPC directly.
  await asUser(db, U(1));
  await db.exec('set role authenticated');
  await assert.rejects(() => db.query("select public.host_round_summary('x') as result"), /permission denied/i);
  await db.exec('reset role');

  await db.close();
});

test('upgrading an existing database marks pre-existing questions published exactly once', async () => {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
  `);
  const files = migrationFiles();
  const baseFiles = files.filter((file) => file.startsWith('20261221000000') || file.startsWith('20261221001000'));
  const patchFiles = files.filter((file) => !baseFiles.includes(file));
  for (const file of baseFiles) {
    await db.exec(fs.readFileSync(new URL(file, migrationsDir), 'utf8'));
  }
  await db.query("insert into public.questions (id, content, options) values ($1, '旧题', '[{\"key\":\"A\",\"text\":\"一\"}]')", [U(1)]);
  await db.query("insert into public.question_keys (question_id, correct_option) values ($1, 'A')", [U(1)]);
  for (const file of patchFiles) {
    await db.exec(fs.readFileSync(new URL(file, migrationsDir), 'utf8'));
  }
  assert.equal((await db.query("select published_at from public.questions where id = $1", [U(1)])).rows[0].published_at instanceof Date, true);

  // A question inserted after the upgrade is not touched when the migration is run again.
  await db.query("insert into public.questions (id, content, options) values ($1, '升级后的新题', '[{\"key\":\"A\",\"text\":\"一\"}]')", [U(2)]);
  await db.exec(fs.readFileSync(new URL(files.at(-1), migrationsDir), 'utf8'));
  assert.equal((await db.query('select published_at from public.questions where id = $1', [U(2)])).rows[0].published_at, null);
  await db.close();
});

test('every migration DELETE has a WHERE clause (Supabase safeupdate compatibility)', () => {
  const files = migrationFiles();
  assert.ok(files.length >= 4);
  for (const file of files) {
    const sql = fs.readFileSync(new URL(file, migrationsDir), 'utf8');
    for (const match of sql.matchAll(/\bdelete\s+from\b[^;]*;/gi)) {
      assert.match(match[0], /\bwhere\b/i, `${file}: ${match[0].replace(/\s+/g, ' ').slice(0, 100)}`);
    }
  }
});
