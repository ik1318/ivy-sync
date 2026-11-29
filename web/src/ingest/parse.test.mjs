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
assert.equal(p.merchant, 'SAMPLE RECIPIENT PTE LTD'); assert.equal('reference' in p, false)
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

const dep = parseOcbcAlert('OCBC Alert: Deposit in your account', `Dear Valued Customer,

A deposit was made in your account. Here are the details:

Time of deposit: 5:32 AM
Amount: SGD 1.09
Account that money was deposited in: (-0000)
Reference:

For assistance at any time, please call us`)
assert.equal(dep.kind, 'deposit'); assert.equal(dep.type, 'INCOME'); assert.equal(dep.amount, 1.09); assert.equal(dep.time, null)
assert.deepEqual(dep.clock, { h: 5, m: 32 }); assert.equal(dep.merchant, 'Deposit')
const dep2 = parseOcbcAlert('OCBC Alert: Deposit in your account', `A deposit was made in your account.
Time of deposit: 2:15 PM
Amount: SGD 35.00
Account that money was deposited in: (-0000)
Reference: PAYROLL TEST`)
assert.equal(dep2.amount, 35); assert.deepEqual(dep2.clock, { h: 14, m: 15 }); assert.equal(dep2.merchant, 'PAYROLL TEST')

// The exact text Gmail gives the script: line breaks and trailing spaces in the middle of sentences
const wrapped = [
  'Dear Valued Customer ', '', 'We wish to inform you that SGD2.40 was charged at 06:23 on 26-Nov-25 to ',
  'your card (-0000) at SAMPLE STORE S. ', '', 'Did not make this transaction? ',
  '- Lock your card and/or report it as lost: OCBC app > More > Card Services ', '> Lock/unlock card.',
].join('\n')
const w = parseOcbcAlert('Card Transaction Alert', wrapped)
assert.equal(w.amount, 2.4); assert.equal(w.merchant, 'SAMPLE STORE S')
assert.equal(new Date(w.time).toISOString(), '2025-11-25T22:23:00.000Z')
const wrappedPaynow = [
  'The following PayNow transfer has been made to SAMPLE RECIPIENT PTE LTD using ',
  'their Unique Entity Number (UEN) 000000000A.', '', '| Date | : 03 Mar 2025 |', '| Time | : 17:20 PM SGT |',
  '| Amount | : SGD 12.34 |', '| Reference number | : 0000000000000000 |',
].join('\n')
const wp = parseOcbcAlert('PayNow transfer made', wrappedPaynow)
assert.equal(wp.merchant, 'SAMPLE RECIPIENT PTE LTD'); assert.equal(wp.amount, 12.34)

assert.equal(parseOcbcAlert('Your e-Statement is ready', 'Dear customer, your statement is ready.'), null)
assert.equal(parseOcbcAlert('PayNow transfer made', 'The following PayNow transfer has been made to X. Amount : SGD abc'), null)
console.log('parser tests passed')

// a deposit's reference that is just an id number is never used as the merchant
const dep3 = parseOcbcAlert('OCBC Alert: Deposit in your account', 'A deposit was made in your account.\nTime of deposit: 2:15 PM\nAmount: SGD 6.00\nReference: 0000000000000000')
assert.equal(dep3.merchant, 'Deposit')
console.log('deposit id test passed')

// PayNow to a person: the merchant is just the name, not "... using his/her Mobile (+******0000)"
const person = parseOcbcAlert('PayNow transfer made', [
  'The following PayNow transfer has been made to SAMPLE PERSON using his/her Mobile (+******0000).', '',
  '| Date | : 27 Nov 2025 |', '| Time | : 12:10 PM SGT |', '| Amount | : SGD 3.25 |',
].join('\n'))
assert.equal(person.merchant, 'SAMPLE PERSON')
console.log('person paynow test passed')

// NETS QR payment (real email shape, both table styles)
const nets = parseOcbcAlert('NETS QR payment made', [
  'Dear Valued Customer', '', 'The following NETS QR payment has been made:', '',
  'Date : 01 Dec 2025', 'Time : 06:37am SGT', 'Amount : SGD 2.50', 'From your account : OCBC FRANK Account (-0000)',
  'To : SAMPLE MERCHANT          ', 'NETS merchant ID : 000000000000', 'NETS Stan ID : 000000', 'Reference number : 0000000000000000',
].join('\n'))
assert.equal(nets.kind, 'nets'); assert.equal(nets.amount, 2.5); assert.equal(nets.merchant, 'SAMPLE MERCHANT')
assert.equal(new Date(nets.time).toISOString(), '2026-11-28T22:37:00.000Z')
const nets2 = parseOcbcAlert('NETS QR payment made', 'The following NETS QR payment has been made:\n| Date | : 01 Dec 2025 |\n| Time | : 06:37am SGT |\n| Amount | : SGD 2.50 |\n| To | : SAMPLE MERCHANT |\n| NETS merchant ID | : 1 |')
assert.equal(nets2.merchant, 'SAMPLE MERCHANT')
console.log('nets test passed')
