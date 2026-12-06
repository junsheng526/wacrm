import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import {
  createSignedOAuthState,
  verifySignedOAuthState,
} from './oauth'

describe('Google Calendar OAuth signed state', () => {
  const prevKey = process.env.ENCRYPTION_KEY

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
  })

  afterEach(() => {
    if (prevKey === undefined) {
      delete process.env.ENCRYPTION_KEY
    } else {
      process.env.ENCRYPTION_KEY = prevKey
    }
  })

  it('round-trips a valid signed state payload', () => {
    const state = createSignedOAuthState({
      accountId: 'acct-123',
      userId: 'user-456',
    })
    const verified = verifySignedOAuthState(state)
    expect(verified).toEqual({
      accountId: 'acct-123',
      userId: 'user-456',
    })
  })

  it('rejects tampered or malformed state tokens', () => {
    const state = createSignedOAuthState({
      accountId: 'acct-123',
      userId: 'user-456',
    })
    const [payload, sig] = state.split('.')
    expect(verifySignedOAuthState(`${payload}.tampered${sig}`)).toBeNull()
    expect(verifySignedOAuthState('not-a-valid-state')).toBeNull()
  })
})
