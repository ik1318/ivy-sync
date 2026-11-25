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

const IVY_URL = 'https://ivy-wallet-tau.vercel.app/api/ingest'
const QUERY = '(from:notifications@ocbc.com OR from:noreply@notify.ocbc.com) newer_than:3d -in:trash'
const DONE_KEY = 'ivyProcessedIds'

function processOcbcAlerts() {
  const lock = LockService.getScriptLock()
  if (!lock.tryLock(5000)) return
  try {
    const props = PropertiesService.getScriptProperties()
    const key = props.getProperty('IVY_INGEST_KEY')
    if (!key) throw new Error('Set the IVY_INGEST_KEY script property first.')
    const trash = (props.getProperty('TRASH_AFTER_LOGGING') || 'true') !== 'false'
    const done = JSON.parse(props.getProperty(DONE_KEY) || '[]')
    const seen = new Set(done)

    for (const thread of GmailApp.search(QUERY, 0, 30)) {
      for (const msg of thread.getMessages()) {
        const id = msg.getId()
        if (seen.has(id) || msg.isInTrash()) continue

        const res = UrlFetchApp.fetch(IVY_URL, {
          method: 'post',
          contentType: 'application/json',
          headers: { Authorization: 'Bearer ' + key },
          payload: JSON.stringify({ messageId: id, subject: msg.getSubject(), body: msg.getPlainBody() }),
          muteHttpExceptions: true,
        })
        const code = res.getResponseCode()

        if (code === 200) {
          // Logged (or already logged earlier): tidy up the email.
          if (trash) msg.moveToTrash()
          else thread.addLabel(label_('Ivy/Logged'))
          seen.add(id); done.push(id)
        } else if (code === 422) {
          // Not a format we can read safely: keep the email for you to log by hand.
          thread.addLabel(label_('Ivy/Needs review'))
          seen.add(id); done.push(id)
        } else {
          // 401 wrong key, 409 no account chosen, 5xx server trouble: leave it and retry next run.
          console.warn('Ivy ingest ' + code + ': ' + res.getContentText().slice(0, 200))
        }
      }
    }
    props.setProperty(DONE_KEY, JSON.stringify(done.slice(-400)))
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
