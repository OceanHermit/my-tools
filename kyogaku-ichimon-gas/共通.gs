/**
 * 共通：Discord への送信と、失敗したときのやり直し
 *
 * Discord の Webhook URL はコードに書かない。
 * Apps Script の「プロジェクトの設定（歯車）」→「スクリプト プロパティ」に
 *   プロパティ: DISCORD_WEBHOOK_URL
 *   値:         https://discord.com/api/webhooks/...
 * を登録しておく。
 */

/** 1回の実行の中で試す回数と、待つ秒数（429 のときは Discord の指示が長ければそちらに合わせる） */
const SEND_WAITS_SEC = [10, 30, 60, 90];
/** 1回の実行で待ってよい合計（Apps Script は 6 分で打ち切られるので余裕を残す） */
const SEND_MAX_TOTAL_WAIT_SEC = 240;

/** 実行全体が失敗したとき、あとで自動でやり直す間隔と回数 */
const RETRY_AFTER_MIN = 20;
const RETRY_MAX_PER_DAY = 3;

/**
 * Discord にメッセージを送る。
 * 429（混雑・回数制限）や 5xx、通信エラーのときは待ってから送り直す。
 * それでもだめなら Error を投げる。
 */
function sendToDiscord(payload) {
  const url = PropertiesService.getScriptProperties().getProperty('DISCORD_WEBHOOK_URL');
  if (!url) {
    throw new Error('スクリプト プロパティに DISCORD_WEBHOOK_URL がありません（プロジェクトの設定で登録してください）');
  }

  const options = {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };

  let waited = 0;
  let lastError = '';

  for (let attempt = 0; attempt <= SEND_WAITS_SEC.length; attempt++) {
    let code = 0;
    let body = '';
    let headers = {};

    try {
      const res = UrlFetchApp.fetch(url, options);
      code = res.getResponseCode();
      body = res.getContentText();
      headers = res.getHeaders();
    } catch (e) {
      // 通信そのものの失敗（タイムアウト等）→ やり直す
      lastError = '通信エラー: ' + e;
    }

    if (code >= 200 && code < 300) return true;

    if (code) lastError = `Discord API Error (${code}): ${String(body).slice(0, 300)}`;

    // 400 / 401 / 404 などは何回送っても同じなので、すぐ止める
    const retryable = code === 0 || code === 429 || code >= 500;
    if (!retryable) throw new Error(lastError);

    if (attempt === SEND_WAITS_SEC.length) break;

    let waitSec = SEND_WAITS_SEC[attempt];
    const hinted = retryAfterSec_(headers, body);
    if (hinted > waitSec) waitSec = hinted;
    waitSec += Math.random() * 5; // ほかの実行と重ならないよう少しずらす

    if (waited + waitSec > SEND_MAX_TOTAL_WAIT_SEC) break;

    console.warn(`${lastError} → ${Math.round(waitSec)} 秒待って送り直します（${attempt + 1} 回目）`);
    Utilities.sleep(Math.round(waitSec * 1000));
    waited += waitSec;
  }

  throw new Error(lastError || 'Discord への送信に失敗しました');
}

/** 429 のときに Discord / Cloudflare が教えてくれる「何秒待て」を読む（なければ 0） */
function retryAfterSec_(headers, body) {
  const h = headers['Retry-After'] || headers['retry-after'];
  if (h && !isNaN(Number(h))) return Number(h);
  try {
    const j = JSON.parse(body);
    if (j && typeof j.retry_after === 'number') return j.retry_after;
  } catch (e) {
    // Cloudflare の 1015 は JSON ではないことがある
  }
  return 0;
}

/**
 * main を実行し、送信に失敗したら RETRY_AFTER_MIN 分後にやり直しを予約する。
 * 予約できる回数（1日 RETRY_MAX_PER_DAY 回）を使い切ったときだけ Error を投げる
 * （＝そのときだけ Gmail に失敗の通知が届く）。
 */
function runWithRetry_(main, retryHandlerName) {
  try {
    main();
    clearRetryCount_(retryHandlerName);
  } catch (e) {
    const n = retryCount_(retryHandlerName);
    if (n >= RETRY_MAX_PER_DAY) {
      clearRetryCount_(retryHandlerName);
      throw e;
    }
    setRetryCount_(retryHandlerName, n + 1);
    deleteTriggersFor_(retryHandlerName);
    ScriptApp.newTrigger(retryHandlerName).timeBased().after(RETRY_AFTER_MIN * 60 * 1000).create();
    console.warn(`失敗したので ${RETRY_AFTER_MIN} 分後にやり直します（${n + 1}/${RETRY_MAX_PER_DAY}）: ${e}`);
  }
}

/** やり直し用の一回きりトリガーを消す（やり直しが走ったら最初に呼ぶ） */
function deleteTriggersFor_(handlerName) {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === handlerName)
    .forEach(t => ScriptApp.deleteTrigger(t));
}

function retryKey_(name) {
  return 'RETRY_' + name;
}

function retryCount_(name) {
  const raw = PropertiesService.getScriptProperties().getProperty(retryKey_(name));
  if (!raw) return 0;
  const [day, n] = raw.split(':');
  return day === todayStr_() ? Number(n) || 0 : 0;
}

function setRetryCount_(name, n) {
  PropertiesService.getScriptProperties().setProperty(retryKey_(name), todayStr_() + ':' + n);
}

function clearRetryCount_(name) {
  PropertiesService.getScriptProperties().deleteProperty(retryKey_(name));
}

/** 今日の日付（日本時間）を "2026-12-07" の形で */
function todayStr_() {
  return Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
}

/** 文字数制限に合わせてテキストをカットする */
function truncateText(text, maxLength) {
  const str = String(text == null ? '' : text);
  if (str.length > maxLength) {
    return str.substring(0, maxLength - 3) + '...';
  }
  return str;
}
