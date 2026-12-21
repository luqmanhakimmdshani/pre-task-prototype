import type { Order } from '@sudu/shared';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import type { DOMWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, createOrder, listOrders } from '../api/client.js';
import CreateOrderForm from './CreateOrderForm.vue';

// The api client is replaced at its two calls, so the real orders store runs and no request is
// sent. ApiError stays the real class, so the store can tell a 400 from other failures.
vi.mock('../api/client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/client.js')>()),
  createOrder: vi.fn(),
  listOrders: vi.fn(),
}));

const QUANTITY_MESSAGE = 'Quantity must be a whole number from 1 to 1,000,000';
const CREATE_FAILED = 'The order was not created, try again';

// The order the API stores for a valid form (9.1).
const CREATED: Order = {
  id: 51,
  productName: 'Hydraulic pump housing',
  quantity: 1_200,
  status: 'PENDING',
  dueDate: '2026-12-28',
  createdAt: '2026-12-18T10:00:00.000Z',
  updatedAt: '2026-12-18T10:00:00.000Z',
  priority: 71,
};

// Each form is mounted into the document, so focus really moves, and is unmounted after its test.
enableAutoUnmount(afterEach);

beforeEach(() => {
  // Only Date is faked, so the UTC today is 2026-12-18 and promises run as usual.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-18T10:00:00.000Z'));
  setActivePinia(createPinia());
  vi.mocked(createOrder).mockReset().mockResolvedValue(CREATED);
  vi.mocked(listOrders)
    .mockReset()
    .mockResolvedValue({ data: [CREATED], page: 1, limit: 20, total: 1 });
});

afterEach(() => {
  vi.useRealTimers();
});

function mountForm() {
  return mount(CreateOrderForm, { attachTo: document.body });
}

type FormWrapper = ReturnType<typeof mountForm>;

// The input tied to the visible label with exactly this text (17.3).
function fieldByLabel(wrapper: FormWrapper, text: string) {
  const label = wrapper.findAll('label').find((candidate) => candidate.text() === text);
  if (label === undefined) throw new Error(`No label reads "${text}"`);
  const id = label.attributes('for');
  if (id === undefined) throw new Error(`The "${text}" label names no field`);
  return wrapper.get<HTMLInputElement>(`input[id="${id}"]`);
}

// The text of the element the field's aria-describedby names, or undefined when it names none.
function descriptionOf(wrapper: FormWrapper, field: Pick<DOMWrapper<Element>, 'attributes'>) {
  const id = field.attributes('aria-describedby');
  if (id === undefined) return undefined;
  return wrapper.get(`[id="${id}"]`).text();
}

async function fill(
  wrapper: FormWrapper,
  values: { productName?: string; quantity?: string; dueDate?: string },
): Promise<void> {
  if (values.productName !== undefined) {
    await fieldByLabel(wrapper, 'Product name').setValue(values.productName);
  }
  if (values.quantity !== undefined) {
    await fieldByLabel(wrapper, 'Quantity').setValue(values.quantity);
  }
  if (values.dueDate !== undefined)
    await fieldByLabel(wrapper, 'Due date').setValue(values.dueDate);
}

const VALID = { productName: 'Hydraulic pump housing', quantity: '1200', dueDate: '2026-12-28' };

async function submit(wrapper: FormWrapper): Promise<void> {
  await wrapper.get('form').trigger('submit');
  await flushPromises();
}

function buttonNamed(wrapper: FormWrapper, label: string) {
  const found = wrapper.findAll('button').find((button) => button.text() === label);
  if (!found) throw new Error(`No button labelled ${label}`);
  return found;
}

describe('the fields (8.1, 17.3)', () => {
  it('labels Product name, Quantity and Due date, with a numeric text quantity and a date input', () => {
    const wrapper = mountForm();

    expect(fieldByLabel(wrapper, 'Product name').attributes('type')).toBe('text');
    const quantity = fieldByLabel(wrapper, 'Quantity');
    expect(quantity.attributes('type')).toBe('text');
    expect(quantity.attributes('inputmode')).toBe('numeric');
    expect(fieldByLabel(wrapper, 'Due date').attributes('type')).toBe('date');
  });

  it('sets the due date minimum to the UTC today', () => {
    const wrapper = mountForm();

    expect(fieldByLabel(wrapper, 'Due date').attributes('min')).toBe('2026-12-18');
  });

  it('has a Create order submit button and a Cancel button that emits cancel', async () => {
    const wrapper = mountForm();

    expect(buttonNamed(wrapper, 'Create order').attributes('type')).toBe('submit');
    const cancel = buttonNamed(wrapper, 'Cancel');
    expect(cancel.attributes('type')).toBe('button');
    await cancel.trigger('click');

    expect(wrapper.emitted('cancel')).toHaveLength(1);
    expect(createOrder).not.toHaveBeenCalled();
  });
});

