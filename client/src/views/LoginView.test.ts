import { enableAutoUnmount, mount, type DOMWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { nextTick } from 'vue';
import { ApiError } from '../api/client.js';
import { useSessionStore } from '../stores/session.js';
import LoginView from './LoginView.vue';

const NOT_REACHED = 'The server could not be reached, try again';

// Each view is mounted into the document, so focus really moves, and is unmounted after its test.
enableAutoUnmount(afterEach);

// A real Pinia per test with an empty sessionStorage, so the session store starts signed out.
// signIn() is replaced, so no request is sent.
let session: ReturnType<typeof useSessionStore>;
let signIn: Mock<(username: string, password: string) => Promise<void>>;

beforeEach(() => {
  sessionStorage.clear();
  const pinia = createPinia();
  setActivePinia(pinia);
  session = useSessionStore();
  signIn = vi.fn<(username: string, password: string) => Promise<void>>();
  signIn.mockResolvedValue(undefined);
  session.signIn = signIn;
});

function mountView() {
  return mount(LoginView, { attachTo: document.body });
}

type ViewWrapper = ReturnType<typeof mountView>;

// The input tied to the visible label with exactly this text (17.3).
function fieldByLabel(wrapper: ViewWrapper, text: string) {
  const label = wrapper.findAll('label').find((candidate) => candidate.text() === text);
  if (label === undefined) throw new Error(`No label reads "${text}"`);
  const id = label.attributes('for');
  if (id === undefined) throw new Error(`The "${text}" label names no field`);
  return wrapper.get<HTMLInputElement>(`input[id="${id}"]`);
}

// The text of the elements an element's aria-describedby lists, or undefined when it has none.
function descriptionOf(
  wrapper: ViewWrapper,
  element: Pick<DOMWrapper<Element>, 'attributes'>,
): string | undefined {
  const ids = element.attributes('aria-describedby');
  if (ids === undefined) return undefined;
  return ids
    .split(/\s+/)
    .map((id) => wrapper.get(`[id="${id}"]`).text())
    .join(' ');
}

function submit(wrapper: ViewWrapper) {
  return wrapper.get('form').trigger('submit');
}

// Lets a rejected signIn() settle and the view render what follows.
async function settle(): Promise<void> {
  await Promise.resolve();
  await nextTick();
}

describe('the card', () => {
  it('has exactly one level-1 heading, the product name', () => {
    const wrapper = mountView();

    const headings = wrapper.findAll('h1');
    expect(headings).toHaveLength(1);
    expect(headings[0]?.text()).toBe('Production Order Dashboard');
  });

  it('labels the Username and Password fields for sign-in autofill', () => {
    const wrapper = mountView();

    const username = fieldByLabel(wrapper, 'Username');
    const password = fieldByLabel(wrapper, 'Password');

    expect(username.attributes('autocomplete')).toBe('username');
    expect(username.attributes('type') ?? 'text').toBe('text');
    expect(password.attributes('type')).toBe('password');
    expect(password.attributes('autocomplete')).toBe('current-password');
    expect(wrapper.findAll('input')).toHaveLength(2);
  });

  it('has one button, Sign in, that submits the form', () => {
    const wrapper = mountView();

    const buttons = wrapper.findAll('button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.text()).toBe('Sign in');
    expect(buttons[0]?.attributes('type')).toBe('submit');
    expect(buttons[0]?.attributes('aria-disabled')).toBeUndefined();
  });

  it('shows no error and no notice at rest', () => {
    const wrapper = mountView();

    expect(wrapper.text()).not.toContain('Enter your');
    expect(wrapper.text()).not.toContain(NOT_REACHED);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.find('[aria-invalid="true"]').exists()).toBe(false);
  });
});

describe('the session notice', () => {
  it('shows the notice the store holds', () => {
    session.notice = 'Your session has ended, sign in again';

    const wrapper = mountView();

    expect(wrapper.text()).toContain('Your session has ended, sign in again');
  });

  it('goes away when the store clears it', async () => {
    session.notice = 'Your session has ended, sign in again';
    const wrapper = mountView();
    expect(wrapper.text()).toContain('Your session has ended, sign in again');

    session.notice = null;
    await nextTick();

    expect(wrapper.text()).not.toContain('Your session has ended, sign in again');
  });
});

describe('empty fields', () => {
  it('show both messages, mark both fields, focus Username and call nothing', async () => {
    const wrapper = mountView();
    const username = fieldByLabel(wrapper, 'Username');
    const password = fieldByLabel(wrapper, 'Password');

    await submit(wrapper);

    expect(signIn).not.toHaveBeenCalled();
    expect(username.attributes('aria-invalid')).toBe('true');
    expect(descriptionOf(wrapper, username)).toBe('Enter your username');
    expect(password.attributes('aria-invalid')).toBe('true');
    expect(descriptionOf(wrapper, password)).toBe('Enter your password');
    expect(document.activeElement).toBe(username.element);
  });

  it('treat a username of spaces as empty', async () => {
    const wrapper = mountView();
    await fieldByLabel(wrapper, 'Username').setValue('   ');
    await fieldByLabel(wrapper, 'Password').setValue('floor-shift-7');

    await submit(wrapper);

    expect(signIn).not.toHaveBeenCalled();
    expect(descriptionOf(wrapper, fieldByLabel(wrapper, 'Username'))).toBe('Enter your username');
  });

  it('show only the password message when only the password is empty, and focus it', async () => {
    const wrapper = mountView();
    const username = fieldByLabel(wrapper, 'Username');
    const password = fieldByLabel(wrapper, 'Password');
    await username.setValue('manager');

    await submit(wrapper);

    expect(signIn).not.toHaveBeenCalled();
    expect(wrapper.text()).not.toContain('Enter your username');
    expect(username.attributes('aria-invalid')).toBeUndefined();
    expect(username.attributes('aria-describedby')).toBeUndefined();
    expect(password.attributes('aria-invalid')).toBe('true');
    expect(descriptionOf(wrapper, password)).toBe('Enter your password');
    expect(document.activeElement).toBe(password.element);
  });

  it('clear a message once its field is filled in', async () => {
    const wrapper = mountView();
    await submit(wrapper);

    await fieldByLabel(wrapper, 'Username').setValue('manager');

    const username = fieldByLabel(wrapper, 'Username');
    expect(wrapper.text()).not.toContain('Enter your username');
    expect(username.attributes('aria-invalid')).toBeUndefined();
    expect(username.attributes('aria-describedby')).toBeUndefined();
    expect(wrapper.text()).toContain('Enter your password');
  });
});

describe('signing in', () => {
  it('calls signIn once with the trimmed username and the password as typed', async () => {
    const wrapper = mountView();
    await fieldByLabel(wrapper, 'Username').setValue('  manager ');
    await fieldByLabel(wrapper, 'Password').setValue(' floor-shift-7 ');

    await submit(wrapper);

    expect(signIn).toHaveBeenCalledTimes(1);
    expect(signIn).toHaveBeenCalledWith('manager', ' floor-shift-7 ');
  });

  it('ignores a second submit while the first is pending and marks the button aria-disabled', async () => {
    signIn.mockReturnValue(new Promise<void>(() => {}));
    const wrapper = mountView();
    await fieldByLabel(wrapper, 'Username').setValue('manager');
    await fieldByLabel(wrapper, 'Password').setValue('floor-shift-7');

    await submit(wrapper);
    await submit(wrapper);

    expect(signIn).toHaveBeenCalledTimes(1);
    const button = wrapper.get('button');
    expect(button.attributes('aria-disabled')).toBe('true');
    expect(button.attributes('disabled')).toBeUndefined();
    expect(button.text()).toBe('Sign in');
  });

  it('accepts a new submit after a failed one', async () => {
    signIn.mockRejectedValueOnce(
      new ApiError({ kind: 'network', message: 'The API could not be reached' }),
    );
    const wrapper = mountView();
    await fieldByLabel(wrapper, 'Username').setValue('manager');
    await fieldByLabel(wrapper, 'Password').setValue('floor-shift-7');
    await submit(wrapper);
    await settle();
    expect(wrapper.get('button').attributes('aria-disabled')).toBeUndefined();

    await fieldByLabel(wrapper, 'Password').setValue('floor-shift-8');
    await submit(wrapper);

    expect(signIn).toHaveBeenCalledTimes(2);
  });
});

describe('a failed sign-in', () => {
  it('keeps the username, clears the password and shows the API message', async () => {
    signIn.mockRejectedValue(
      new ApiError({
        kind: 'http',
        status: 401,
        code: 'INVALID_CREDENTIALS',
        message: 'Username or password is incorrect',
      }),
    );
    const wrapper = mountView();
    await fieldByLabel(wrapper, 'Username').setValue('manager');
    await fieldByLabel(wrapper, 'Password').setValue('wrong-password');

    await submit(wrapper);
    await settle();

    expect(fieldByLabel(wrapper, 'Username').element.value).toBe('manager');
    expect(fieldByLabel(wrapper, 'Password').element.value).toBe('');
    expect(wrapper.get('[role="alert"]').text()).toBe('Username or password is incorrect');
  });

  it.each([
    new ApiError({ kind: 'network', message: 'The API could not be reached' }),
    new ApiError({ kind: 'timeout', message: 'No answer from the API within 90 seconds' }),
    new ApiError({
      kind: 'bad-response',
      message: 'The API answered 200 with a body that is not JSON of the expected shape',
    }),
  ])('shows the fixed text for a $kind error, not its developer message', async (error) => {
    signIn.mockRejectedValue(error);
    const wrapper = mountView();
    await fieldByLabel(wrapper, 'Username').setValue('manager');
    await fieldByLabel(wrapper, 'Password').setValue('floor-shift-7');

    await submit(wrapper);
    await settle();

    expect(wrapper.get('[role="alert"]').text()).toBe(NOT_REACHED);
    expect(wrapper.text()).not.toContain(error.message);
    expect(fieldByLabel(wrapper, 'Username').element.value).toBe('manager');
    expect(fieldByLabel(wrapper, 'Password').element.value).toBe('');
  });

  it('removes the message when the next sign-in starts', async () => {
    signIn.mockRejectedValueOnce(
      new ApiError({ kind: 'network', message: 'The API could not be reached' }),
    );
    signIn.mockReturnValueOnce(new Promise<void>(() => {}));
    const wrapper = mountView();
    await fieldByLabel(wrapper, 'Username').setValue('manager');
    await fieldByLabel(wrapper, 'Password').setValue('floor-shift-7');
    await submit(wrapper);
    await settle();
    expect(wrapper.find('[role="alert"]').exists()).toBe(true);

    await fieldByLabel(wrapper, 'Password').setValue('floor-shift-7');
    await submit(wrapper);

    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  });
});
