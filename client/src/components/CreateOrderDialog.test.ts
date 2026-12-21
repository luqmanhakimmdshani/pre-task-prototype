import type { CreateOrderInput, Order } from '@sudu/shared';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { Pinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { defineComponent, h, ref } from 'vue';
import type { CreateResult } from '../stores/orders.js';
import { useOrdersStore } from '../stores/orders.js';
import { useToastsStore } from '../stores/toasts.js';
import CreateOrderDialog from './CreateOrderDialog.vue';

// jsdom has <dialog> but neither showModal() nor close(). These stand-ins only set and clear
// `open`, which is all the component relies on.
HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
  this.open = false;
};

// The order the API stores (9.1); its id gives the toast's PO-000051.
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

// Each host is mounted into the document, so focus really moves, and is unmounted after its test.
enableAutoUnmount(afterEach);

// A real Pinia per test (design 14.1). create() is replaced, so no request is sent.
let pinia: Pinia;
let create: Mock<(input: CreateOrderInput) => Promise<CreateResult | undefined>>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-18T10:00:00.000Z'));
  pinia = createPinia();
  setActivePinia(pinia);
  create = vi.fn<(input: CreateOrderInput) => Promise<CreateResult | undefined>>();
  create.mockResolvedValue({ ok: true, order: CREATED });
  useOrdersStore().create = create;
});

afterEach(() => {
  vi.useRealTimers();
});

// The dialog next to a New order button that opens it, as the toolbar does on the dashboard.
function mountHost() {
  const Host = defineComponent({
    setup() {
      const dialog = ref<InstanceType<typeof CreateOrderDialog> | null>(null);
      return () => [
        h(
          'button',
          { type: 'button', class: 'new-order', onClick: () => dialog.value?.open() },
          'New order',
        ),
        h(CreateOrderDialog, { ref: dialog }),
      ];
    },
  });
  return mount(Host, { attachTo: document.body, global: { plugins: [pinia] } });
}

type HostWrapper = ReturnType<typeof mountHost>;

// Focuses New order and activates it, as a keyboard user does.
async function openFromNewOrder(wrapper: HostWrapper): Promise<HTMLButtonElement> {
  const button = wrapper.get<HTMLButtonElement>('.new-order').element;
  button.focus();
  button.click();
  await flushPromises();
  return button;
}

function dialogOf(wrapper: HostWrapper): HTMLDialogElement {
  return wrapper.get<HTMLDialogElement>('dialog').element;
}

// The input tied to the visible label with exactly this text.
function fieldLabelled(wrapper: HostWrapper, text: string) {
  const label = wrapper.findAll('label').find((candidate) => candidate.text() === text);
  const id = label?.attributes('for');
  if (id === undefined) throw new Error(`No label reads "${text}"`);
  return wrapper.get<HTMLInputElement>(`input[id="${id}"]`);
}

function inputLabelled(wrapper: HostWrapper, text: string): HTMLInputElement {
  return fieldLabelled(wrapper, text).element;
}

describe('the dialog', () => {
  it('is closed until New order opens it', () => {
    const wrapper = mountHost();

    expect(dialogOf(wrapper).open).toBe(false);
  });

  it('is named by its New order heading', async () => {
    const wrapper = mountHost();
    await openFromNewOrder(wrapper);

    const heading = wrapper.get('dialog h2');
    expect(heading.text()).toBe('New order');
    expect(dialogOf(wrapper).getAttribute('aria-labelledby')).toBe(heading.attributes('id'));
  });

  it('opens as a modal and moves focus to Product name (8.1)', async () => {
    const wrapper = mountHost();

    await openFromNewOrder(wrapper);

    expect(dialogOf(wrapper).open).toBe(true);
    expect(document.activeElement).toBe(inputLabelled(wrapper, 'Product name'));
  });
});

describe('closing without creating (9.9)', () => {
  it('closes from Cancel, creates nothing and returns focus to New order', async () => {
    const wrapper = mountHost();
    const newOrder = await openFromNewOrder(wrapper);
    await fieldLabelled(wrapper, 'Product name').setValue('Hydraulic pump housing');

    const cancel = wrapper.findAll('dialog button').find((button) => button.text() === 'Cancel');
    await cancel?.trigger('click');

    expect(create).not.toHaveBeenCalled();
    expect(dialogOf(wrapper).open).toBe(false);
    expect(document.activeElement).toBe(newOrder);
  });

  it('closes on Escape, creates nothing and returns focus to New order', async () => {
    const wrapper = mountHost();
    const newOrder = await openFromNewOrder(wrapper);

    // What the browser fires on Escape in a modal dialog.
    const cancel = new Event('cancel', { cancelable: true });
    dialogOf(wrapper).dispatchEvent(cancel);
    await flushPromises();

    expect(create).not.toHaveBeenCalled();
    expect(dialogOf(wrapper).open).toBe(false);
    expect(document.activeElement).toBe(newOrder);
  });

  it('opens with an empty form after a cancel', async () => {
    const wrapper = mountHost();
    await openFromNewOrder(wrapper);
    await fieldLabelled(wrapper, 'Product name').setValue('Hydraulic pump housing');
    dialogOf(wrapper).dispatchEvent(new Event('cancel', { cancelable: true }));
    await flushPromises();

    await openFromNewOrder(wrapper);

    expect(inputLabelled(wrapper, 'Product name').value).toBe('');
  });
});

describe('after the API confirms the order (9.6)', () => {
  it('closes, returns focus to New order and announces the new order', async () => {
    const wrapper = mountHost();
    const newOrder = await openFromNewOrder(wrapper);
    await fieldLabelled(wrapper, 'Product name').setValue('Hydraulic pump housing');
    await fieldLabelled(wrapper, 'Quantity').setValue('1200');
    await fieldLabelled(wrapper, 'Due date').setValue('2026-12-28');

    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();

    expect(create).toHaveBeenCalledTimes(1);
    expect(dialogOf(wrapper).open).toBe(false);
    expect(document.activeElement).toBe(newOrder);
    expect(useToastsStore().toasts.map(({ kind, text }) => ({ kind, text }))).toStrictEqual([
      { kind: 'success', text: 'Order PO-000051 created' },
    ]);
  });
});
