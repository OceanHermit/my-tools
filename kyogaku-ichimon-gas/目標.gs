/**
 * 今日の目標共有：スプレッドシート「プラン」から今日の行を探し、
 * 全員の目標と試験までのカウントダウンを Discord へ送る
 *
 * シート「プラン」の形:
 *   A1: 試験名  B1: 試験日
 *   2行目: B列から右に名前
 *   3行目以降: A列に日付、B列から右に各自の目標
 *
 * トリガー（今のままでよい）:
 *   sendDailyGoalsToDiscord … 日付ベース 午前7〜8時
 */

const PLAN_SHEET_NAME = 'プラン';

/** トリガーから呼ばれる */
function sendDailyGoalsToDiscord() {
  runWithRetry_(dailyGoalsMain_, 'retryDailyGoals');
}

/** 失敗したときのやり直し（自動で作られる一回きりのトリガーから呼ばれる） */
function retryDailyGoals() {
  deleteTriggersFor_('retryDailyGoals');
  if (PropertiesService.getScriptProperties().getProperty('LAST_GOALS_DATE') === todayStr_()) return;
  runWithRetry_(dailyGoalsMain_, 'retryDailyGoals');
}

function dailyGoalsMain_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(PLAN_SHEET_NAME);
  if (!sheet) {
    console.error(`シート「${PLAN_SHEET_NAME}」が見つかりません。`);
    return;
  }

  // 1. 試験名と試験日の取得（A1, B1）
  const examName = sheet.getRange('A1').getValue();
  const examDateValue = sheet.getRange('B1').getValue();
  if (!examDateValue) {
    console.error('B1セルに試験日が入力されていません。');
    return;
  }
  const examDate = new Date(examDateValue);

  // 2. データの取得
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 3 || lastCol < 2) {
    console.error('データが不足しています。3行目以降に日付と目標を入力してください。');
    return;
  }
  const names = sheet.getRange(2, 2, 1, lastCol - 1).getValues()[0];
  const data = sheet.getRange(3, 1, lastRow - 2, lastCol).getValues();

  // 3. 今日の日付の行を探す
  const now = new Date();
  const todayTime = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

  let todayRow = null;
  for (let i = 0; i < data.length; i++) {
    if (!data[i][0]) continue;
    const rowDate = new Date(data[i][0]);
    if (isNaN(rowDate.getTime())) continue;
    const targetTime = new Date(rowDate.getFullYear(), rowDate.getMonth(), rowDate.getDate()).getTime();
    if (todayTime === targetTime) {
      todayRow = data[i];
      break;
    }
  }
  if (!todayRow) {
    console.log('今日の日付のデータが見つかりませんでした。');
    return;
  }

  // 4. 試験までのカウントダウン
  const diffDays = Math.ceil((examDate.getTime() - todayTime) / (1000 * 60 * 60 * 24));
  let countdownText = '';
  if (diffDays > 0) {
    countdownText = `🔥 **${examName}** まであと **${diffDays}** 日`;
  } else if (diffDays === 0) {
    countdownText = `🎯 **本日は ${examName} 当日です！**`;
  } else {
    countdownText = `✅ **${examName}** は終了しました`;
  }

  // 5. メッセージの組み立て
  let messageContent = '📅 **【今日の目標共有】**\n';
  messageContent += `${countdownText}\n`;
  messageContent += '------------------------------\n';

  let hasGoal = false;
  for (let j = 0; j < names.length; j++) {
    const name = names[j];
    const goal = todayRow[j + 1]; // B列(index 1)から目標が始まる
    if (name) {
      messageContent += `👤 **${name}**\n`;
      messageContent += `🎯 目標: ${goal || '（未入力）'}\n\n`;
      hasGoal = true;
    }
  }

  // 6. Discord へ送信（content の上限は 2000 文字）
  if (hasGoal) {
    sendToDiscord({ content: truncateText(messageContent, 2000) });
    PropertiesService.getScriptProperties().setProperty('LAST_GOALS_DATE', todayStr_());
  }
}