describe('an invalid quantity (8.4, 23.5)', () => {
  it.each(['12.5', '0', '1000001', 'abc', ''])('blocks submission for "%s"', async (quantity) => {
    const wrapper = mountForm();
    await fill(wrapper, { ...VALID, quantity });

    await submit(wrapper);

    expect(createOrder).not.toHaveBeenCalled();
    const field = fieldByLabel(wrapper, 'Quantity');
    expect(field.attributes('aria-invalid')).toBe('true');
    expect(descriptionOf(wrapper, field)).toBe(QUANTITY_MESSAGE);
    expect(document.activeElement).toBe(field.element);
  });
});

describe('the messages under their fields (8.2-8.7, 17.4)', () => {
  it('shows every message on an empty form and focuses Product name', async () => {
    const wrapper = mountForm();

    await submit(wrapper);

    expect(createOrder).not.toHaveBeenCalled();
    const name = fieldByLabel(wrapper, 'Product name');
    const quantity = fieldByLabel(wrapper, 'Quantity');
    const dueDate = fieldByLabel(wrapper, 'Due date');
    for (const field of [name, quantity, dueDate]) {
      expect(field.attributes('aria-invalid')).toBe('true');
    }
    expect(descriptionOf(wrapper, name)).toBe('Enter a product name');
    expect(descriptionOf(wrapper, quantity)).toBe(QUANTITY_MESSAGE);
    expect(descriptionOf(wrapper, dueDate)).toBe('Enter a due date');
    expect(document.activeElement).toBe(name.element);
  });

  it('rejects a name of only spaces', async () => {
    const wrapper = mountForm();
    await fill(wrapper, { ...VALID, productName: '   ' });

    await submit(wrapper);

    expect(descriptionOf(wrapper, fieldByLabel(wrapper, 'Product name'))).toBe(
      'Enter a product name',
    );
  });

  it('rejects a name over 120 characters', async () => {
    const wrapper = mountForm();
    await fill(wrapper, { ...VALID, productName: 'a'.repeat(121) });

    await submit(wrapper);

    expect(createOrder).not.toHaveBeenCalled();
    expect(descriptionOf(wrapper, fieldByLabel(wrapper, 'Product name'))).toBe(
      'Product name must be 120 characters or fewer',
    );
  });

  it('rejects a due date before today and focuses it as the first invalid field', async () => {
    const wrapper = mountForm();
    await fill(wrapper, { ...VALID, dueDate: '2026-12-17' });

    await submit(wrapper);

    expect(createOrder).not.toHaveBeenCalled();
    const dueDate = fieldByLabel(wrapper, 'Due date');
    expect(descriptionOf(wrapper, dueDate)).toBe('Due date must be today or later');
    expect(document.activeElement).toBe(dueDate.element);
  });

  it('leaves valid fields unmarked', async () => {
    const wrapper = mountForm();
    await fill(wrapper, { ...VALID, quantity: '0' });

    await submit(wrapper);

    for (const label of ['Product name', 'Due date']) {
      const field = fieldByLabel(wrapper, label);
      expect(field.attributes('aria-invalid')).toBeUndefined();
      expect(field.attributes('aria-describedby')).toBeUndefined();
    }
  });
});

describe('editing a field that shows a message (8.8)', () => {
  it('rechecks it and clears the message once the value is valid', async () => {
    const wrapper = mountForm();
    await fill(wrapper, { ...VALID, quantity: '12.5' });
    await submit(wrapper);
    const quantity = fieldByLabel(wrapper, 'Quantity');

    await quantity.setValue('12.');
    expect(descriptionOf(wrapper, quantity)).toBe(QUANTITY_MESSAGE);
    await quantity.setValue('12');

    expect(quantity.attributes('aria-invalid')).toBeUndefined();
    expect(quantity.attributes('aria-describedby')).toBeUndefined();
    expect(wrapper.text()).not.toContain(QUANTITY_MESSAGE);
  });

  it('shows the new message when the edited value breaks another rule', async () => {
    const wrapper = mountForm();
    await fill(wrapper, { ...VALID, productName: 'a'.repeat(121) });
    await submit(wrapper);
    const name = fieldByLabel(wrapper, 'Product name');

    await name.setValue('');

    expect(descriptionOf(wrapper, name)).toBe('Enter a product name');
  });

  it('does not flag a field that showed no message', async () => {
    const wrapper = mountForm();

    await fieldByLabel(wrapper, 'Quantity').setValue('abc');

    expect(fieldByLabel(wrapper, 'Quantity').attributes('aria-invalid')).toBeUndefined();
  });
});

