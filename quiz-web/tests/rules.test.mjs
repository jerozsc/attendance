import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DURATION_PRESETS,
  emptyDraft,
  formatMoney,
  formatQuestionNumber,
  MAX_DURATION,
  MAX_OPTION_LENGTH,
  MAX_QUESTION_LENGTH,
  MAX_REVIVE_CARDS,
  MIN_DURATION,
  MIN_REVIVE_CARDS,
  parseIntegerInRange,
  parsePrizeAmount,
  percentage,
  remainingSeconds,
  validateParticipantInfo,
  validateQuestionDraft,
} from '../lib/rules.ts';

test('constants match the agreed activity limits', () => {
  assert.deepEqual([...DURATION_PRESETS], [5, 10, 15, 20, 30, 60]);
  assert.equal(MIN_DURATION, 5);
  assert.equal(MAX_DURATION, 120);
  assert.equal(MIN_REVIVE_CARDS, 1);
  assert.equal(MAX_REVIVE_CARDS, 100);
  assert.equal(MAX_QUESTION_LENGTH, 2000);
  assert.equal(MAX_OPTION_LENGTH, 500);
});

test('empty draft is rejected before any write', () => {
  const result = validateQuestionDraft(emptyDraft());
  assert.equal(result.ok, false);
  assert.match(result.error, /请输入题目内容/);
});

test('valid draft is trimmed, blank options removed, order preserved', () => {
  const result = validateQuestionDraft({
    content: '  复活卡什么时候自动使用？  ',
    options: [
      { key: 'A', text: '  ' },
      { key: 'B', text: '  答错且还有复活卡时  ' },
      { key: 'C', text: '倒计时结束时' },
      { key: 'D', text: '' },
    ],
    correctAnswer: 'B',
  });
  assert.equal(result.ok, true);
  assert.equal(result.value.content, '复活卡什么时候自动使用？');
  assert.deepEqual(result.value.options, [
    { key: 'B', text: '答错且还有复活卡时' },
    { key: 'C', text: '倒计时结束时' },
  ]);
  assert.equal(result.value.correctAnswer, 'B');
});

test('a question may have only one filled option, which must be the correct one', () => {
  const one = validateQuestionDraft({
    content: '只有一个选项',
    options: [
      { key: 'A', text: '唯一选项' },
      { key: 'B', text: '' },
      { key: 'C', text: ' ' },
      { key: 'D', text: '' },
    ],
    correctAnswer: 'A',
  });
  assert.equal(one.ok, true);
  assert.equal(one.value.options.length, 1);

  const wrongKey = validateQuestionDraft({
    content: '只有一个选项',
    options: [{ key: 'A', text: '唯一选项' }],
    correctAnswer: 'B',
  });
  assert.equal(wrongKey.ok, false);
  assert.match(wrongKey.error, /正确答案必须是已填写的选项之一/);
});

test('invalid keys, duplicate keys, unknown shapes and overlong text are rejected', () => {
  assert.equal(validateQuestionDraft(null).ok, false);
  assert.equal(validateQuestionDraft({ content: '题', options: 'A', correctAnswer: 'A' }).ok, false);
  assert.equal(
    validateQuestionDraft({ content: '题', options: [{ key: 'E', text: '选项' }], correctAnswer: 'E' }).ok,
    false,
  );
  assert.equal(
    validateQuestionDraft({
      content: '题',
      options: [{ key: 'A', text: '一' }, { key: 'A', text: '二' }],
      correctAnswer: 'A',
    }).ok,
    false,
  );
  assert.equal(validateQuestionDraft({ content: '题', options: [null], correctAnswer: 'A' }).ok, false);
  assert.equal(
    validateQuestionDraft({ content: 'x'.repeat(MAX_QUESTION_LENGTH + 1), options: [{ key: 'A', text: '一' }], correctAnswer: 'A' }).ok,
    false,
  );
  assert.equal(
    validateQuestionDraft({ content: '题', options: [{ key: 'A', text: 'x'.repeat(MAX_OPTION_LENGTH + 1) }], correctAnswer: 'A' }).ok,
    false,
  );
  assert.equal(
    validateQuestionDraft({ content: '题', options: [{ key: 'A', text: '一' }], correctAnswer: 'a' }).ok,
    false,
    'correct answer must be an uppercase key',
  );
});

