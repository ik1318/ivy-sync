// Run: npx tsx src/ingest/parse.test.mjs   (from web/)
import assert from 'node:assert/strict'
import { parseOcbcAlert } from './parse.ts'

const paynow = `Dear Valued Customer

The following PayNow transfer has been made to SAMPLE RECIPIENT PTE LTD using their Unique Entity Number (UEN) 000000000A.

| Date | : 03 Mar 2025 |
| Time | : 17:20 PM SGT |
| Amount | : SGD 12.34 |
| From your account | : OCBC FRANK Account (-0000) |
| Description | : DEMOREF0000000 |
| Reference number | : 0000000000000000 |

If you have any questions, please call our Personal Banking hotline.`
const p = parseOcbcAlert('PayNow transfer made', paynow)
assert.equal(p.kind, 'paynow_out'); assert.equal(p.amount, 12.34); assert.equal(p.currency, 'SGD')
assert.equal(p.merchant, 'SAMPLE RECIPIENT PTE LTD'); assert.equal(p.reference, '0000000000000000')
assert.equal(new Date(p.time).toISOString(), '2026-02-06T09:20:00.000Z') // 17:20 SGT

const mobile = paynow.replace('SAMPLE RECIPIENT PTE LTD using their Unique Entity Number (UEN) 000000000A.', 'JOHN TAN using their mobile number ending 1234.').replace('17:20 PM', '09:05 AM').replace('12.34', '7.25')
const m = parseOcbcAlert('PayNow transfer made', mobile)
assert.equal(m.merchant, 'JOHN TAN'); assert.equal(m.amount, 8.5); assert.equal(new Date(m.time).toISOString(), '2026-02-06T01:05:00.000Z')

const card = `Dear Valued Customer

We wish to inform you that SGD14.36 was charged at 15:30 on 10-Feb-25 to your card (-0000) at SAMPLE STORE.

Did not make this transaction? - Lock your card`
const c = parseOcbcAlert('Card Transaction Alert', card)
assert.equal(c.kind, 'card'); assert.equal(c.amount, 14.36); assert.equal(c.merchant, 'SAMPLE STORE')
assert.equal(new Date(c.time).toISOString(), '2025-02-10T07:30:00.000Z')

assert.equal(parseOcbcAlert('Your e-Statement is ready', 'Dear customer, your statement is ready.'), null)
assert.equal(parseOcbcAlert('PayNow transfer made', 'The following PayNow transfer has been made to X. Amount : SGD abc'), null)
console.log('parser tests passed')
