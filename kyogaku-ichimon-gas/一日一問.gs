/**
 * 教学 一日一問：朝に問題、夕方に答えを Discord へ投稿する
 *
 * スプレッドシート「シート1」の準備（1行目は見出し）:
 *   A列: 問題集番号
 *   B列: 問題番号
 *   C列: 問題文
 *   D列: 答え
 *   E列: 解説（任意）
 *
 * トリガー（今のままでよい）:
 *   postMorningQuestion … 日付ベース 午前7〜8時
 *   postEveningAnswer   … 日付ベース 午後5〜6時
 * やり直し用のトリガー（retryMorningQuestion / retryEveningAnswer）は
 * 失敗したときだけ自動で作られ、走ったら自動で消える。手で作らなくてよい。
 */

const QUESTION_SHEET_NAME = 'シート1';

/** 朝の投稿（問題）。トリガーから呼ばれる */
function postMorningQuestion() {
  runWithRetry_(morningQuestionMain_, 'retryMorningQuestion');
}

/** 夕方の投稿（答え）。トリガーから呼ばれる */
function postEveningAnswer() {
  runWithRetry_(eveningAnswerMain_, 'retryEveningAnswer');
}

/** 朝の投稿のやり直し（自動で作られる一回きりのトリガーから呼ばれる） */
function retryMorningQuestion() {
  deleteTriggersFor_('retryMorningQuestion');
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('CURRENT_ACTIVE_DATE') === todayStr_()) return; // もう投稿できている
  runWithRetry_(morningQuestionMain_, 'retryMorningQuestion');
}

/** 夕方の投稿のやり直し */
function retryEveningAnswer() {
  deleteTriggersFor_('retryEveningAnswer');
  runWithRetry_(eveningAnswerMain_, 'retryEveningAnswer');
}

function questionSheet_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(QUESTION_SHEET_NAME);
  if (!sheet) throw new Error(`シート「${QUESTION_SHEET_NAME}」が見つかりません`);
  return sheet;
}

function morningQuestionMain_() {
  const props = PropertiesService.getScriptProperties();
  const data = questionSheet_().getDataRange().getValues();

  // 問題文（C列）が入っている行だけを出題対象にする（1行目は見出し）
  const validRows = [];
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][2]).trim() !== '') validRows.push(i);
  }
  if (validRows.length === 0) {
    console.error('スプレッドシートにデータがありません。');
    return;
  }

  let remainingIndices = getRemainingIndices(props, validRows);
  let resetNotice = '';
  if (remainingIndices.length === 0) {
    remainingIndices = validRows.slice();
    resetNotice = '🔄 全ての問題を一巡しました！リストをリセットして新しくランダムに出題を開始します。';
  }

  const randomIndex = Math.floor(Math.random() * remainingIndices.length);
  const selectedRowIndex = remainingIndices[randomIndex];
  const rest = remainingIndices.filter((_, k) => k !== randomIndex);

  const row = data[selectedRowIndex];
  const bookId = truncateText(row[0], 100);      // A列
  const questionId = truncateText(row[1], 100);  // B列
  const questionText = truncateText(row[2], 4000); // C列（Description の上限 4096）

  const payload = {
    embeds: [{
      title: '☀️ 今日の問題',
      description: `**出典: ${bookId} No.${questionId}**\n\n${questionText}`,
      color: 3447003,
      footer: { text: `未出題の残り: ${rest.length}問` },
      timestamp: new Date().toISOString()
    }]
  };
  if (resetNotice) payload.content = resetNotice; // 1回の送信にまとめて、送る回数を減らす

  // 送れたときだけ「出題済み」にする（失敗した問題が消えないように）
  sendToDiscord(payload);

  props.setProperties({
    CURRENT_ACTIVE_ROW: String(selectedRowIndex),
    CURRENT_ACTIVE_DATE: todayStr_(),
    REMAINING_INDICES: JSON.stringify(rest)
  });
}

function eveningAnswerMain_() {
  const props = PropertiesService.getScriptProperties();
  const activeRowIndex = props.getProperty('CURRENT_ACTIVE_ROW');
  const activeDate = props.getProperty('CURRENT_ACTIVE_DATE');

  // 今朝の問題が投稿できていなければ、答えも出さない（古い答えを出さないため）
  // （日付の記録がない＝改修前に出題した分は、そのまま答えを出す）
  if (!activeRowIndex || (activeDate && activeDate !== todayStr_())) {
    console.log('今日出題された問題が見つかりません。');
    return;
  }

  const data = questionSheet_().getDataRange().getValues();
  const row = data[parseInt(activeRowIndex, 10)];
  if (!row) return;

  // Discord の Field Value の上限（1024）に合わせてカット
  const answer = truncateText(String(row[3]).trim() || '（答えが未入力です）', 900); // D列
  const explanation = truncateText(String(row[4]).trim() || '解説はありません。', 1000); // E列

  const payload = {
    embeds: [{
      title: '🌙 今日の正解',
      fields: [
        { name: '答え（クリックで表示）', value: `|| ${answer} ||` },
        { name: '解説', value: explanation }
      ],
      color: 15105570,
      timestamp: new Date().toISOString()
    }]
  };

  sendToDiscord(payload);

  props.deleteProperty('CURRENT_ACTIVE_ROW');
  props.deleteProperty('CURRENT_ACTIVE_DATE');
}

/**
 * 補助関数：残りの行番号を取得（今ある問題の行だけに絞る）
 */
function getRemainingIndices(props, validRows) {
  const stored = props.getProperty('REMAINING_INDICES');
  if (!stored) return [];
  const valid = new Set(validRows);
  try {
    return JSON.parse(stored).filter(idx => valid.has(idx));
  } catch (e) {
    return [];
  }
}

/**
 * テスト実行用（エディタの「実行」から）
 */
function testMorning() {
  postMorningQuestion();
}

function testEvening() {
  postEveningAnswer();
}

/**
 * 出題の進み具合を初期状態に戻したい場合のみ実行してください。
 * （Webhook URL などの設定は消しません）
 */
function clearAllSettings() {
  const props = PropertiesService.getScriptProperties();
  ['CURRENT_ACTIVE_ROW', 'CURRENT_ACTIVE_DATE', 'REMAINING_INDICES'].forEach(k => props.deleteProperty(k));
  console.log('出題の記録をリセットしました。');
}