test('duration and revive card counts are strict integers in range', () => {
  assert.equal(parseIntegerInRange(5, 5, 120), 5);
  assert.equal(parseIntegerInRange('120', 5, 120), 120);
  assert.equal(parseIntegerInRange(' 10 ', 5, 120), 10);
  for (const invalid of [4, 121, 5.5, -10, '', ' ', 'abc', null, undefined, true, [], {}]) {
    assert.equal(parseIntegerInRange(invalid, 5, 120), null, `invalid duration ${String(invalid)}`);
  }
  assert.equal(parseIntegerInRange(1, 1, 100), 1);
  assert.equal(parseIntegerInRange(100, 1, 100), 100);
  assert.equal(parseIntegerInRange(0, 1, 100), null);
  assert.equal(parseIntegerInRange(101, 1, 100), null);
});

test('participant info is trimmed and requires all three fields', () => {
  const valid = validateParticipantInfo({ department: ' 研发部 ', name: ' 张三 ', employee_no: ' E001 ' });
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.value, { department: '研发部', name: '张三', employee_no: 'E001' });

  for (const bad of [
    { department: '', name: '张三', employee_no: 'E001' },
    { department: '研发部', name: ' ', employee_no: 'E001' },
    { department: '研发部', name: '张三', employee_no: '' },
    { department: '研发部', name: '张三' },
    null,
  ]) {
    const result = validateParticipantInfo(bad);
    assert.equal(result.ok, false);
    assert.match(result.error, /请填写完整信息/);
  }
  assert.equal(validateParticipantInfo({ department: 'x'.repeat(81), name: '张三', employee_no: 'E001' }).ok, false);
  assert.equal(validateParticipantInfo({ department: '研发部', name: '张三', employee_no: 'x'.repeat(51) }).ok, false);
});

test('remaining seconds round up and stop at zero', () => {
  const end = '2026-12-21T12:00:10.000Z';
  assert.equal(remainingSeconds(end, Date.parse('2026-12-21T12:00:00.000Z')), 10);
  assert.equal(remainingSeconds(end, Date.parse('2026-12-21T12:00:00.100Z')), 10);
  assert.equal(remainingSeconds(end, Date.parse('2026-12-21T12:00:09.001Z')), 1);
  assert.equal(remainingSeconds(end, Date.parse('2026-12-21T12:00:10.000Z')), 0);
  assert.equal(remainingSeconds(end, Date.parse('2026-12-21T12:00:11.000Z')), 0);
  assert.equal(remainingSeconds(null, Date.now()), 0);
  assert.equal(remainingSeconds('not-a-date', Date.now()), 0);
});

test('statistics percentages are rounded, bounded, and safe with zero total', () => {
  assert.equal(percentage(1, 3), 33);
  assert.equal(percentage(2, 3), 67);
  assert.equal(percentage(0, 0), 0);
  assert.equal(percentage(1, 0), 0);
  assert.equal(percentage(10, 2), 100);
  assert.equal(percentage(-5, 10), 0);
  assert.equal(percentage(Number.NaN, 10), 0);
  assert.equal(formatQuestionNumber(1), '01');
  assert.equal(formatQuestionNumber(12), '12');
  assert.equal(formatQuestionNumber(0), '01');
});

test('prize amount validation accepts yuan with at most two decimals and caps at 1,000,000', () => {
  assert.equal(parsePrizeAmount('50'), '50.00');
  assert.equal(parsePrizeAmount(' 12.5 '), '12.50');
  assert.equal(parsePrizeAmount(0), '0.00');
  assert.equal(parsePrizeAmount('1000000'), '1000000.00');
  for (const invalid of ['-1', '1.234', '1000000.01', 'abc', '', '1e3', '10000000', null, undefined, Number.NaN]) {
    assert.equal(parsePrizeAmount(invalid), null, `invalid prize: ${String(invalid)}`);
  }
  assert.equal(formatMoney(50), '50');
  assert.equal(formatMoney(12.5), '12.5');
  assert.equal(formatMoney('1000000'), '1,000,000');
  assert.equal(formatMoney('nope'), '0');
});
