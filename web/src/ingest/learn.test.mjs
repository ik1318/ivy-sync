// Run: npx tsx src/ingest/learn.test.mjs   (from web/)
import assert from 'node:assert/strict'
import { decide, merchantKey, recentCorrections, wasCorrected } from './learn.ts'

const h = (o) => ({ merchant: 'X', title: null, categoryId: null, category: null, hour: 12, amount: 5, suggestedTitle: null, suggestedCategoryId: null, suggestedCategory: null, at: 0, ...o })

// merchant keys survive changing codes and locations
assert.equal(merchantKey('GRAB*A-8KD2'), 'GRAB'); assert.equal(merchantKey('GRAB*Z-77Q1'), 'GRAB')
assert.equal(merchantKey('NTUC FAIRPRICE JURONG'), 'NTUC FAIRPRICE'); assert.equal(merchantKey('NTUC FAIRPRICE BEDOK'), 'NTUC FAIRPRICE')
assert.equal(merchantKey('FOODKING.COM'), 'FOODKING.COM'); assert.equal(merchantKey('Deposit'), 'DEPOSIT')
assert.notEqual(merchantKey('KOUFU @ NTU'), merchantKey('NTUC FAIRPRICE'))

// corrections are detected by comparing with what was suggested
assert.equal(wasCorrected(h({ title: 'Lunch', categoryId: 'food', suggestedTitle: 'Lunch', suggestedCategoryId: 'food' })), false)
assert.equal(wasCorrected(h({ title: 'Lunch', categoryId: 'work', suggestedTitle: 'Lunch', suggestedCategoryId: 'food' })), true)
assert.equal(wasCorrected(h({ title: 'Team lunch', categoryId: 'food', suggestedTitle: 'Lunch', suggestedCategoryId: 'food' })), true)
assert.equal(wasCorrected(h({ title: 'Deposit', categoryId: null })), false) // never suggested anything

// no history: AI decides
assert.equal(decide([], 'FOODKING.COM', 13).mode, 'ai')

// one uncorrected AI guess is not trusted yet
const one = [h({ merchant: 'FOODKING.COM', title: 'Lunch', categoryId: 'food', suggestedTitle: 'Lunch', suggestedCategoryId: 'food' })]
assert.equal(decide(one, 'FOODKING.COM', 13).mode, 'ai')

// the same filing twice is trusted (reuses title + category at a similar time of day)
const two = [one[0], { ...one[0] }]
const d2 = decide(two, 'FOODKING.COM', 13)
assert.equal(d2.mode, 'memory'); assert.equal(d2.categoryId, 'food'); assert.equal(d2.title, 'Lunch')

// a correction is trusted immediately, even across slightly different merchant text
const fixed = [h({ merchant: 'GRAB*A-8KD2', title: 'Commute', categoryId: 'transport', suggestedTitle: 'Grab ride', suggestedCategoryId: 'other', hour: 9 })]
const d3 = decide(fixed, 'GRAB*Z-77Q1', 10)
assert.equal(d3.mode, 'memory'); assert.equal(d3.title, 'Commute'); assert.equal(d3.categoryId, 'transport')

// same merchant at a very different time keeps the category but lets the AI reword the title
const d4 = decide(fixed, 'GRAB*Q-1', 23)
assert.equal(d4.mode, 'locked'); assert.equal(d4.categoryId, 'transport'); assert.equal(d4.title, undefined)

// a newer uncorrected-but-different entry does not override an older correction
const mixed = [h({ merchant: 'KOUFU', title: 'Lunch', categoryId: 'food', suggestedTitle: 'Lunch', suggestedCategoryId: 'food' }), h({ merchant: 'KOUFU', title: 'Snack', categoryId: 'snacks', suggestedTitle: 'Lunch', suggestedCategoryId: 'food' })]
assert.equal(decide(mixed, 'KOUFU', 12).categoryId, 'snacks')

// corrections are summarised for the AI
const cs = recentCorrections([...fixed, ...one])
assert.equal(cs.length, 1); assert.equal(cs[0].youChose.title, 'Commute'); assert.equal(cs[0].aiSuggested.title, 'Grab ride')

console.log('learning tests passed')
