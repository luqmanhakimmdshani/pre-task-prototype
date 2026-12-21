import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, login } from '../api/client.js';
import { useOrdersStore } from './orders.js';
import { useSessionStore } from './session.js';

// Only the sign-in call is replaced, so no test reaches the network. The rest of the api client
// stays real for the orders store.
vi.mock('../api/client.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client.js')>();
  return { ...actual, login: vi.fn() };
});

const loginMock = vi.mocked(login);
const KEY = 'pod.token';
const ENDED = 'Your session has ended, sign in again';

// Each test gets a fresh Pinia and an empty sessionStorage, so the session store reads its
// starting token anew.
beforeEach(() => {
  setActivePinia(createPinia());
  sessionStorage.clear();
  loginMock.mockReset();
});

describe('initial token', () => {
  // 1.8: a reload in a tab that holds a token stays signed in.
  it('is read from sessionStorage', () => {
    sessionStorage.setItem(KEY, 'stored-token');

    const session = useSessionStore();

    expect(session.token).toBe('stored-token');
    expect(session.notice).toBeNull();
  });

  // 1.8: with no stored token the login view shows.
  it('is null when sessionStorage holds none', () => {
    const session = useSessionStore();

    expect(session.token).toBeNull();
  });

  // 1.8: an empty stored value is no token.
  it('is null when the stored value is empty', () => {
    sessionStorage.setItem(KEY, '');

    const session = useSessionStore();

    expect(session.token).toBeNull();
  });
});

describe('signIn', () => {
  // 1.7: the token is kept in memory and in sessionStorage.
  it('keeps the token in memory and in sessionStorage', async () => {
    loginMock.mockResolvedValue({ token: 'new-token' });
    const session = useSessionStore();

    await session.signIn('manager', 'secret-password');

    expect(loginMock).toHaveBeenCalledOnce();
    expect(loginMock).toHaveBeenCalledWith({ username: 'manager', password: 'secret-password' });
    expect(session.token).toBe('new-token');
    expect(sessionStorage.getItem(KEY)).toBe('new-token');
    expect(sessionStorage.length).toBe(1);
  });

  // 1.7, 2.4: signing in again clears the session-ended notice.
  it('clears the notice', async () => {
    loginMock.mockResolvedValue({ token: 'new-token' });
    const session = useSessionStore();
    session.expire();

    await session.signIn('manager', 'secret-password');

    expect(session.notice).toBeNull();
  });

  // 1.9: the login view shows the API's message, so the error is passed on unchanged.
  it('on failure keeps no token and rethrows the same error', async () => {
    const failure = new ApiError({
      kind: 'http',
      status: 401,
      code: 'INVALID_CREDENTIALS',
      message: 'Username or password is incorrect',
    });
    loginMock.mockRejectedValue(failure);
    const session = useSessionStore();

    await expect(session.signIn('manager', 'wrong')).rejects.toBe(failure);

    expect(session.token).toBeNull();
    expect(sessionStorage.length).toBe(0);
  });
});

describe('signOut', () => {
  // 2.5: Sign out removes the token from memory and sessionStorage and clears the orders.
  it('clears the token, the stored key and the orders store', () => {
    sessionStorage.setItem(KEY, 'stored-token');
    const session = useSessionStore();
    const reset = vi.spyOn(useOrdersStore(), 'reset');

    session.signOut();

    expect(session.token).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(reset).toHaveBeenCalledOnce();
    expect(session.notice).toBeNull();
  });

  // 2.5: a sign-out after the session ended shows the login view without the ended notice.
  it('after expire clears the notice', () => {
    sessionStorage.setItem(KEY, 'stored-token');
    const session = useSessionStore();
    session.expire();

    session.signOut();

    expect(session.notice).toBeNull();
    expect(session.token).toBeNull();
  });
});

describe('expire', () => {
  // 2.4: a 401 removes the token from memory and sessionStorage and says the session has ended.
  it('clears the token, the stored key and the orders store, and sets the notice', () => {
    sessionStorage.setItem(KEY, 'stored-token');
    const session = useSessionStore();
    const reset = vi.spyOn(useOrdersStore(), 'reset');

    session.expire();

    expect(session.token).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(reset).toHaveBeenCalledOnce();
    expect(session.notice).toBe(ENDED);
  });
});
