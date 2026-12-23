import * as React from 'react';
import { mergeProps, renderElement, type RenderProp } from '@ui-sdk/react/primitive';
import { cn } from 'cn';

type Rendered = React.HTMLAttributes<HTMLElement> & {
  ref?: React.Ref<HTMLElement>;
  render?: RenderProp;
};

function itemPart(slot: string, tag: 'div' | 'span', styles: string) {
  return function ItemPart({ className, render, ...props }: Rendered) {
    return renderElement(
      tag,
      mergeProps({ 'data-slot': slot }, { className: cn(styles, className) }, props),
      render,
    );
  };
}

const Item = itemPart('item', 'div', 'group/item flex min-h-11 items-center gap-3 px-3.5 py-2.5');
const ItemContent = itemPart(
  'item-content',
  'span',
  'flex min-w-0 flex-1 flex-col gap-0.5 text-left',
);
const ItemTitle = itemPart('item-title', 'span', 'text-base');
const ItemDescription = itemPart('item-description', 'span', 'text-sm text-muted-foreground');
const ItemActions = itemPart('item-actions', 'span', 'flex shrink-0 items-center gap-2');

export { Item, ItemContent, ItemTitle, ItemDescription, ItemActions };
