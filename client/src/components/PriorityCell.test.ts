import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import type { IsoDate, Order } from '@sudu/shared';
import PriorityCell from './PriorityCell.vue';

// The order fields PriorityCell reads.
type CellOrder = Pick<Order, 'quantity' | 'dueDate' | 'status'>;

// A fixed date, so nothing reads the clock.
const TODAY: IsoDate = '2026-12-18';

// 1,200 units due in 10 days. priority() gives it 71 on TODAY (12.5), so the API returns 71.
const DUE_IN_10_DAYS: CellOrder = { quantity: 1_200, dueDate: '2026-12-28', status: 'IN_PROGRESS' };

// Each cell is mounted into the document, so focus really moves and isVisible() can read the
// styles, and is unmounted after its test, so no cell or listener carries over.
enableAutoUnmount(afterEach);

function mountCell(order: CellOrder, score: number) {
  return mount(PriorityCell, {
    props: { order, id: 42, score, today: TODAY },
    attachTo: document.body,
  });
}

type CellWrapper = ReturnType<typeof mountCell>;

// The text of the tooltip on screen, or null when none is shown.
function shownTooltip(wrapper: CellWrapper): string | null {
  const tooltip = wrapper.find('.tooltip');
  return tooltip.exists() && tooltip.isVisible() ? tooltip.text() : null;
}

// Presses a key on the Priority button and returns the event, so a test can check whether the
// component cancelled it.
async function press(wrapper: CellWrapper, key: string): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  wrapper.get('button').element.dispatchEvent(event);
  await nextTick();
  return event;
}

// The inline width of a gauge segment, in px.
function widthPx(wrapper: CellWrapper, selector: string): number {
  return Number.parseFloat(wrapper.get<HTMLElement>(selector).element.style.width);
}

describe('the Priority button', () => {
  it('is a focusable button named Priority 71', () => {
    const wrapper = mountCell(DUE_IN_10_DAYS, 71);
    const button = wrapper.get('button');

    button.element.focus();

    expect(button.attributes('type')).toBe('button');
    expect(button.attributes('aria-label')).toBe('Priority 71');
    expect(document.activeElement).toBe(button.element);
  });

  it('is described by the spoken explanation Due in 10 days, 1,200 units, priority 71', () => {
    const wrapper = mountCell(DUE_IN_10_DAYS, 71);

    const describedBy = wrapper.get('button').attributes('aria-describedby');

    expect(describedBy).toBe('prio-desc-42');
    const description = wrapper.get(`#${describedBy}`);
    expect(description.text()).toBe('Due in 10 days, 1,200 units, priority 71');
    // Hidden on screen, where the tooltip shows it, but not from assistive technology (13.6).
    expect(description.classes()).toContain('visually-hidden');
    expect(description.element.closest('[aria-hidden="true"]')).toBeNull();
  });

  it('shows the score the API returned, never a recomputed one', () => {
    // priority() gives this order 71 today; the cell must still show the 12 it is given (3.6).
    const wrapper = mountCell(DUE_IN_10_DAYS, 12);

    expect(wrapper.get('.figure').text()).toBe('12');
    expect(wrapper.get('button').attributes('aria-label')).toBe('Priority 12');
    expect(wrapper.get('#prio-desc-42').text()).toBe('Due in 10 days, 1,200 units, priority 12');
  });
});

