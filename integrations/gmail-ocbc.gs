/**
 * Ivy Wallet — OCBC email auto-entries (Google Apps Script, runs in your own Google account).
 *
 * Every minute: finds new OCBC alert emails, sends each one to your Ivy Wallet site to be logged,
 * then moves the logged email to Gmail's Bin (recoverable for 30 days). Emails it can't
 * understand are NOT logged and NOT deleted: they get the label "Ivy/Needs review".
 *
 * Setup (once):
 *  1. script.google.com > New project, paste this file, save.
 *  2. Project Settings (gear) > Script properties > add:
 *       IVY_INGEST_KEY      = the key from Ivy Wallet > Settings > Email auto-entries
 *       TRASH_AFTER_LOGGING = true   (set false to keep emails and label them "Ivy/Logged")
 *  3. Run `installTrigger` once and approve the Gmail permission prompt.
 */

const IVY_URL = 'https://ivywallet.vercel.app/api/ingest'
const REVIEW_LABEL = 'Ivy/Needs review'
const QUERY = '(from:notifications@ocbc.com OR from:noreply@notify.ocbc.com) newer_than:3d -in:trash -label:ivy-needs-review'
const DONE_KEY = 'ivyProcessedIds'

function processOcbcAlerts() {
  const lock = LockService.getScriptLock()
  if (!lock.tryLock(5000)) return
  try {
    const props = PropertiesService.getScriptProperties()
    const key = props.getProperty('IVY_INGEST_KEY')
    if (!key) { console.warn('Set the IVY_INGEST_KEY script property first.'); return }
    const trash = (props.getProperty('TRASH_AFTER_LOGGING') || 'true') !== 'false'
    const done = JSON.parse(props.getProperty(DONE_KEY) || '[]')
    const seen = new Set(done)

    for (const thread of GmailApp.search(QUERY, 0, 30)) {
      for (const msg of thread.getMessages()) {
        const id = msg.getId()
        if (seen.has(id) || msg.isInTrash()) continue

        let res
        try {
          res = UrlFetchApp.fetch(IVY_URL, {
            method: 'post',
            contentType: 'application/json',
            headers: { Authorization: 'Bearer ' + key },
            payload: JSON.stringify({ messageId: id, subject: msg.getSubject(), body: msg.getPlainBody(), receivedAt: msg.getDate().getTime() }),
            muteHttpExceptions: true,
          })
        } catch (e) {
          // Network hiccup: leave the email and try again next minute (no failure email from Google).
          console.warn('Ivy ingest unreachable: ' + e)
          continue
        }
        const code = res.getResponseCode()

        if (code === 200) {
          // Logged (or already logged earlier): tidy up the email.
          if (trash) msg.moveToTrash()
          else thread.addLabel(label_('Ivy/Logged'))
          seen.add(id); done.push(id)
        } else if (code === 422) {
          // Not a format we can read safely: keep the email and label it. After Ivy learns the format,
          // run retryNeedsReview() once to try these again.
          thread.addLabel(label_(REVIEW_LABEL))
          console.warn('Ivy could not read this email (422): ' + msg.getSubject() + ' ' + res.getContentText().slice(0, 120))
        } else {
          // 401 wrong key, 409 no account chosen, 5xx server trouble: leave it and retry next run.
          console.warn('Ivy ingest ' + code + ': ' + res.getContentText().slice(0, 200))
        }
      }
    }
    props.setProperty(DONE_KEY, JSON.stringify(done.slice(-400)))
  } catch (e) {
    // Never let a run "fail": Google emails a failure summary for those. Problems show in Executions instead.
    console.warn('Ivy script problem: ' + e)
  } finally {
    lock.releaseLock()
  }
}

function label_(name) {
  return GmailApp.getUserLabelByName(name) || GmailApp.createLabel(name)
}

/** Run once: checks for new OCBC emails every minute. */
function installTrigger() {
  for (const t of ScriptApp.getProjectTriggers()) ScriptApp.deleteTrigger(t)
  ScriptApp.newTrigger('processOcbcAlerts').timeBased().everyMinutes(1).create()
  processOcbcAlerts()
}

/** Run after Ivy Wallet is updated to understand a new email format: tries the "Needs review" emails again. */
function retryNeedsReview() {
  const label = GmailApp.getUserLabelByName(REVIEW_LABEL)
  PropertiesService.getScriptProperties().deleteProperty(DONE_KEY) // the server never logs one email twice
  if (label) for (const thread of label.getThreads(0, 100)) thread.removeLabel(label)
  processOcbcAlerts()
}
