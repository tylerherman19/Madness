import assert from 'node:assert/strict'
import test from 'node:test'
import { MAX_PASSWORD_BYTES, passwordValidationError } from './passwordPolicy.ts'

test('players choose a real password rather than a short PIN', () => {
  assert.match(passwordValidationError('1234') ?? '', /at least 8/)
  assert.equal(passwordValidationError('full-court-press'), null)
})

test('bcrypt-compatible password length is bounded', () => {
  assert.match(passwordValidationError('x'.repeat(MAX_PASSWORD_BYTES + 1)) ?? '', /or fewer/)
})

test('counts multi-byte passwords using the same limit as bcrypt', () => {
  assert.equal(passwordValidationError('🏀'.repeat(18)), null)
  assert.match(passwordValidationError('🏀'.repeat(18) + 'a') ?? '', /72 bytes/)
})