describe('the tooltip', () => {
  it('is not shown before the cell is pointed at or focused', () => {
    const wrapper = mountCell(DUE_IN_10_DAYS, 71);

    expect(shownTooltip(wrapper)).toBeNull();
  });

  it('shows Due in 10 days · 1,200 units → 71 when the button gets focus', async () => {
    const wrapper = mountCell(DUE_IN_10_DAYS, 71);

    await wrapper.get('button').trigger('focus');

    expect(shownTooltip(wrapper)).toBe('Due in 10 days · 1,200 units → 71');
    // Assistive technology reads the description instead, so it would hear the text twice.
    expect(wrapper.get('.tooltip').attributes('aria-hidden')).toBe('true');
  });

  it('hides on Escape', async () => {
    const wrapper = mountCell(DUE_IN_10_DAYS, 71);
    await wrapper.get('button').trigger('focus');
    expect(shownTooltip(wrapper)).toBe('Due in 10 days · 1,200 units → 71');

    await press(wrapper, 'Escape');

    expect(shownTooltip(wrapper)).toBeNull();
  });

  it('hides when the button loses focus', async () => {
    const wrapper = mountCell(DUE_IN_10_DAYS, 71);
    await wrapper.get('button').trigger('focus');
    expect(shownTooltip(wrapper)).toBe('Due in 10 days · 1,200 units → 71');

    await wrapper.get('button').trigger('blur');

    expect(shownTooltip(wrapper)).toBeNull();
  });

  it('toggles with Enter, and the key does not also click the button', async () => {
    const wrapper = mountCell(DUE_IN_10_DAYS, 71);
    await wrapper.get('button').trigger('focus');

    const first = await press(wrapper, 'Enter');
    // Cancelled, so the browser does not click the button as well and toggle it twice.
    expect(first.defaultPrevented).toBe(true);
    expect(shownTooltip(wrapper)).toBeNull();

    await press(wrapper, 'Enter');
    expect(shownTooltip(wrapper)).toBe('Due in 10 days · 1,200 units → 71');
  });

  it('toggles with Space, and the key does not also click the button', async () => {
    const wrapper = mountCell(DUE_IN_10_DAYS, 71);
    await wrapper.get('button').trigger('focus');

    const first = await press(wrapper, ' ');
    expect(first.defaultPrevented).toBe(true);
    expect(shownTooltip(wrapper)).toBeNull();

    await press(wrapper, ' ');
    expect(shownTooltip(wrapper)).toBe('Due in 10 days · 1,200 units → 71');
  });

  it('shows when the pointer enters the cell', async () => {
    const wrapper = mountCell(DUE_IN_10_DAYS, 71);

    await wrapper.trigger('pointerenter');

    expect(shownTooltip(wrapper)).toBe('Due in 10 days · 1,200 units → 71');
  });

  it('stays while the pointer moves onto the tooltip, and hides once it has left both', async () => {
    const wrapper = mountCell(DUE_IN_10_DAYS, 71);
    await wrapper.trigger('pointerenter');

    // A pointer moving from the button onto the tooltip leaves the button and enters the
    // tooltip. Neither event bubbles, and both elements are inside the cell, so the cell is
    // never left.
    await wrapper.get('button').trigger('pointerleave');
    await wrapper.get('.tooltip').trigger('pointerenter');
    expect(shownTooltip(wrapper)).toBe('Due in 10 days · 1,200 units → 71');

    // Moving off the tooltip onto the page leaves the tooltip and then the cell.
    await wrapper.get('.tooltip').trigger('pointerleave');
    await wrapper.trigger('pointerleave');
    expect(shownTooltip(wrapper)).toBeNull();
  });

  it('hides on Escape pressed anywhere while the pointer holds it open', async () => {
    const wrapper = mountCell(DUE_IN_10_DAYS, 71);
    await wrapper.trigger('pointerenter');
    expect(shownTooltip(wrapper)).toBe('Due in 10 days · 1,200 units → 71');
    expect(document.activeElement).toBe(document.body);

    // Focus is on the page, not the button, and Escape still dismisses it (13.5).
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await nextTick();

    expect(shownTooltip(wrapper)).toBeNull();
  });

  it('explains a COMPLETED order as Completed → 0', async () => {
    const completed: CellOrder = { quantity: 1_200, dueDate: '2026-12-28', status: 'COMPLETED' };
    const wrapper = mountCell(completed, 0);

    await wrapper.get('button').trigger('focus');

    expect(shownTooltip(wrapper)).toBe('Completed → 0');
    expect(wrapper.get('button').attributes('aria-label')).toBe('Priority 0');
    expect(wrapper.get('#prio-desc-42').text()).toBe('Completed, priority 0');
  });
});

describe('the gauge', () => {
  it('is hidden from assistive technology', () => {
    const wrapper = mountCell(DUE_IN_10_DAYS, 71);

    expect(wrapper.get('.gauge').attributes('aria-hidden')).toBe('true');
  });

  it('draws urgency as 0.6 and volume as 0.4 of the 96 px track', () => {
    // Due in 10 days: urgency = 1 - 10 / 30 = 2/3, so 0.6 × 2/3 × 96 = 38.4 px.
    // 1,200 units: volume = log10(1200) / 4 = 0.7698, so 0.4 × 0.7698 × 96 = 29.56 px.
    const wrapper = mountCell(DUE_IN_10_DAYS, 71);

    expect(widthPx(wrapper, '.urgency')).toBeCloseTo(38.4, 2);
    expect(widthPx(wrapper, '.volume')).toBeCloseTo(29.56, 2);
  });

  it('fills the whole 96 px track for an overdue order of 10,000 units', () => {
    // Urgency 1 and volume 1: 0.6 × 96 = 57.6 px and 0.4 × 96 = 38.4 px.
    const order: CellOrder = { quantity: 10_000, dueDate: '2026-12-17', status: 'PENDING' };
    const wrapper = mountCell(order, 100);

    expect(widthPx(wrapper, '.urgency')).toBeCloseTo(57.6, 2);
    expect(widthPx(wrapper, '.volume')).toBeCloseTo(38.4, 2);
  });

  // The top class turns both segments to --gauge-urgency-top and --gauge-volume-top (design 10.6).
  it('uses the top colours at a score of 70', () => {
    const wrapper = mountCell(DUE_IN_10_DAYS, 70);

    expect(wrapper.get('.gauge').classes()).toContain('top');
  });

  it('keeps the neutral colours at a score of 69', () => {
    const wrapper = mountCell(DUE_IN_10_DAYS, 69);

    expect(wrapper.get('.gauge').classes()).not.toContain('top');
  });

  it('is empty for a COMPLETED order', () => {
    const completed: CellOrder = { quantity: 1_200, dueDate: '2026-12-28', status: 'COMPLETED' };
    const wrapper = mountCell(completed, 0);

    expect(widthPx(wrapper, '.urgency')).toBe(0);
    expect(widthPx(wrapper, '.volume')).toBe(0);
  });
});
