// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { h, nextTick } from 'vue';

import { createOverlay } from '../src/shared/overlay';
import { createApi } from './fakeApi';

const part = (id: string, order: number) => ({
  id,
  order,
  component: () => h('p', id),
  props: {},
});

describe('слой поверх сцены', () => {
  it('рисует функции по порядку и освобождает слот с последней', async () => {
    const { api, slots } = createApi();
    const addToOverlay = createOverlay();
    const removeSecond = addToOverlay(api, part('второй', 20));
    const removeFirst = addToOverlay(api, part('первый', 10));
    const wrapper = mount(slots.get('scene:overlay')!);
    expect(wrapper.findAll('p').map((it) => it.text())).toEqual(['первый', 'второй']);

    removeSecond();
    await nextTick();
    expect(wrapper.text()).toBe('первый');
    expect(slots.size).toBe(1);

    removeFirst();
    removeFirst();
    expect(slots.size).toBe(0);
    wrapper.unmount();
  });
});