describe('sending the order (9.1, 9.4, 9.6)', () => {
  it('sends a digits-only quantity as a number and the trimmed name, then emits created', async () => {
    const wrapper = mountForm();
    await fill(wrapper, { ...VALID, productName: '  Hydraulic pump housing  ' });

    await submit(wrapper);

    expect(createOrder).toHaveBeenCalledWith({
      productName: 'Hydraulic pump housing',
      quantity: 1200,
      dueDate: '2026-12-28',
    });
    expect(wrapper.emitted('created')).toStrictEqual([[CREATED]]);
  });

  it('accepts a due date of today', async () => {
    const wrapper = mountForm();
    await fill(wrapper, { ...VALID, dueDate: '2026-12-18' });

    await submit(wrapper);

    expect(createOrder).toHaveBeenCalledTimes(1);
  });

  it('ignores a second submit while the first is pending (9.5)', async () => {
    let answer: (order: Order) => void = () => undefined;
    vi.mocked(createOrder).mockReturnValue(
      new Promise<Order>((resolve) => {
        answer = resolve;
      }),
    );
    const wrapper = mountForm();
    await fill(wrapper, VALID);

    await submit(wrapper);
    await submit(wrapper);

    expect(createOrder).toHaveBeenCalledTimes(1);
    expect(buttonNamed(wrapper, 'Create order').attributes('aria-disabled')).toBe('true');
    answer(CREATED);
    await flushPromises();
    expect(wrapper.emitted('created')).toHaveLength(1);
  });
});

describe('when the API refuses the order', () => {
  it('shows each 400 detail under its field and keeps the values (9.7)', async () => {
    vi.mocked(createOrder).mockRejectedValue(
      new ApiError({
        kind: 'http',
        status: 400,
        code: 'VALIDATION_ERROR',
        message: 'The request is not valid',
        details: [
          { field: 'productName', message: 'Enter a product name' },
          { field: 'dueDate', message: 'Due date must be today or later' },
        ],
      }),
    );
    const wrapper = mountForm();
    await fill(wrapper, VALID);

    await submit(wrapper);

    const name = fieldByLabel(wrapper, 'Product name');
    const dueDate = fieldByLabel(wrapper, 'Due date');
    expect(descriptionOf(wrapper, name)).toBe('Enter a product name');
    expect(descriptionOf(wrapper, dueDate)).toBe('Due date must be today or later');
    expect(fieldByLabel(wrapper, 'Quantity').attributes('aria-invalid')).toBeUndefined();
    expect(document.activeElement).toBe(name.element);
    expect(name.element.value).toBe(VALID.productName);
    expect(fieldByLabel(wrapper, 'Quantity').element.value).toBe(VALID.quantity);
    expect(dueDate.element.value).toBe(VALID.dueDate);
    expect(wrapper.emitted('created')).toBeUndefined();
  });

  it.each([
    [
      'a 500',
      new ApiError({
        kind: 'http',
        status: 500,
        code: 'INTERNAL_ERROR',
        message: 'Something went wrong',
      }),
    ],
    ['a network error', new ApiError({ kind: 'network', message: 'The API could not be reached' })],
    ['a timeout', new ApiError({ kind: 'timeout', message: 'No answer' })],
  ])('says the order was not created after %s and keeps the values (9.8)', async (_, error) => {
    vi.mocked(createOrder).mockRejectedValue(error);
    const wrapper = mountForm();
    await fill(wrapper, VALID);

    await submit(wrapper);

    expect(wrapper.get('[role="alert"]').text()).toBe(CREATE_FAILED);
    expect(fieldByLabel(wrapper, 'Product name').element.value).toBe(VALID.productName);
    expect(fieldByLabel(wrapper, 'Quantity').element.value).toBe(VALID.quantity);
    expect(fieldByLabel(wrapper, 'Due date').element.value).toBe(VALID.dueDate);
    expect(wrapper.emitted('created')).toBeUndefined();
  });

  it('clears the failure message on the next submit', async () => {
    vi.mocked(createOrder).mockRejectedValueOnce(
      new ApiError({ kind: 'network', message: 'The API could not be reached' }),
    );
    const wrapper = mountForm();
    await fill(wrapper, VALID);
    await submit(wrapper);

    await submit(wrapper);

    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.emitted('created')).toHaveLength(1);
  });
});
