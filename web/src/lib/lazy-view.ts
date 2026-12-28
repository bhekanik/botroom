import { createElement, lazy, useState, type ComponentType } from 'react';

export function lazyView<P extends object>(load: () => Promise<ComponentType<P>>) {
  let ready: ComponentType<P> | undefined;
  let pending: Promise<{ default: ComponentType<P> }> | undefined;
  const request = () =>
    (pending ??= load().then((view) => {
      ready = view;
      return { default: view };
    }));
  const Loading = lazy(request);
  function Component(props: P) {
    const [View] = useState(() => ready ?? Loading);
    return createElement(View, props);
  }
  async function preload() {
    try {
      await request();
    } catch {
      pending = undefined;
    }
  }
  return { Component, preload };
}
